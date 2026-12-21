// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { createBuilderInvocation } from '../../scripts/run-electron-builder.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const temporary = mkdtempSync(path.join(tmpdir(), 'clawx-signing-config-'));
afterAll(() => rmSync(temporary, { recursive: true, force: true }));

const toolRoot = path.join(temporary, 'tool with spaces');
const javaRoot = path.join(temporary, 'java with spaces');
for (const file of [
  path.join(javaRoot, 'bin', 'java.exe'),
  path.join(toolRoot, 'jar', 'code_sign_tool-1.3.3.jar'),
  path.join(toolRoot, 'conf', 'code_sign_tool.properties'),
]) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, 'offline fixture');
}
const env = {
  CLAWX_WINDOWS_SIGNING: '1',
  ES_USERNAME: 'synthetic@example.invalid', ES_PASSWORD: 'synthetic-secret',
  ES_CREDENTIAL_ID: 'synthetic-id', ES_TOTP_SECRET: 'synthetic-totp',
  WINDOWS_PUBLISHER_NAME: 'Example & Partners (Hong Kong), Limited',
  ES_CODE_SIGN_TOOL_PATH: toolRoot, JAVA_HOME: javaRoot,
};

describe('Windows builder invocation', () => {
  it('refuses direct unsigned publication on Windows', () => {
    expect(() => createBuilderInvocation({ args: ['--publish', 'always'], platform: 'win32', env: {} })).toThrow('requires CLAWX_WINDOWS_SIGNING');
    expect(() => createBuilderInvocation({ args: ['--publish=always'], platform: 'win32', env: {} })).toThrow('requires CLAWX_WINDOWS_SIGNING');
  });
  it.runIf(process.platform === 'win32')('merges signing into the real builder schema without losing package or update settings', async () => {
    const require = createRequire(import.meta.url);
    const builderRequire = createRequire(require.resolve('electron-builder/package.json'));
    const { getConfig, validateConfiguration } = builderRequire('app-builder-lib/out/util/config/config.js');
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    try {
      const config = await getConfig(root, path.join(root, 'scripts/windows-builder-config.cjs'));
      await validateConfiguration(config, { isEnabled: false });
      const base = parse(readFileSync(path.join(root, 'electron-builder.yml'), 'utf8'));
      for (const field of ['nsis', 'publish', 'extraResources', 'appId', 'productName']) {
        expect(config[field]).toEqual(base[field]);
      }
      expect(config.win.extraResources).toEqual(base.win.extraResources);
      expect(config.win.verifyUpdateCodeSignature).toBe(true);
      expect(config.forceCodeSigning).toBe(true);
      expect(config.win.signtoolOptions.publisherName).toEqual([env.WINDOWS_PUBLISHER_NAME]);
      expect(config.win.signtoolOptions.signingHashAlgorithms).toEqual(['sha256']);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('keeps unsigned local builds usable without a signing account', () => {
    const invocation = createBuilderInvocation({ args: ['--win', '--publish', 'never'], platform: 'win32', env: {} });
    expect(invocation.options.shell).toBe(false);
    expect(invocation.args.slice(1)).toEqual(['--win', '--publish', 'never']);
    expect(invocation.command).toBe(process.execPath);
  });

  it('selects the shared signing config without shell interpolation or credential arguments', () => {
    const invocation = createBuilderInvocation({ args: ['--win', '--publish', 'never'], platform: 'win32', env });
    expect(invocation.options.shell).toBe(false);
    expect(invocation.args.slice(-2)).toEqual(['--config', path.join(root, 'scripts', 'windows-builder-config.cjs')]);
    expect(invocation.args.join(' ')).not.toContain(env.ES_PASSWORD);
    expect(invocation.args.join(' ')).not.toContain(env.WINDOWS_PUBLISHER_NAME);
    expect(invocation.options.env.WINDOWS_PUBLISHER_NAME).toBe(env.WINDOWS_PUBLISHER_NAME);
  });

  it.each(['--mac', '--linux', '--config=other.yml', '-c', '-c.win.verifyUpdateCodeSignature=false', '--config.forceCodeSigning=false'])(
    'rejects conflicting release configuration %s', (arg) => {
      expect(() => createBuilderInvocation({ args: [arg], platform: 'win32', env })).toThrow();
    },
  );

  it('fails instead of launching an unsigned build when credentials are absent', () => {
    expect(() => createBuilderInvocation({ args: ['--win'], platform: 'win32', env: { CLAWX_WINDOWS_SIGNING: '1' } })).toThrow(/Missing Windows signing/);
  });

  it('preserves unsigned macOS file descriptor setup', () => {
    const invocation = createBuilderInvocation({ args: ['--mac'], platform: 'darwin', env: {} });
    expect(invocation.command).toBe('/bin/bash');
    expect(invocation.args[1]).toContain('ulimit -n 65536');
    expect(invocation.args[1]).toContain("'--mac'");
  });
});

describe('Windows release channel', () => {
  const scripts = path.join(temporary, 'scripts');
  mkdirSync(scripts);
  for (const script of ['windows-signing-policy.cjs', 'assert-tag-matches-package.mjs']) {
    copyFileSync(path.join(root, 'scripts', script), path.join(scripts, script));
  }
  it.each([
    ['1.2.3', 'signed'], ['1.2.3-rc.1', 'signed'], ['1.2.3-alphabet.2', 'signed'],
    ['1.2.3+beta', 'signed'], ['1.2.3-alpha.0', 'unsigned'], ['1.2.3-beta.1', 'unsigned'],
    ['1.2.3-alpha', 'unsigned'], ['1.2.3-beta', 'unsigned'], ['1.2.3-beta.1+build.2', 'unsigned'],
  ])('selects %s → %s from the checked-out version alone', (version, mode) => {
    writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({ version }));
    const output = path.join(temporary, 'output-' + version);
    const result = spawnSync(process.execPath, [path.join(scripts, 'windows-signing-policy.cjs')], {
      env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_REF: 'refs/heads/beta', RELEASE_VERSION: '1.0.0-alpha.0' },
    });
    expect(result.status).toBe(0);
    expect(readFileSync(output, 'utf8').trim()).toBe('mode=' + mode);
  });

  it.each([
    ['1.2.3', 'refs/heads/main', 'main', 'signed'],
    ['1.2.3-rc.1', 'refs/heads/release/main', 'release/main', 'signed'],
    ['1.2.3', 'refs/heads/feature', 'main', null],
    ['1.2.3-rc.1', 'refs/heads/beta', 'main', null],
    ['1.2.3', 'refs/heads/Main', 'main', null],
    ['1.2.3', 'refs/tags/main', 'main', null],
    ['1.2.3', 'refs/tags/v1.2.3', 'main', null],
    ['1.2.3', 'refs/heads/', '', null],
    ['1.2.3', '', 'main', null],
    ['1.2.3-alpha.0', 'refs/heads/feature', 'main', 'unsigned'],
    ['1.2.3-beta.1', 'refs/heads/feature', 'main', 'unsigned'],
  ] as const)('checks Windows Build Test for %s on %s (default %s)', (version, ref, branch, mode) => {
    writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({ version }));
    const output = path.join(mkdtempSync(path.join(temporary, 'trial-')), 'output');
    const result = spawnSync(process.execPath, [path.join(scripts, 'windows-signing-policy.cjs'), '--require-default-branch'], {
      env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_REF: ref, DEFAULT_BRANCH: branch },
    });
    if (mode === null) {
      expect(result.status).toBe(1);
      expect(result.stderr.toString()).toContain('requires the default branch');
      expect(existsSync(output)).toBe(false);
    } else {
      expect(result.status).toBe(0);
      expect(readFileSync(output, 'utf8').trim()).toBe('mode=' + mode);
    }
  });

  it.each([
    ['push', 'refs/tags/v1.2.3-beta.1', '', 0],
    ['push', 'refs/tags/v1.2.3', '', 1],
    ['workflow_dispatch', 'refs/heads/main', '1.2.3-beta.1', 0],
    ['workflow_dispatch', 'refs/heads/main', '1.2.3', 1],
    ['workflow_dispatch', 'refs/heads/main', '', 1],
    ['workflow_dispatch', 'refs/tags/v1.2.3', '1.2.3-beta.1', 1],
  ] as const)('checks the release version for %s on %s with input "%s"', (event, ref, input, status) => {
    writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({ version: '1.2.3-beta.1' }));
    const result = spawnSync(process.execPath, [path.join(scripts, 'assert-tag-matches-package.mjs')], {
      env: { ...process.env, GITHUB_EVENT_NAME: event, GITHUB_REF: ref, RELEASE_VERSION: input },
    });
    expect(result.status).toBe(status);
  });
});

type Step = { name?: string; id?: string; uses?: string; if?: string; shell?: string; run?: string; env?: Record<string, string> };
type Workflow = { jobs: Record<string, { steps?: Step[] }> };

describe('Windows distribution workflows', () => {
  it.each(['release.yml', 'win-build-test.yml', 'package-win-manual.yml'])('%s isolates signed builds from unsigned previews', (file) => {
    const text = readFileSync(path.join(root, '.github/workflows', file), 'utf8');
    const workflow = parse(text) as Workflow;
    const steps = Object.values(workflow.jobs).flatMap((job) => job.steps ?? []);
    const prepare = steps.find(step => step.run?.includes('pnpm run package:win:prepare'))!;
    const policy = steps.find(step => step.id === 'windows_policy')!;
    const build = steps.find(step => step.env?.CLAWX_WINDOWS_SIGNING === '1')!;
    const preview = steps.find(step => step.env?.CLAWX_WINDOWS_SIGNING === '0')!;
    const check = steps.find(step => step.run === 'node scripts/verify-windows-signing.cjs')!;
    const evidence = steps.find(step => step.name === 'Upload Windows signing evidence')!;
    const setup = steps.find(step => step.run?.includes('./scripts/setup-windows-signing.ps1'))!;
    const java = steps.find(step => step.uses?.startsWith('actions/setup-java@'))!;
    const source = steps.find(step => step.name === 'Check Windows signing source')!;
    const install = steps.find(step => step.run?.includes('pnpm install'))!;
    const trial = file === 'win-build-test.yml';
    expect(policy.run).toBe('node scripts/windows-signing-policy.cjs' + (trial ? ' --require-default-branch' : ''));
    if (trial) {
      expect(policy.env?.DEFAULT_BRANCH).toBe('${{ github.event.repository.default_branch }}');
      expect(source.env?.EXPECTED_COMMIT).toBe('${{ github.sha }}');
    }
    expect(steps.indexOf(source)).toBeLessThan(steps.indexOf(policy));
    expect(steps.indexOf(policy)).toBeLessThan(steps.indexOf(install));
    const prefix = file === 'release.yml' ? "matrix.platform == 'win' && " : '';
    const signed = trial ? "steps.windows_policy.outputs.mode == 'signed'" : prefix + "steps.windows_policy.outputs.mode != 'unsigned'";
    for (const step of [java, setup, build, check]) expect(step.if).toBe(signed);
    expect(evidence.if).toBe('always() && ' + signed);
    expect(preview.if).toBe(prefix + "steps.windows_policy.outputs.mode == 'unsigned'");
    expect(steps.indexOf(prepare)).toBeLessThan(steps.indexOf(preview));
    expect(preview.env?.CSC_IDENTITY_AUTO_DISCOVERY).toBe('false');
    const builder = 'node scripts/run-electron-builder.mjs --win --publish never';
    expect(preview.run?.trim()).toBe(builder + '\nnode scripts/verify-windows-signing.cjs --preview');
    expect(build.run).toContain(builder);
    expect(prepare.env).toBeUndefined();
    expect(build.shell).toBe('bash');
    expect(build.run!.indexOf('--check')).toBeLessThan(build.run!.indexOf('run-electron-builder.mjs'));
    expect(build.env?.CLAWX_WINDOWS_SIGNING).toBe('1');
    expect(build.env?.CLAWX_SIGNING_EVIDENCE_DIR).toBe('release/signing-evidence');
    for (const name of ['ES_USERNAME', 'ES_PASSWORD', 'CREDENTIAL_ID', 'ES_TOTP_SECRET']) {
      expect(build.env?.[name]).toBe('${{ secrets.' + name + ' }}');
      expect(text.split('secrets.' + name)).toHaveLength(2);
    }
    if (file === 'win-build-test.yml') {
      expect(source.run).toContain('git rev-parse HEAD');
      expect(text).toContain('name: ${{ steps.windows_policy.outputs.mode }}-win-exe-');
    } else expect(source.run).toContain('git merge-base --is-ancestor');
    expect(steps.indexOf(prepare)).toBeLessThan(steps.indexOf(build));
    expect(steps.indexOf(java)).toBeLessThan(steps.indexOf(setup));
    expect(steps.indexOf(setup)).toBeLessThan(steps.indexOf(build));
    expect(steps.indexOf(build)).toBeLessThan(steps.indexOf(check));
    if (file === 'release.yml') {
      for (const step of [source, policy, prepare]) expect(step.if).toBe("matrix.platform == 'win'");
      const guard = workflow.jobs['validate-release'].steps?.find(step => step.run === 'node scripts/assert-tag-matches-package.mjs');
      expect(guard?.env?.RELEASE_VERSION).toBe('${{ inputs.version }}');
    }
    expect(text).not.toMatch(/signpath|UNSIGNED_EXE_COUNT|is_stable|Update latest.yml sha512/i);
  });
});
