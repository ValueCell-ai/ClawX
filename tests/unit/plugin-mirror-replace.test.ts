// @vitest-environment node
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { home, persist, beforeRename, mutateConfig } = vi.hoisted(() => ({
  home: { path: '' },
  persist: vi.fn(() => true),
  beforeRename: vi.fn<(from: string, to: string) => void>(),
  mutateConfig: vi.fn<() => Promise<boolean>>(),
}));
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return {
    ...fs,
    renameSync(from: string, to: string) {
      beforeRename(from, to);
      fs.renameSync(from, to);
    },
  };
});
vi.mock('node:os', async () => ({ ...await vi.importActual('node:os'), homedir: () => home.path }));

vi.mock('electron', () => ({
  app: { isPackaged: true, getAppPath: () => '/mock/app' },
}));

vi.mock('@electron/utils/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn() },
}));

vi.mock('@electron/utils/plugin-install-index', () => ({
  upsertPluginInstallRecordsIntoSqlite: persist,
  removePluginInstallRecordsFromSqlite: vi.fn(() => true),
  ensureOpenClawStateDirExists: vi.fn(),
}));

vi.mock('@electron/gateway/config-delivery', () => ({
  mutateOpenClawConfig: mutateConfig,
}));

vi.mock('@electron/utils/dingtalk-dws', () => ({
  ensureDingTalkDwsInstalled: vi.fn(() => ({ installed: true })),
  removeLegacyOfficialDingTalkExtension: vi.fn(),
}));

function writeMirror(dir: string, version: string): void {
  mkdirSync(join(dir, 'dist'), { recursive: true });
  writeFileSync(join(dir, 'openclaw.plugin.json'), JSON.stringify({ id: 'feishu' }));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: '@openclaw/feishu', version }));
  writeFileSync(join(dir, 'dist', 'index.js'), `export const version = '${version}';\n`);
}

function writeWeComMirror(dir: string, version: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'openclaw.plugin.json'), JSON.stringify({ id: 'wecom' }));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: '@wecom/wecom-openclaw-plugin', version }));
}

function renameDenied(): NodeJS.ErrnoException {
  return Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM', syscall: 'rename' });
}

describe('replacePluginMirror', () => {
  let openclawDir: string;
  let targetDir: string;

  beforeEach(() => {
    openclawDir = mkdtempSync(join(tmpdir(), 'clawx-plugin-mirror-'));
    home.path = openclawDir;
    persist.mockReset().mockReturnValue(true);
    beforeRename.mockReset();
    mutateConfig.mockReset().mockResolvedValue(false);
    targetDir = join(openclawDir, 'extensions', 'feishu-openclaw-plugin');
  });

  afterEach(() => {
    vi.useRealTimers();
    rmSync(openclawDir, { recursive: true, force: true });
  });

  function stagingEntries(): string[] {
    const stagingRoot = join(openclawDir, '.clawx-plugin-staging');
    return existsSync(stagingRoot) ? readdirSync(stagingRoot) : [];
  }

  it.each([
    ['@wecom/wecom-openclaw-plugin', 'wecom', 'wecom', 20],
    ['@dingtalk-real-ai/dingtalk-connector', 'dingtalk', 'dingtalk', 20],
    ['@openclaw/feishu', 'feishu-openclaw-plugin', 'feishu', 30],
    ['@tencent-weixin/openclaw-weixin', 'openclaw-weixin', 'openclaw-weixin', 100],
  ] as const)('repairs the same-version %s channel descriptor in place', async (npmName, dirName, channel, cap) => {
    const upstream = join(process.cwd(), 'node_modules', npmName);
    const installed = join(home.path, '.openclaw', 'extensions', dirName);
    mkdirSync(installed, { recursive: true });
    for (const name of ['openclaw.plugin.json', 'package.json']) {
      copyFileSync(join(upstream, name), join(installed, name));
    }
    const manifestPath = join(installed, 'openclaw.plugin.json');
    const { ensurePluginInstalled } = await import('@electron/utils/plugin-install');
    expect(await ensurePluginInstalled(dirName, [upstream], channel)).toMatchObject({ installed: true });
    const descriptor = JSON.parse(readFileSync(manifestPath, 'utf8'));
    expect(descriptor.id).toBe(channel);
    expect(descriptor.channelConfigs[channel]).toMatchObject({ outboundMediaMaxMb: cap, schema: { type: 'object' } });
    expect(descriptor.channelConfigs['dingtalk-connector']).toBeUndefined();

    // A subsequent plugin release can supply its own budget.
    descriptor.channelConfigs[channel].outboundMediaMaxMb = 11;
    writeFileSync(manifestPath, JSON.stringify(descriptor));
    expect(await ensurePluginInstalled(dirName, [upstream], channel)).toMatchObject({ installed: true });
    expect(JSON.parse(readFileSync(manifestPath, 'utf8')).channelConfigs[channel].outboundMediaMaxMb).toBe(11);
  });

  it('swaps in a complete mirror and removes the previous one', async () => {
    writeMirror(targetDir, '1.0.0');
    writeFileSync(join(targetDir, 'dist', 'stale.js'), '');
    const { replacePluginMirror } = await import('@electron/utils/plugin-install');

    await replacePluginMirror(targetDir, (stagedDir) => writeMirror(stagedDir, '2.0.0'));

    expect(JSON.parse(readFileSync(join(targetDir, 'package.json'), 'utf8')).version).toBe('2.0.0');
    expect(existsSync(join(targetDir, 'dist', 'stale.js'))).toBe(false);
    expect(stagingEntries()).toEqual([]);
  });

  it('installs a fresh mirror when none exists', async () => {
    const { replacePluginMirror } = await import('@electron/utils/plugin-install');

    await replacePluginMirror(targetDir, (stagedDir) => writeMirror(stagedDir, '2.0.0'));

    expect(existsSync(join(targetDir, 'openclaw.plugin.json'))).toBe(true);
    expect(stagingEntries()).toEqual([]);
  });

  it.skipIf(process.platform !== 'win32')('retries the same staged WeCom directory after a temporary Windows lock', async () => {
    const { ensurePluginInstalled } = await import('@electron/utils/plugin-install');
    const source = join(openclawDir, 'bundle', 'wecom');
    const target = join(openclawDir, '.openclaw', 'extensions', 'wecom');
    writeWeComMirror(source, '2.0.0');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let locked = true;
    beforeRename.mockImplementation((from) => {
      if (basename(from) === 'next' && locked) {
        setTimeout(() => { locked = false; }, 1);
        throw renameDenied();
      }
    });

    const result = ensurePluginInstalled('wecom', [source], 'WeCom');
    await vi.runAllTimersAsync();
    expect(await result).toMatchObject({ installed: true });
    const publications = beforeRename.mock.calls.map(([from]) => from).filter((from) => basename(from) === 'next');
    expect(publications.length).toBeGreaterThan(1);
    expect(new Set(publications).size).toBe(1);
    expect(JSON.parse(readFileSync(join(target, 'package.json'), 'utf8')).version).toBe('2.0.0');
    expect(persist).toHaveBeenCalledOnce();
  });

  it.each([
    { restorationBlocked: false, outcome: 'restores the previous mirror' },
    { restorationBlocked: true, outcome: 'retains the previous mirror outside discovery' },
  ])('$outcome after a persistent publication failure', async ({ restorationBlocked }) => {
    const { ensurePluginInstalled } = await import('@electron/utils/plugin-install');
    const source = join(openclawDir, 'bundle', 'wecom');
    const stateDir = join(openclawDir, '.openclaw');
    const target = join(stateDir, 'extensions', 'wecom');
    writeWeComMirror(source, '2.0.0');
    writeWeComMirror(target, '1.0.0');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    beforeRename.mockImplementation((from) => {
      if (basename(from) === 'next' || (restorationBlocked && basename(from) === 'previous')) {
        throw renameDenied();
      }
    });

    const installation = ensurePluginInstalled('wecom', [source], 'WeCom');
    await vi.runAllTimersAsync();
    expect(await installation).toMatchObject({ installed: false });
    expect(persist).not.toHaveBeenCalled();
    const stagingRoot = join(stateDir, '.clawx-plugin-staging');
    const retained = readdirSync(stagingRoot);
    let previous = target;
    if (restorationBlocked) {
      expect(existsSync(target)).toBe(false);
      expect(retained).toHaveLength(1);
      previous = join(stagingRoot, retained[0], 'previous');
    } else {
      expect(retained).toEqual([]);
    }
    expect(JSON.parse(readFileSync(join(previous, 'package.json'), 'utf8')).version).toBe('1.0.0');
  });

  it('keeps a simultaneous save out of an uncommitted WeCom install', async () => {
    const { ensurePluginInstalled } = await import('@electron/utils/plugin-install');
    const source = join(openclawDir, 'bundle', 'wecom');
    writeWeComMirror(source, '2.0.0');
    const metadataEntered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<boolean>();
    mutateConfig.mockImplementationOnce(() => {
      metadataEntered.resolve();
      return release.promise;
    });

    const install = ensurePluginInstalled('wecom', [source], 'WeCom');
    await metadataEntered.promise;
    const concurrentSave = ensurePluginInstalled('wecom', [source], 'WeCom');
    // A separate turn lets any unguarded save observe the new manifest and
    // write metadata before the first install has finished its transaction.
    await new Promise<void>((resolve) => setImmediate(resolve));
    const writesBeforeCommit = persist.mock.calls.length;
    release.resolve(false);
    const results = await Promise.all([install, concurrentSave]);
    expect(writesBeforeCommit).toBe(1);
    expect(results.every((result) => result.installed)).toBe(true);
    expect(beforeRename.mock.calls.filter(([from]) => basename(from) === 'next')).toHaveLength(1);
  });

  it('keeps the previous mirror when the copy fails partway', async () => {
    writeMirror(targetDir, '1.0.0');
    const { replacePluginMirror } = await import('@electron/utils/plugin-install');

    await expect(replacePluginMirror(targetDir, (stagedDir) => {
      mkdirSync(stagedDir, { recursive: true });
      writeFileSync(join(stagedDir, 'package.json'), JSON.stringify({ name: '@openclaw/feishu', version: '2.0.0' }));
      throw Object.assign(new Error('locked'), { code: 'EBUSY' });
    })).rejects.toThrow('locked');

    expect(JSON.parse(readFileSync(join(targetDir, 'package.json'), 'utf8')).version).toBe('1.0.0');
    expect(readFileSync(join(targetDir, 'dist', 'index.js'), 'utf8')).toContain('1.0.0');
    expect(stagingEntries()).toEqual([]);
  });

  it('refuses a staged mirror without a manifest', async () => {
    writeMirror(targetDir, '1.0.0');
    const { replacePluginMirror } = await import('@electron/utils/plugin-install');

    await expect(replacePluginMirror(targetDir, (stagedDir) => {
      mkdirSync(stagedDir, { recursive: true });
      writeFileSync(join(stagedDir, 'package.json'), '{}');
    })).rejects.toThrow('openclaw.plugin.json');

    expect(JSON.parse(readFileSync(join(targetDir, 'package.json'), 'utf8')).version).toBe('1.0.0');
    expect(stagingEntries()).toEqual([]);
  });
  it('keeps the previous payload until metadata commits and can undo a publication', async () => {
    writeMirror(targetDir, '1.0.0');
    const { replacePluginMirror } = await import('@electron/utils/plugin-install');
    const transaction = (await replacePluginMirror(targetDir, (dir) => writeMirror(dir, '2.0.0'), true))!;
    expect(stagingEntries()).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(targetDir, 'package.json'), 'utf8')).version).toBe('2.0.0');
    await transaction.rollback();
    expect(JSON.parse(readFileSync(join(targetDir, 'package.json'), 'utf8')).version).toBe('1.0.0');
    expect(stagingEntries()).toEqual([]);
  });
  it('restores an installed payload when SQLite metadata publication fails', async () => {
    const target = join(openclawDir, '.openclaw/extensions/wecom');
    const source = join(openclawDir, 'bundle/wecom');
    writeWeComMirror(target, '2026.8.17');
    writeWeComMirror(source, '2026.10.30');
    persist.mockImplementation(() => { throw new Error('disk full'); });
    const { ensurePluginInstalled } = await import('@electron/utils/plugin-install');
    expect(await ensurePluginInstalled('wecom', [source], 'WeCom')).toMatchObject({ installed: false });
    expect(JSON.parse(readFileSync(join(target, 'package.json'), 'utf8')).version).toBe('2026.8.17');
    persist.mockReturnValue(true);
    expect(await ensurePluginInstalled('wecom', [source], 'WeCom')).toMatchObject({ installed: true });
    expect(JSON.parse(readFileSync(join(target, 'package.json'), 'utf8')).version).toBe('2026.10.30');
  });
});
