// @vitest-environment node

import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import { join, resolve } from 'path';
import { readConfigFileSnapshot } from 'openclaw/plugin-sdk/health';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { testHome, testUserData, getSettingMock, setSettingMock } = vi.hoisted(() => {
  const suffix = Math.random().toString(36).slice(2);
  return {
    testHome: `/tmp/clawx-openclaw-auth-${suffix}`,
    testUserData: `/tmp/clawx-openclaw-auth-user-data-${suffix}`,
    getSettingMock: vi.fn(),
    setSettingMock: vi.fn(),
  };
});
const COMPACTION_IDENTIFIER_INSTRUCTIONS = 'Preserve only identifiers referenced by unresolved asks, active constraints, modified files, or pending next steps.';

vi.mock('os', async () => {
  const actual = await vi.importActual<typeof import('os')>('os');
  const mocked = {
    ...actual,
    homedir: () => testHome,
  };
  return {
    ...mocked,
    default: mocked,
  };
});

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => testUserData,
    getVersion: () => '0.0.0-test',
  },
}));

vi.mock('@electron/utils/store', () => ({
  getSetting: getSettingMock,
  setSetting: setSettingMock,
}));

vi.mock('@electron/utils/paths', async () => {
  const actual = await vi.importActual<typeof import('@electron/utils/paths')>('@electron/utils/paths');
  const resolvedDir = join(testHome, '.openclaw-test-openclaw');
  return {
    ...actual,
    getOpenClawResolvedDir: () => resolvedDir,
    getOpenClawDir: () => resolvedDir,
  };
});

// These config tests intentionally point paths at fake runtime package manifests.
// Persistence still uses the real pinned SDK; its full contract has dedicated tests.
vi.mock('@electron/utils/openclaw-persistence-runtime', async () => {
  const { createRequire } = await import('node:module');
  const { readdirSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const requireRuntime = createRequire(import.meta.url);
  const sdk = requireRuntime('openclaw/plugin-sdk/sqlite-runtime');
  const dist = resolve('node_modules/openclaw/dist');
  const authorizationModule = requireRuntime(join(dist, readdirSync(dist).find(name => /^authorization-lifetime-.*\.mjs$/.test(name))!));
  return {
    initializeBundledAgentDatabase: (db: unknown, pathname: string, agentId: string) => {
      sdk.ensureOpenClawAgentDatabaseSchema(db, { agentId, path: pathname, register: false, env: { OPENCLAW_STATE_DIR: resolve(pathname, '../../../..') } });
    },
    assertBundledAgentStructure: () => {},
    prepareBundledAuthProfileAuthorizationWrite: Object.values(authorizationModule).find(
      value => typeof value === 'function' && value.name === 'prepareAuthProfileAuthorizationWrite',
    ),
  };
});

const CLAWX_DESKTOP_TOOL_DENY = [
  'skill_workshop',
  'web_search',
  'gateway',
  'nodes',
  'create_goal',
  'get_goal',
  'update_goal',
];

async function writeOpenClawJson(config: unknown): Promise<void> {
  const openclawDir = join(testHome, '.openclaw');
  await mkdir(openclawDir, { recursive: true });
  await writeFile(join(openclawDir, 'openclaw.json'), JSON.stringify(config, null, 2), 'utf8');
}

async function readOpenClawJson(): Promise<Record<string, unknown>> {
  const content = await readFile(join(testHome, '.openclaw', 'openclaw.json'), 'utf8');
  return JSON.parse(content) as Record<string, unknown>;
}

async function readAuthProfiles(agentId: string): Promise<Record<string, unknown>> {
  const { readAuthProfilesFromSqlite } = await import('@electron/utils/openclaw-auth-sqlite');
  const stored = readAuthProfilesFromSqlite(agentId);
  if (stored) return stored as unknown as Record<string, unknown>;
  const content = await readFile(join(testHome, '.openclaw', 'agents', agentId, 'agent', 'auth-profiles.json'), 'utf8');
  return JSON.parse(content) as Record<string, unknown>;
}

async function writeAgentAuthProfiles(agentId: string, store: Record<string, unknown>): Promise<void> {
  const agentDir = join(testHome, '.openclaw', 'agents', agentId, 'agent');
  await mkdir(agentDir, { recursive: true });
  await writeFile(join(agentDir, 'auth-profiles.json'), JSON.stringify(store, null, 2), 'utf8');
}

describe('saveProviderKeyToOpenClaw', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.restoreAllMocks();
    await rm(testHome, { recursive: true, force: true });
    await rm(testUserData, { recursive: true, force: true });
  });

  it('only syncs auth profiles for configured agents', async () => {
    await writeOpenClawJson({
      agents: {
        list: [
          {
            id: 'main',
            name: 'Main',
            default: true,
            workspace: '~/.openclaw/workspace',
            agentDir: '~/.openclaw/agents/main/agent',
          },
          {
            id: 'test3',
            name: 'test3',
            workspace: '~/.openclaw/workspace-test3',
            agentDir: '~/.openclaw/agents/test3/agent',
          },
        ],
      },
    });

    await mkdir(join(testHome, '.openclaw', 'agents', 'test2', 'agent'), { recursive: true });
    await writeFile(
      join(testHome, '.openclaw', 'agents', 'test2', 'agent', 'auth-profiles.json'),
      JSON.stringify({
        version: 1,
        profiles: {
          'legacy:default': {
            type: 'api_key',
            provider: 'legacy',
            key: 'legacy-key',
          },
        },
      }, null, 2),
      'utf8',
    );

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { saveProviderKeyToOpenClaw } = await import('@electron/utils/openclaw-auth');

    await saveProviderKeyToOpenClaw('openrouter', 'sk-test');

    const mainProfiles = await readAuthProfiles('main');
    const test3Profiles = await readAuthProfiles('test3');
    const staleProfiles = await readAuthProfiles('test2');

    expect((mainProfiles.profiles as Record<string, { key: string }>)['openrouter:default'].key).toBe('sk-test');
    expect((test3Profiles.profiles as Record<string, { key: string }>)['openrouter:default'].key).toBe('sk-test');
    expect(staleProfiles.profiles).toEqual({
      'legacy:default': {
        type: 'api_key',
        provider: 'legacy',
        key: 'legacy-key',
      },
    });
    expect(logSpy).toHaveBeenCalledWith(
      'Saved API key for provider "openrouter" to OpenClaw auth-profiles (agents: main, test3)',
    );

    logSpy.mockRestore();
  });

  it('reloads the running Gateway auth snapshot once after the write batch', async () => {
    const manager = {
      getStatus: vi.fn(() => ({ state: 'running' as const })),
      rpc: vi.fn(async (method: string) => {
        if (method === 'secrets.reload') return { ok: true };
        throw new Error(`Unexpected RPC method: ${method}`);
      }),
    };
    const { registerOpenClawConfigCoordinator } = await import('@electron/gateway/config-delivery');
    registerOpenClawConfigCoordinator(manager);
    const { saveProviderKeyToOpenClaw } = await import('@electron/utils/openclaw-auth');

    await saveProviderKeyToOpenClaw('openrouter', 'sk-test', 'main');

    expect(manager.rpc).toHaveBeenCalledOnce();
    expect(manager.rpc).toHaveBeenCalledWith('secrets.reload', {});
  });
});

describe('removeProviderKeyFromOpenClaw', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.restoreAllMocks();
    await rm(testHome, { recursive: true, force: true });
    await rm(testUserData, { recursive: true, force: true });
  });

  it('removes only the default api-key profile for a provider', async () => {
    await writeAgentAuthProfiles('main', {
      version: 1,
      profiles: {
        'custom-abc12345:default': {
          type: 'api_key',
          provider: 'custom-abc12345',
          key: 'sk-main',
        },
        'custom-abc12345:backup': {
          type: 'api_key',
          provider: 'custom-abc12345',
          key: 'sk-backup',
        },
      },
      order: {
        'custom-abc12345': [
          'custom-abc12345:default',
          'custom-abc12345:backup',
        ],
      },
      lastGood: {
        'custom-abc12345': 'custom-abc12345:default',
      },
    });

    const { removeProviderKeyFromOpenClaw } = await import('@electron/utils/openclaw-auth');

    await removeProviderKeyFromOpenClaw('custom-abc12345', 'main');

    const mainProfiles = await readAuthProfiles('main');
    expect(mainProfiles.profiles).toEqual({
      'custom-abc12345:backup': {
        type: 'api_key',
        provider: 'custom-abc12345',
        key: 'sk-backup',
      },
    });
    expect(mainProfiles.order).toEqual({
      'custom-abc12345': ['custom-abc12345:backup'],
    });
    expect(mainProfiles.lastGood).toEqual({});
  });

  it('cleans stale default-profile references even when the profile object is already missing', async () => {
    await writeAgentAuthProfiles('main', {
      version: 1,
      profiles: {
        'custom-abc12345:backup': {
          type: 'api_key',
          provider: 'custom-abc12345',
          key: 'sk-backup',
        },
      },
      order: {
        'custom-abc12345': [
          'custom-abc12345:default',
          'custom-abc12345:backup',
        ],
      },
      lastGood: {
        'custom-abc12345': 'custom-abc12345:default',
      },
    });

    const { removeProviderKeyFromOpenClaw } = await import('@electron/utils/openclaw-auth');

    await removeProviderKeyFromOpenClaw('custom-abc12345', 'main');

    const mainProfiles = await readAuthProfiles('main');
    expect(mainProfiles.profiles).toEqual({
      'custom-abc12345:backup': {
        type: 'api_key',
        provider: 'custom-abc12345',
        key: 'sk-backup',
      },
    });
    expect(mainProfiles.order).toEqual({
      'custom-abc12345': ['custom-abc12345:backup'],
    });
    expect(mainProfiles.lastGood).toEqual({});
  });

  it('does not remove oauth default profiles when deleting only an api key', async () => {
    await writeAgentAuthProfiles('main', {
      version: 1,
      profiles: {
        'openai-codex:default': {
          type: 'oauth',
          provider: 'openai-codex',
          access: 'acc',
          refresh: 'ref',
          expires: 1,
        },
      },
      order: {
        'openai-codex': ['openai-codex:default'],
      },
      lastGood: {
        'openai-codex': 'openai-codex:default',
      },
    });

    const { removeProviderKeyFromOpenClaw } = await import('@electron/utils/openclaw-auth');

    await removeProviderKeyFromOpenClaw('openai-codex', 'main');

    const mainProfiles = await readAuthProfiles('main');
    expect(mainProfiles.profiles).toEqual({
      'openai-codex:default': {
        type: 'oauth',
        provider: 'openai-codex',
        access: 'acc',
        refresh: 'ref',
        expires: 1,
      },
    });
    expect(mainProfiles.order).toEqual({
      'openai-codex': ['openai-codex:default'],
    });
    expect(mainProfiles.lastGood).toEqual({
      'openai-codex': 'openai-codex:default',
    });
  });

  it('removes api-key defaults for oauth-capable providers that support api keys', async () => {
    await writeAgentAuthProfiles('main', {
      version: 1,
      profiles: {
        'minimax-portal:default': {
          type: 'api_key',
          provider: 'minimax-portal',
          key: 'sk-minimax',
        },
        'minimax-portal:oauth-backup': {
          type: 'oauth',
          provider: 'minimax-portal',
          access: 'acc',
          refresh: 'ref',
          expires: 1,
        },
      },
      order: {
        'minimax-portal': [
          'minimax-portal:default',
          'minimax-portal:oauth-backup',
        ],
      },
      lastGood: {
        'minimax-portal': 'minimax-portal:default',
      },
    });

    const { removeProviderKeyFromOpenClaw } = await import('@electron/utils/openclaw-auth');

    await removeProviderKeyFromOpenClaw('minimax-portal', 'main');

    const mainProfiles = await readAuthProfiles('main');
    expect(mainProfiles.profiles).toEqual({
      'minimax-portal:oauth-backup': {
        type: 'oauth',
        provider: 'minimax-portal',
        access: 'acc',
        refresh: 'ref',
        expires: 1,
      },
    });
    expect(mainProfiles.order).toEqual({
      'minimax-portal': ['minimax-portal:oauth-backup'],
    });
    expect(mainProfiles.lastGood).toEqual({});
  });
});

describe('sanitizeOpenClawConfig', () => {
  afterEach(() => { getSettingMock.mockReset(); });

  beforeEach(async () => {
    vi.resetModules();
    vi.restoreAllMocks();
    await rm(testHome, { recursive: true, force: true });
    await rm(testUserData, { recursive: true, force: true });
  });

  it('skips sanitization when openclaw.json does not exist', async () => {
    // Ensure the .openclaw dir doesn't exist at all
    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    // Should not throw and should not create the file
    await expect(sanitizeOpenClawConfig()).resolves.toBeUndefined();

    const configPath = join(testHome, '.openclaw', 'openclaw.json');
    await expect(readFile(configPath, 'utf8')).rejects.toThrow();

    logSpy.mockRestore();
  });

  it('skips sanitization when openclaw.json contains invalid JSON', async () => {
    // Simulate a corrupted file: readJsonFile returns null, sanitize must bail out
    const openclawDir = join(testHome, '.openclaw');
    await mkdir(openclawDir, { recursive: true });
    const configPath = join(openclawDir, 'openclaw.json');
    await writeFile(configPath, 'NOT VALID JSON {{{', 'utf8');
    const before = await readFile(configPath, 'utf8');

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await sanitizeOpenClawConfig();

    const after = await readFile(configPath, 'utf8');
    // Corrupt file must not be overwritten
    expect(after).toBe(before);

    logSpy.mockRestore();
  });

  it('sanitizes valid JSON5 instead of treating it as corrupt', async () => {
    const openclawDir = join(testHome, '.openclaw');
    await mkdir(openclawDir, { recursive: true });
    const configPath = join(openclawDir, 'openclaw.json');
    await writeFile(configPath, '{\n  // OpenClaw accepts comments\n  commands: { restart: false, },\n}\n', 'utf8');
    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await sanitizeOpenClawConfig();

    const result = JSON.parse(await readFile(configPath, 'utf8')) as Record<string, unknown>;
    expect(result.commands).toEqual({ restart: false });
    expect((result.tools as Record<string, unknown>).profile).toBe('full');
    logSpy.mockRestore();
  });

  it('migrates legacy agents.list to keyed agents.entries before Gateway launch', async () => {
    await writeOpenClawJson({
      agents: {
        defaults: {
          workspace: '~/.openclaw/workspace',
        },
        list: [
          {
            id: 'main',
            name: 'Main Agent',
            default: true,
            workspace: '~/.openclaw/workspace',
            agentDir: '~/.openclaw/agents/main/agent',
            model: { primary: 'openai/gpt-5' },
          },
          {
            id: 'coder',
            name: 'Coder',
            workspace: '~/.openclaw/workspace-coder',
            agentDir: '~/.openclaw/agents/coder/agent',
          },
        ],
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const agents = result.agents as Record<string, unknown>;
    expect(agents).not.toHaveProperty('list');
    expect(agents.ownership).toBe('explicit');
    expect(agents.defaults).toEqual({
      workspace: '~/.openclaw/workspace',
      systemAgent: { agentId: 'main' },
      heartbeat: { agentId: 'main' },
    });
    expect(agents.entries).toEqual({
      main: {
        name: 'Main Agent',
        workspace: '~/.openclaw/workspace',
        agentDir: '~/.openclaw/agents/main/agent',
        model: { primary: 'openai/gpt-5' },
      },
      coder: {
        name: 'Coder',
        workspace: '~/.openclaw/workspace-coder',
        agentDir: '~/.openclaw/agents/coder/agent',
      },
    });
    expect(logSpy).toHaveBeenCalledWith(
      '[sanitize] Migrated legacy "agents.list" to keyed "agents.entries"',
    );

    logSpy.mockRestore();
  });

  it('moves the legacy image generation model and all its options before Gateway startup', async () => {
    const image = {
      primary: 'clawx-openai-image/qwen-image-3.0',
      fallbacks: ['openai/gpt-image-2'],
      timeoutMs: 180_000,
    };
    await writeOpenClawJson({ agents: { defaults: { imageGenerationModel: image } } });
    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');

    await sanitizeOpenClawConfig();
    const migrated = await readOpenClawJson();
    expect(migrated).toHaveProperty('agents.defaults.mediaModels', { image });
    expect(migrated).not.toHaveProperty('agents.defaults.imageGenerationModel');

    await sanitizeOpenClawConfig();
    expect(await readOpenClawJson()).toEqual(migrated);
  });

  it.each([
    { mediaModels: { video: 'provider/video' }, image: 'provider/legacy' },
    { mediaModels: { video: 'provider/video', image: 'provider/current' }, image: 'provider/current' },
  ])('preserves existing media settings when migrating into $mediaModels', async ({ mediaModels, image }) => {
    await writeOpenClawJson({ agents: { defaults: { imageGenerationModel: 'provider/legacy', mediaModels } } });
    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');

    await sanitizeOpenClawConfig();
    const result = await readOpenClawJson();
    expect(result).toHaveProperty('agents.defaults.mediaModels', { video: 'provider/video', image });
    expect(result).not.toHaveProperty('agents.defaults.imageGenerationModel');
  });

  describe('legacy image model migration', () => {
    const stateDir = resolve(testHome, '.openclaw');
    const legacy = {
      primary: 'clawx-openai-image/image-2',
      fallbacks: ['openai/gpt-image-2'],
      timeoutMs: 180_000,
    };
    const current = { primary: 'openai/gpt-image-2', fallbacks: ['provider/alternate'] };

    beforeEach(() => {
      vi.stubEnv('OPENCLAW_STATE_DIR', stateDir);
      vi.stubEnv('OPENCLAW_CONFIG_PATH', join(stateDir, 'openclaw.json'));
    });
    afterEach(() => vi.unstubAllEnvs());

    async function readValidatedMediaModels() {
      const snapshot = await readConfigFileSnapshot({
        observe: false,
        isolateEnv: true,
        skipPluginValidation: true,
      });
      expect(snapshot.issues).toEqual([]);
      expect(snapshot.valid).toBe(true);
      return snapshot.sourceConfig.agents?.defaults?.mediaModels;
    }

    it.each([
      { name: 'keeps an included image selection', included: { image: current, video: 'provider/video' } },
      { name: 'adds the legacy selection beside included settings', included: { video: 'provider/video' } },
    ])('$name', async ({ included }) => {
      const include = { $include: './media.json' };
      await writeOpenClawJson({
        agents: { entries: { main: {} }, defaults: { mediaModels: include, imageGenerationModel: legacy } },
      });
      const includePath = join(stateDir, 'media.json');
      const original = JSON.stringify(included, null, 2);
      await writeFile(includePath, original, 'utf8');
      const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');

      await sanitizeOpenClawConfig();

      const migrated = await readOpenClawJson();
      expect(migrated).not.toHaveProperty('agents.defaults.imageGenerationModel');
      const expectedLocal = included.image ? include : { ...include, image: legacy };
      expect(migrated).toHaveProperty('agents.defaults.mediaModels', expectedLocal);
      expect(await readFile(includePath, 'utf8')).toBe(original);
      expect(await readValidatedMediaModels()).toEqual({ image: included.image ?? legacy, video: 'provider/video' });
    });

    it('removes a null override so the included image selection stays editable', async () => {
      const include = { $include: './media.json' };
      const defaults = { imageGenerationModel: legacy, mediaModels: { ...include, image: null } };
      await writeOpenClawJson({ agents: { entries: { main: {} }, defaults } });
      const includePath = join(stateDir, 'media.json');
      const included = { image: current, video: 'provider/video' };
      const original = JSON.stringify(included, null, 2);
      await writeFile(includePath, original, 'utf8');
      const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');

      await sanitizeOpenClawConfig();

      const migrated = await readOpenClawJson();
      expect(migrated).not.toHaveProperty('agents.defaults.imageGenerationModel');
      expect(migrated).toHaveProperty('agents.defaults.mediaModels', include);
      expect(await readFile(includePath, 'utf8')).toBe(original);
      expect(await readValidatedMediaModels()).toEqual(included);

      const edited = { ...included, image: { primary: 'provider/new', fallbacks: ['provider/new-fallback'] } };
      await writeFile(includePath, JSON.stringify(edited), 'utf8');
      expect(await readValidatedMediaModels()).toEqual(edited);
    });

    it('retains the legacy selection until a missing media include can be read', async () => {
      const defaults = { imageGenerationModel: legacy, mediaModels: { $include: './missing.json' } };
      await writeOpenClawJson({ agents: { entries: { main: {} }, defaults } });
      const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');

      await sanitizeOpenClawConfig();

      expect(await readOpenClawJson()).toHaveProperty('agents.defaults', defaults);
    });

    it('recovers the complete legacy selection when the canonical image is null', async () => {
      await writeOpenClawJson({
        agents: {
          entries: { main: {} },
          defaults: { imageGenerationModel: legacy, mediaModels: { image: null, video: 'provider/video' } },
        },
      });
      const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');

      await sanitizeOpenClawConfig();

      const migrated = await readOpenClawJson();
      expect(migrated).not.toHaveProperty('agents.defaults.imageGenerationModel');
      expect(await readValidatedMediaModels()).toEqual({ image: legacy, video: 'provider/video' });
      await sanitizeOpenClawConfig();
      expect(await readOpenClawJson()).toEqual(migrated);
    });
  });

  it.each([{ mediaModels: null }, { mediaModels: ['provider/video'] }])('retains malformed mediaModels $mediaModels and the legacy value for Doctor', async ({ mediaModels }) => {
    const defaults = { imageGenerationModel: 'provider/legacy', mediaModels };
    await writeOpenClawJson({ agents: { defaults } });
    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');

    await sanitizeOpenClawConfig();
    expect(await readOpenClawJson()).toHaveProperty('agents.defaults', defaults);
  });

  it('repairs additional legacy config keys rejected by OpenClaw 2026.10', async () => {
    await writeOpenClawJson({
      agents: {
        defaults: {
          memorySearch: { enabled: true, provider: 'none' },
          mediaGenerationAutoProviderFallback: false,
        },
        entries: {
          main: {
            memorySearch: { provider: 'openai' },
          },
        },
      },
      meta: {
        lastTouchedVersion: '2026.7.1-2',
        lastTouchedAt: '2026-10-26T08:30:27.881Z',
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    expect(result).toMatchObject({
      memory: { search: { enabled: true, provider: 'none' } },
      meta: { lastTouchedVersion: '2026.7.1-2' },
      agents: {
        defaults: {},
        entries: {
          main: { memory: { search: { provider: 'openai' } } },
        },
      },
    });
    expect(result).not.toHaveProperty('meta.lastTouchedAt');
    expect(result).not.toHaveProperty('agents.defaults.memorySearch');
    expect(result).not.toHaveProperty('agents.defaults.mediaGenerationAutoProviderFallback');
    expect(result).not.toHaveProperty('agents.entries.main.memorySearch');
  });

  it('leaves malformed legacy agent rosters for OpenClaw Doctor', async () => {
    await writeOpenClawJson({
      agents: {
        list: [{ id: 'main' }, { name: 'missing-id' }],
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    expect((result.agents as Record<string, unknown>).list).toEqual([
      { id: 'main' },
      { name: 'missing-id' },
    ]);
    expect(result.agents).not.toHaveProperty('entries');
  });

  it('routes existing GPT models on startup and removes only obsolete Astra defaults', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          'custom-example': {
            baseUrl: 'https://example.com/v1',
            api: 'openai-completions',
            models: [
              { id: 'gpt-6-astra', name: 'Astra' },
              { id: 'GPT-6.4-Astra', reasoning: false },
              { id: 'gpt-5.5', api: 'openai-completions' },
              { id: 'relay-astra' },
            ],
          },
        },
      },
      agents: {
        defaults: {
          models: {
            'custom-example/gpt-6-astra': {
              alias: 'astra',
              params: { extra_body: { reasoning_effort: 'none', keep: true } },
            },
            'custom-example/GPT-6.4-Astra': { params: { extraBody: { reasoning_effort: 'low', keep: true } } },
            'custom-example/gpt-5.5': { params: { extra_body: { reasoning_effort: 'low' } } },
            'custom-example/relay-astra': { params: { extra_body: { reasoning_effort: 'none' } } },
          },
        },
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    expect(result).toHaveProperty(['models', 'providers', 'custom-example', 'models'], [
      { id: 'gpt-6-astra', name: 'Astra', api: 'openai-responses' },
      { id: 'GPT-6.4-Astra', reasoning: false, api: 'openai-responses' },
      { id: 'gpt-5.5', api: 'openai-responses' },
      { id: 'relay-astra' },
    ]);
    const agents = result.agents as Record<string, Record<string, unknown>>;
    const configuredModels = agents.defaults.models as Record<string, Record<string, unknown>>;
    expect(configuredModels['custom-example/gpt-6-astra']).toEqual({
      alias: 'astra',
      params: { extra_body: { keep: true } },
    });
    expect(configuredModels['custom-example/GPT-6.4-Astra'].params).toEqual({ extraBody: { keep: true } });
    expect(configuredModels['custom-example/gpt-5.5'].params).toEqual({ extra_body: { reasoning_effort: 'low' } });
    expect(configuredModels['custom-example/relay-astra'].params).toEqual({ extra_body: { reasoning_effort: 'low' } });
    await sanitizeOpenClawConfig();
    expect(await readOpenClawJson()).toEqual(result);
    logSpy.mockRestore();
  });

  it('sanitizes the running Gateway snapshot without replacing it from the fallback file', async () => {
    await writeOpenClawJson({ fallbackOnly: true });
    const rpc = vi.fn(async (method: string) => {
      if (method === 'config.get') {
        return {
          raw: JSON.stringify({ gatewayOnly: true, commands: { restart: false } }),
          hash: 'gateway-hash',
        };
      }
      if (method === 'config.set') return { ok: true };
      throw new Error(`Unexpected RPC method: ${method}`);
    });
    const { registerOpenClawConfigCoordinator } = await import('@electron/gateway/config-delivery');
    registerOpenClawConfigCoordinator({
      getStatus: () => ({ state: 'running' }),
      rpc,
    } as never);

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    expect(rpc.mock.calls.map(([method]) => method)).toEqual(['config.get', 'config.get', 'config.set']);
    const delivered = JSON.parse((rpc.mock.calls[2]?.[1] as { raw: string }).raw) as Record<string, unknown>;
    expect(delivered.gatewayOnly).toBe(true);
    expect(delivered).not.toHaveProperty('fallbackOnly');
    expect(delivered.commands).toEqual({ restart: false });
    expect(await readOpenClawJson()).toEqual({ fallbackOnly: true });
  });

  it('properly sanitizes a genuinely empty {} config (fresh install)', async () => {
    // A fresh install with {} is a valid config — sanitize should proceed
    // and enforce the ClawX tool and skill defaults.
    await writeOpenClawJson({});

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await sanitizeOpenClawConfig();

    const configPath = join(testHome, '.openclaw', 'openclaw.json');
    const result = JSON.parse(await readFile(configPath, 'utf8')) as Record<string, unknown>;
    // Fresh install should get tools settings enforced
    const tools = result.tools as Record<string, unknown>;
    expect(tools.profile).toBe('full');
    expect(tools.deny).toEqual(CLAWX_DESKTOP_TOOL_DENY);
    expect(tools.exec).toEqual({ mode: 'full' });
    const gateway = result.gateway as Record<string, unknown>;
    const gatewayTools = gateway.tools as Record<string, unknown>;
    expect(gatewayTools.deny).toEqual(CLAWX_DESKTOP_TOOL_DENY);
    const skills = result.skills as Record<string, unknown>;
    const workshop = skills.workshop as Record<string, unknown>;
    expect(workshop.autonomous).toEqual({ mode: 'off' });
    const entries = skills.entries as Record<string, Record<string, unknown>>;
    expect(entries['skill-creator'].enabled).toBe(true);

    logSpy.mockRestore();
  });

  it('replaces exec approval and Skill Workshop keys retired by OpenClaw 2026.10', async () => {
    await writeOpenClawJson({
      tools: { exec: { security: 'full', ask: 'off', timeoutSec: 30 } },
      skills: { workshop: { autonomous: { enabled: false } } },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    expect((result.tools as Record<string, unknown>).exec).toEqual({ mode: 'full', timeoutSec: 30 });
    expect(((result.skills as Record<string, unknown>).workshop as Record<string, unknown>).autonomous)
      .toEqual({ mode: 'off' });

    logSpy.mockRestore();
  });

  it('preserves user config (memory, agents, channels) when enforcing tools settings', async () => {
    await writeOpenClawJson({
      agents: { defaults: { model: { primary: 'openai/gpt-4' } } },
      channels: { discord: { token: 'tok', enabled: true } },
      memory: { enabled: true, limit: 100 },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await sanitizeOpenClawConfig();

    const configPath = join(testHome, '.openclaw', 'openclaw.json');
    const result = JSON.parse(await readFile(configPath, 'utf8')) as Record<string, unknown>;

    // User-owned sections must survive the sanitize pass
    expect(result.memory).toEqual({ enabled: true, limit: 100 });
    expect(result.channels).toEqual({ discord: { token: 'tok', enabled: true } });
    expect((result.agents as Record<string, unknown>).defaults).toEqual({
      model: { primary: 'openai/gpt-4' },
    });
    // tools settings should now be enforced
    const tools = result.tools as Record<string, unknown>;
    expect(tools.profile).toBe('full');
    expect(tools.deny).toEqual(CLAWX_DESKTOP_TOOL_DENY);
    const gateway = result.gateway as Record<string, unknown>;
    expect((gateway.tools as Record<string, unknown>).deny).toEqual(CLAWX_DESKTOP_TOOL_DENY);
    const skills = result.skills as Record<string, unknown>;
    expect((skills.workshop as Record<string, unknown>).autonomous).toEqual({ mode: 'off' });
    expect((skills.entries as Record<string, Record<string, unknown>>)['skill-creator'].enabled).toBe(true);

    logSpy.mockRestore();
  });

  it('preserves existing denied tools while adding ClawX-required deny entries', async () => {
    await writeOpenClawJson({
      tools: {
        deny: ['browser'],
      },
      gateway: {
        tools: {
          deny: ['custom_gateway_tool'],
        },
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const tools = result.tools as Record<string, unknown>;
    expect(tools.deny).toEqual(['browser', ...CLAWX_DESKTOP_TOOL_DENY]);
    const gateway = result.gateway as Record<string, unknown>;
    expect((gateway.tools as Record<string, unknown>).deny).toEqual([
      'custom_gateway_tool',
      ...CLAWX_DESKTOP_TOOL_DENY,
    ]);
  });

  it('migrates legacy tools.web.search.kimi into moonshot plugin config', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          moonshot: { baseUrl: 'https://api.moonshot.cn/v1', api: 'openai-completions' },
        },
      },
      tools: {
        web: {
          search: {
            kimi: {
              apiKey: 'stale-inline-key',
              baseUrl: 'https://api.moonshot.cn/v1',
            },
          },
        },
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const tools = (result.tools as Record<string, unknown> | undefined) || {};
    const web = (tools.web as Record<string, unknown> | undefined) || {};
    const search = (web.search as Record<string, unknown> | undefined) || {};
    const moonshot = ((((result.plugins as Record<string, unknown>).entries as Record<string, unknown>).moonshot as Record<string, unknown>).config as Record<string, unknown>).webSearch as Record<string, unknown>;

    expect(search).not.toHaveProperty('kimi');
    expect(moonshot).not.toHaveProperty('apiKey');
    expect(moonshot.baseUrl).toBe('https://api.moonshot.cn/v1');
  });

  it('mirrors telegram default account credentials to top level during sanitize', async () => {
    await writeOpenClawJson({
      channels: {
        telegram: {
          enabled: true,
          defaultAccount: 'default',
          accounts: {
            default: {
              botToken: 'telegram-token',
              enabled: true,
            },
          },
          proxy: 'socks5://127.0.0.1:7891',
        },
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const channels = result.channels as Record<string, Record<string, unknown>>;
    const telegram = channels.telegram;
    // telegram is NOT in the exclude set, so credentials are mirrored to top level
    expect(telegram.proxy).toBe('socks5://127.0.0.1:7891');
    expect(telegram.botToken).toBe('telegram-token');
  });

  it('migrates legacy plugin-only channel accounts before stripping credential mirrors', async () => {
    await writeOpenClawJson({
      plugins: {
        enabled: true,
        allow: ['discord', 'whatsapp', 'qqbot'],
        entries: {
          discord: {
            enabled: true,
            defaultAccount: 'discord-agent',
            accounts: {
              'discord-agent': { enabled: true, token: 'discord-token' },
            },
          },
          whatsapp: {
            enabled: true,
            defaultAccount: 'whatsapp-agent',
            accounts: {
              'whatsapp-agent': { enabled: true, phoneNumber: '+15555550123' },
            },
          },
          qqbot: {
            enabled: true,
            defaultAccount: 'qq-agent',
            accounts: {
              'qq-agent': { enabled: true, appId: 'qq-app', clientSecret: 'qq-secret' },
            },
          },
        },
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const channels = result.channels as Record<string, Record<string, unknown>>;
    expect(channels.discord.defaultAccount).toBe('discord-agent');
    expect(channels.discord.accounts).toEqual({
      'discord-agent': { enabled: true, token: 'discord-token' },
    });
    expect(channels.discord.token).toBe('discord-token');
    expect(channels.whatsapp.accounts).toEqual({
      'whatsapp-agent': { enabled: true, phoneNumber: '+15555550123' },
    });
    // Tencent QQBot 2.0 uses the first named account when the root has no
    // credentials, so the selected named default stays default.
    expect(channels.qqbot).toEqual({
      enabled: true,
      allowFrom: ['openclaw:approval-disabled'],
      dmPolicy: 'open',
      accounts: {
        'qq-agent': {
          enabled: true,
          appId: 'qq-app',
          clientSecret: 'qq-secret',
          allowFrom: ['openclaw:approval-disabled'],
          dmPolicy: 'open',
        },
      },
    });

    const plugins = result.plugins as Record<string, unknown>;
    const entries = plugins.entries as Record<string, Record<string, unknown>>;
    expect(entries.discord).toEqual({ enabled: true });
    expect(entries.whatsapp).toEqual({ enabled: true });
    expect(entries['openclaw-qqbot']).toEqual({ enabled: true });
    expect(entries.qqbot).toBeUndefined();
  });

  it('moves QQBot activation onto Tencent QQBot 2.0 and its account shape', async () => {
    await writeOpenClawJson({
      channels: {
        qqbot: {
          enabled: true,
          appId: 'qq-app',
          clientSecret: 'qq-secret',
          accounts: {
            default: { appId: 'qq-app', clientSecret: 'qq-secret', enabled: true },
          },
        },
      },
      plugins: {
        enabled: true,
        allow: ['qqbot'],
        entries: {
          qqbot: {
            enabled: true,
            defaultAccount: 'default',
            accounts: {
              default: { appId: 'qq-app', clientSecret: 'qq-secret', enabled: true },
            },
          },
        },
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    const entries = plugins.entries as Record<string, Record<string, unknown>>;
    expect(plugins.allow).toEqual(['openclaw-qqbot']);
    expect(entries['openclaw-qqbot']).toEqual({ enabled: true });
    expect(entries.qqbot).toBeUndefined();
    expect((result.channels as Record<string, unknown>).qqbot).toEqual({
      enabled: true,
      appId: 'qq-app',
      clientSecret: 'qq-secret',
      allowFrom: ['openclaw:approval-disabled'],
      dmPolicy: 'open',
    });
  });

  it('recovers external plugin registrations for legacy channel-only configs', async () => {
    await writeOpenClawJson({
      channels: {
        discord: { enabled: true, token: 'discord-token' },
        whatsapp: { enabled: true },
        qqbot: { enabled: true, appId: 'qq-app', clientSecret: 'qq-secret' },
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    const entries = plugins.entries as Record<string, Record<string, unknown>>;
    expect(plugins.allow).toEqual(expect.arrayContaining(['discord', 'whatsapp', 'openclaw-qqbot']));
    expect(entries.discord).toEqual({ enabled: true });
    expect(entries.whatsapp).toEqual({ enabled: true });
    expect(entries['openclaw-qqbot']).toEqual({ enabled: true });
  });

  it('leaves QQBot approval and secret-file policies for OpenClaw Doctor', async () => {
    const qqbot = {
      enabled: true,
      appId: 'qq-app',
      clientSecretFile: '/secure/qq-secret',
      execApprovals: { enabled: true, approvers: ['USER1'] },
      accounts: {
        default: { appId: 'qq-app', clientSecretFile: '/secure/qq-secret', enabled: true },
      },
      defaultAccount: 'default',
    };
    await writeOpenClawJson({
      channels: { qqbot },
      plugins: { enabled: true, allow: ['qqbot'], entries: { qqbot: { enabled: true } } },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    expect((result.channels as Record<string, unknown>).qqbot).toEqual(qqbot);
    expect((result.plugins as Record<string, unknown>).allow).toEqual(['openclaw-qqbot']);
  });

  it('normalizes legacy feishu plugin state to a single external plugin and removes built-in feishu', async () => {
    await writeOpenClawJson({
      channels: {
        feishu: {
          enabled: true,
          appId: 'cli-feishu-app',
          appSecret: 'cli-feishu-secret',
        },
      },
      plugins: {
        enabled: true,
        allow: ['custom-plugin', 'feishu', 'openclaw-lark'],
        entries: {
          'custom-plugin': { enabled: true },
          feishu: { enabled: true },
          'openclaw-lark': { enabled: true, config: { preserved: true } },
        },
      },
    });

    const legacyPluginDir = join(testHome, '.openclaw', 'extensions', 'openclaw-lark');
    await mkdir(legacyPluginDir, { recursive: true });
    await writeFile(
      join(legacyPluginDir, 'openclaw.plugin.json'),
      JSON.stringify({ id: 'openclaw-lark' }, null, 2),
      'utf8',
    );

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    const allow = plugins.allow as string[];
    const entries = plugins.entries as Record<string, Record<string, unknown>>;

    expect(allow).toContain('openclaw-lark');
    expect(allow).not.toContain('feishu');
    expect(entries['openclaw-lark']).toEqual({
      enabled: true,
      config: { preserved: true },
    });
    expect(entries.feishu).toBeUndefined();
  });

  it('re-points Feishu activation at the upgraded mirror after prelaunch plugin maintenance', async () => {
    await writeOpenClawJson({
      channels: {
        feishu: { enabled: true, appId: 'cli-feishu-app', appSecret: 'cli-feishu-secret' },
      },
      plugins: {
        enabled: true,
        allow: ['openclaw-lark'],
        entries: { 'openclaw-lark': { enabled: true, config: { preserved: true } } },
      },
    });
    // ClawX 0.6.1 mirrored @larksuite/openclaw-lark into this directory.
    const mirrorDir = join(testHome, '.openclaw', 'extensions', 'feishu-openclaw-plugin');
    await mkdir(mirrorDir, { recursive: true });
    await writeFile(join(mirrorDir, 'openclaw.plugin.json'), JSON.stringify({ id: 'openclaw-lark' }), 'utf8');

    const {
      sanitizeOpenClawConfig,
      syncFeishuPluginRegistrationWithInstalledPlugin,
    } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();
    expect(((await readOpenClawJson()).plugins as Record<string, unknown>).allow).toEqual(['openclaw-lark']);

    // Prelaunch maintenance replaces the mirror with the bundled @openclaw/feishu.
    await writeFile(join(mirrorDir, 'openclaw.plugin.json'), JSON.stringify({ id: 'feishu' }), 'utf8');
    await syncFeishuPluginRegistrationWithInstalledPlugin();

    const plugins = (await readOpenClawJson()).plugins as Record<string, unknown>;
    expect(plugins.allow).toEqual(['feishu']);
    // openclaw-lark settings would violate the official plugin's empty configSchema.
    expect(plugins.entries).toEqual({ feishu: { enabled: true } });
  });

  const OFFICIAL_FEISHU_ENTRY_SCHEMA = {
    type: 'object',
    properties: {
      enabled: { type: 'boolean' },
      appId: { type: 'string' },
      appSecret: { type: 'string' },
      dmPolicy: { type: 'string' },
      allowFrom: { type: 'array' },
      groups: { type: 'object', additionalProperties: { type: 'object' } },
      streaming: {
        type: 'object',
        properties: { mode: { type: 'string', enum: ['off', 'partial'] } },
        additionalProperties: false,
      },
      tools: {
        type: 'object',
        properties: { doc: { type: 'boolean' }, bitable: { type: 'boolean' } },
        additionalProperties: false,
      },
    },
    additionalProperties: false,
  };
  const OFFICIAL_FEISHU_MANIFEST = {
    id: 'feishu',
    configSchema: { type: 'object', additionalProperties: false, properties: {} },
    channelConfigs: {
      feishu: {
        schema: {
          ...OFFICIAL_FEISHU_ENTRY_SCHEMA,
          properties: {
            ...OFFICIAL_FEISHU_ENTRY_SCHEMA.properties,
            defaultAccount: { type: 'string' },
            accounts: { type: 'object', additionalProperties: OFFICIAL_FEISHU_ENTRY_SCHEMA },
          },
        },
      },
    },
  };

  async function upgradeLegacyFeishuMirror(feishu: Record<string, unknown>): Promise<Record<string, unknown>> {
    await writeOpenClawJson({
      channels: { feishu },
      plugins: { enabled: true, allow: ['openclaw-lark'], entries: { 'openclaw-lark': { enabled: true } } },
    });
    const mirrorDir = join(testHome, '.openclaw', 'extensions', 'feishu-openclaw-plugin');
    await mkdir(mirrorDir, { recursive: true });
    await writeFile(join(mirrorDir, 'openclaw.plugin.json'), JSON.stringify(OFFICIAL_FEISHU_MANIFEST), 'utf8');
    const { syncFeishuPluginRegistrationWithInstalledPlugin } = await import('@electron/utils/openclaw-auth');
    await syncFeishuPluginRegistrationWithInstalledPlugin();
    return (await readOpenClawJson()).channels as Record<string, unknown>;
  }

  it('drops openclaw-lark channel settings the official Feishu schema rejects when activation moves', async () => {
    const channels = await upgradeLegacyFeishuMirror({
      enabled: true,
      appId: 'cli-feishu-app',
      appSecret: 'cli-feishu-secret',
      dmPolicy: 'open',
      allowFrom: ['*'],
      streaming: true,
      footer: { enabled: true },
      threadSession: true,
      uat: { enabled: true },
      replyMode: 'streaming',
      tools: { doc: true, calendar: true },
      groups: { oc_1: { requireMention: true, larkOnly: true } },
      accounts: {
        default: { appId: 'cli-feishu-app', appSecret: 'cli-feishu-secret', streaming: false, footer: {} },
      },
    });

    expect(channels.feishu).toEqual({
      enabled: true,
      appId: 'cli-feishu-app',
      appSecret: 'cli-feishu-secret',
      dmPolicy: 'open',
      allowFrom: ['*'],
      streaming: { mode: 'partial' },
      tools: { doc: true },
      groups: { oc_1: { requireMention: true, larkOnly: true } },
      accounts: {
        default: { appId: 'cli-feishu-app', appSecret: 'cli-feishu-secret', streaming: { mode: 'off' } },
      },
    });
  });

  it('leaves aliases that the official Feishu Doctor contract migrates', async () => {
    const channels = await upgradeLegacyFeishuMirror({
      enabled: true,
      appId: 'cli-feishu-app',
      appSecret: 'cli-feishu-secret',
      streaming: true,
      streamMode: 'off',
      blockStreaming: true,
      webhookPort: 3000,
      tools: { base: true },
    });

    expect(channels.feishu).toEqual({
      enabled: true,
      appId: 'cli-feishu-app',
      appSecret: 'cli-feishu-secret',
      streaming: true,
      streamMode: 'off',
      blockStreaming: true,
      webhookPort: 3000,
      tools: { base: true },
    });
  });

  it('does not prune Feishu channel settings once activation is already on the official plugin', async () => {
    await writeOpenClawJson({
      channels: { feishu: { enabled: true, appId: 'cli-feishu-app', appSecret: 'cli-feishu-secret', footer: {} } },
      plugins: { enabled: true, allow: ['feishu'], entries: { feishu: { enabled: true } } },
    });
    const mirrorDir = join(testHome, '.openclaw', 'extensions', 'feishu-openclaw-plugin');
    await mkdir(mirrorDir, { recursive: true });
    await writeFile(join(mirrorDir, 'openclaw.plugin.json'), JSON.stringify(OFFICIAL_FEISHU_MANIFEST), 'utf8');

    const { syncFeishuPluginRegistrationWithInstalledPlugin } = await import('@electron/utils/openclaw-auth');
    await syncFeishuPluginRegistrationWithInstalledPlugin();

    const channels = (await readOpenClawJson()).channels as Record<string, Record<string, unknown>>;
    expect(channels.feishu.footer).toEqual({});
  });

  it('removes residual feishu plugin registrations when feishu channel is not configured', async () => {
    await writeOpenClawJson({
      channels: {
        telegram: {
          enabled: true,
          botToken: 'telegram-token',
        },
      },
      plugins: {
        enabled: true,
        allow: ['custom-plugin', 'feishu', 'openclaw-lark'],
        entries: {
          'custom-plugin': { enabled: true },
          feishu: { enabled: false },
          'openclaw-lark': { enabled: true },
        },
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    const allow = plugins.allow as string[];
    const entries = plugins.entries as Record<string, Record<string, unknown>>;

    expect(allow).toContain('custom-plugin');
    expect(allow).not.toContain('feishu');
    expect(allow).not.toContain('openclaw-lark');
    expect(entries['custom-plugin']).toEqual({ enabled: true });
    expect(entries.feishu).toBeUndefined();
    expect(entries['openclaw-lark']).toBeUndefined();
  });

  it('recovers an official DingTalk channel config when plugins metadata is absent', async () => {
    await writeOpenClawJson({
      channels: {
        'dingtalk-connector': {
          enabled: true,
          clientId: 'dt-client-id',
          clientSecret: 'dt-secret',
        },
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const channels = result.channels as Record<string, Record<string, unknown>>;
    const plugins = result.plugins as {
      enabled?: boolean;
      allow?: string[];
      entries?: Record<string, { enabled?: boolean }>;
    };
    expect(channels['dingtalk-connector']).toBeUndefined();
    expect(channels.dingtalk).toMatchObject({
      enabled: true,
      clientId: 'dt-client-id',
      clientSecret: 'dt-secret',
      requireMention: true,
    });
    expect(plugins).toMatchObject({
      enabled: true,
      allow: expect.arrayContaining(['dingtalk']),
      entries: { dingtalk: { enabled: true } },
    });
  });

  it('keeps defaultAccount on official DingTalk schema and strips soimy-only fields', async () => {
    await writeOpenClawJson({
      channels: {
        dingtalk: {
          enabled: true,
          defaultAccount: 'default',
          messageType: 'card',
          cardStreamingMode: 'realtime',
          accounts: {
            default: {
              clientId: 'dt-client-id-nested',
              clientSecret: 'dt-secret-nested',
              enabled: true,
            },
          },
          clientId: 'dt-client-id',
          clientSecret: 'dt-secret',
        },
        'dingtalk-connector': {
          enabled: true,
          clientId: 'other-client',
        },
      },
      plugins: {
        allow: ['dingtalk-connector'],
        entries: {
          'dingtalk-connector': { enabled: true },
        },
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const channels = result.channels as Record<string, Record<string, unknown>>;
    const plugins = result.plugins as { allow?: string[]; entries?: Record<string, { enabled?: boolean }> };
    const dingtalk = channels.dingtalk;
    expect(dingtalk.enabled).toBe(true);
    expect(dingtalk.defaultAccount).toBe('default');
    expect(dingtalk.groupReplyMode).toBe('aicard');
    expect(dingtalk.requireMention).toBe(false);
    expect(dingtalk.messageType).toBeUndefined();
    expect(dingtalk.cardStreamingMode).toBeUndefined();
    expect(channels['dingtalk-connector']).toBeUndefined();
    expect(dingtalk.accounts).toEqual({
      default: {
        clientId: 'dt-client-id-nested',
        clientSecret: 'dt-secret-nested',
        enabled: true,
        requireMention: false,
      },
    });
    expect(dingtalk.clientId).toBe('dt-client-id');
    expect(dingtalk.clientSecret).toBe('dt-secret');
    expect(plugins.allow).toContain('dingtalk');
    expect(plugins.allow).not.toContain('dingtalk-connector');
    expect(plugins.entries?.dingtalk).toEqual({ enabled: true });
    expect(plugins.entries?.['dingtalk-connector']).toBeUndefined();
  });

  it('removes stale minimax-portal-auth plugin entries when merged minimax plugin is installed', async () => {
    await writeOpenClawJson({
      plugins: {
        allow: ['minimax-portal-auth', 'custom-plugin'],
        entries: {
          'minimax-portal-auth': { enabled: true },
          'custom-plugin': { enabled: true },
        },
      },
      models: {
        providers: {
          'minimax-portal': {
            baseUrl: 'https://api.minimax.io/anthropic',
            api: 'anthropic-messages',
          },
        },
      },
    });

    const openclawDir = join(testHome, '.openclaw-package-sanitize');
    await mkdir(join(openclawDir, 'dist', 'extensions', 'minimax'), { recursive: true });
    await writeFile(
      join(openclawDir, 'dist', 'extensions', 'minimax', 'openclaw.plugin.json'),
      JSON.stringify({
        id: 'minimax',
        providers: ['minimax', 'minimax-portal'],
        legacyPluginIds: ['minimax-portal-auth'],
      }, null, 2),
      'utf8',
    );

    vi.doMock('@electron/utils/paths', async () => {
      const actual = await vi.importActual<typeof import('@electron/utils/paths')>('@electron/utils/paths');
      return {
        ...actual,
        getOpenClawResolvedDir: () => openclawDir,
      };
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    const allow = plugins.allow as string[];
    const entries = plugins.entries as Record<string, Record<string, unknown>>;

    expect(allow).toEqual(['custom-plugin']);
    expect(entries['minimax-portal-auth']).toBeUndefined();
    expect(entries['custom-plugin']).toEqual({ enabled: true });
  });

  it('removes stale bundled OpenClaw dist extension paths from plugins.load.paths', async () => {
    const staleAcpxPath = join(
      testHome,
      'old-workspace',
      'node_modules',
      '.pnpm',
      'openclaw@2026.4.11_hash',
      'node_modules',
      'openclaw',
      'dist',
      'extensions',
      'acpx',
    );
    await mkdir(staleAcpxPath, { recursive: true });
    await writeOpenClawJson({
      plugins: {
        load: {
          paths: [staleAcpxPath],
        },
        entries: {
          acpx: {
            enabled: true,
          },
        },
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    expect(plugins.load).toBeUndefined();
    expect((plugins.entries as Record<string, unknown>).acpx).toEqual({ enabled: true });
  });

  it.each(['plugins', 'plugins.load', 'plugins.load.paths'])(
    'cleans absolute legacy plugin paths in %s while retaining local plugins and relative package paths',
    async (shape) => {
      const localPluginPath = join(testHome, 'local-plugins', 'keep');
      await mkdir(localPluginPath, { recursive: true });
      const retainedPaths = [
        localPluginPath,
        './plugins/custom',
        'plugins/custom',
        './node_modules/openclaw/dist/extensions/custom',
        '@example/custom-plugin',
        'custom-plugin',
        'C:relative\\custom-plugin',
      ];
      const stalePaths = [
        'C:\\old-clawx\\node_modules\\openclaw\\dist\\extensions\\acpx',
        'C:/old-clawx/node_modules/openclaw/extensions/acpx',
        '\\\\legacy-host\\share\\node_modules\\openclaw\\dist\\extensions\\acpx',
        '/opt/old-clawx/node_modules/.pnpm/openclaw@2026.4.11_hash/node_modules/openclaw/dist/extensions/acpx',
        join(testHome, 'missing-plugin'),
      ];
      const paths = [...stalePaths, ...retainedPaths];
      await writeOpenClawJson({
        plugins: shape === 'plugins' ? paths
          : { load: shape === 'plugins.load' ? paths : { paths } },
      });

      const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
      await sanitizeOpenClawConfig();

      const result = await readOpenClawJson();
      const plugins = result.plugins as Record<string, unknown> | string[];
      const remainingPaths = Array.isArray(plugins) ? plugins
        : Array.isArray(plugins.load) ? plugins.load
          : (plugins.load as Record<string, unknown>).paths;
      expect(remainingPaths).toEqual(retainedPaths);
    },
  );

  it('removes missing external plugin ids from plugins.allow while preserving installed and configured plugins', async () => {
    const installedPluginDir = join(testHome, '.openclaw', 'extensions', 'custom-installed');
    await mkdir(installedPluginDir, { recursive: true });
    await writeFile(
      join(installedPluginDir, 'openclaw.plugin.json'),
      JSON.stringify({ id: 'custom-installed' }, null, 2),
      'utf8',
    );
    await writeOpenClawJson({
      plugins: {
        allow: ['custom-installed', 'configured-plugin', 'missing-plugin'],
        entries: {
          'configured-plugin': { enabled: true },
        },
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    const allow = plugins.allow as string[];

    expect(allow).toEqual(['custom-installed', 'configured-plugin']);
    expect((plugins.entries as Record<string, unknown>)['configured-plugin']).toEqual({ enabled: true });
  });

  it('preserves allowlisted plugins loaded from local plugin paths', async () => {
    const loadedPluginDir = join(testHome, 'local-plugins', 'custom-loaded');
    await mkdir(loadedPluginDir, { recursive: true });
    await writeFile(
      join(loadedPluginDir, 'openclaw.plugin.json'),
      JSON.stringify({ id: 'custom-loaded' }, null, 2),
      'utf8',
    );
    await writeOpenClawJson({
      plugins: {
        allow: ['custom-loaded', 'missing-plugin'],
        load: {
          paths: [loadedPluginDir],
        },
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    const allow = plugins.allow as string[];
    const load = plugins.load as Record<string, unknown>;

    expect(allow).toEqual(['custom-loaded']);
    expect(load.paths).toEqual([loadedPluginDir]);
  });

  it('limits enabled-by-default provider plugins in plugins.allow to active providers', async () => {
    const openclawDir = join(testHome, '.openclaw-package-allowlist');
    const extensionsRoot = join(openclawDir, 'dist', 'extensions');
    for (const manifest of [
      { dir: 'browser', id: 'browser', enabledByDefault: true },
      { dir: 'groq', id: 'groq', enabledByDefault: true },
      { dir: 'alibaba', id: 'alibaba', enabledByDefault: true },
      { dir: 'memory-core', id: 'memory-core' },
      { dir: 'openrouter', id: 'openrouter', enabledByDefault: true, providers: ['openrouter'] },
      { dir: 'anthropic', id: 'anthropic', enabledByDefault: true, providers: ['anthropic'] },
    ]) {
      const pluginDir = join(extensionsRoot, manifest.dir);
      await mkdir(pluginDir, { recursive: true });
      await writeFile(join(pluginDir, 'openclaw.plugin.json'), JSON.stringify(manifest, null, 2), 'utf8');
    }
    await writeOpenClawJson({
      plugins: {
        allow: ['custom-plugin', 'browser', 'openrouter', 'anthropic'],
        entries: {
          'custom-plugin': { enabled: true },
          'memory-core': { config: { dreaming: { enabled: true } } },
        },
      },
      models: {
        providers: {
          alibaba: {},
          openrouter: {},
        },
      },
    });

    vi.doMock('@electron/utils/paths', async () => {
      const actual = await vi.importActual<typeof import('@electron/utils/paths')>('@electron/utils/paths');
      return {
        ...actual,
        getOpenClawResolvedDir: () => openclawDir,
        getOpenClawDir: () => openclawDir,
      };
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    const allow = plugins.allow as string[];

    expect(allow).toContain('custom-plugin');
    expect(allow).toContain('browser');
    expect(allow).toContain('memory-core');
    expect(allow).toContain('alibaba');
    expect(allow).not.toContain('groq');
    expect(allow).toContain('openrouter');
    expect(allow).not.toContain('anthropic');
  });

  it('preserves active bundled provider plugins discovered from per-agent auth profile stores', async () => {
    await writeOpenClawJson({
      agents: {
        list: [
          {
            id: 'work',
            name: 'Work',
            workspace: '~/.openclaw/workspace-work',
            agentDir: '~/.openclaw/agents/work/agent',
          },
        ],
      },
      plugins: {
        allow: ['custom-plugin'],
        entries: {
          'custom-plugin': { enabled: true },
        },
      },
    });

    await writeAgentAuthProfiles('work', {
      version: 1,
      profiles: {
        'openai-codex:default': {
          type: 'oauth',
          provider: 'openai-codex',
          access: 'acc',
          refresh: 'ref',
          expires: 1,
        },
      },
    });

    const openclawDir = join(testHome, '.openclaw-package-sanitize-providers');
    await mkdir(join(openclawDir, 'dist', 'extensions', 'openai'), { recursive: true });
    await writeFile(
      join(openclawDir, 'dist', 'extensions', 'openai', 'openclaw.plugin.json'),
      JSON.stringify({
        id: 'openai',
        enabledByDefault: true,
        providers: ['openai', 'openai-codex'],
      }, null, 2),
      'utf8',
    );

    vi.doMock('@electron/utils/paths', async () => {
      const actual = await vi.importActual<typeof import('@electron/utils/paths')>('@electron/utils/paths');
      return {
        ...actual,
        getOpenClawResolvedDir: () => openclawDir,
      };
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    const allow = plugins.allow as string[];

    expect(allow).toContain('custom-plugin');
    expect(allow).toContain('openai');
  });

  it.each([true, false, undefined])('does not reconcile CUA policy for opt-in %s while preserving unrelated plugin config', async (enabled) => {
    getSettingMock.mockImplementation(async (key) => key === 'computerUseEnabled' ? enabled : undefined);
    await writeOpenClawJson({
      plugins: {
        enabled: false,
        allow: ['custom-plugin', 'clawx-cua-computer', 'custom-plugin'],
        load: { paths: ['relative/plugin'] },
        entries: {
          'custom-plugin': { enabled: true, config: { keep: 'yes' } },
          'clawx-cua-computer': { enabled: false, config: { preserved: true } },
        },
      },
    });

    const extensionDir = join(testHome, '.openclaw', 'extensions', 'custom-plugin');
    await mkdir(extensionDir, { recursive: true });
    await writeFile(
      join(extensionDir, 'openclaw.plugin.json'),
      JSON.stringify({ id: 'custom-plugin' }),
      'utf8',
    );
    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    const entries = plugins.entries as Record<string, Record<string, unknown>>;
    expect(plugins.enabled).toBe(false);
    expect((plugins.allow as string[]).filter((id) => id === 'clawx-cua-computer')).toHaveLength(1);
    expect(plugins.allow).toContain('custom-plugin');
    expect(entries['custom-plugin']).toEqual({ enabled: true, config: { keep: 'yes' } });
    expect(entries['clawx-cua-computer']).toEqual({ enabled: false, config: { preserved: true } });
    expect(plugins.load).toEqual({ paths: ['relative/plugin'] });
    expect(getSettingMock).not.toHaveBeenCalledWith('computerUseEnabled');
  });

  it('does not register a CUA plugin when sanitizing fresh config', async () => {
    getSettingMock.mockImplementation(async (key) => key === 'computerUseEnabled' ? true : undefined);
    await writeOpenClawJson({});
    const auth = await import('@electron/utils/openclaw-auth');
    await auth.sanitizeOpenClawConfig();
    expect((await readOpenClawJson()).plugins).toBeUndefined();
    expect(Object.keys(auth)).not.toContain('applyClawXCuaPluginPolicy');
  });

  it('leaves a sole-CUA restrictive policy fixture for explicit cleanup rather than widening it', async () => {
    const config = {
      plugins: {
        enabled: false,
        allow: ['clawx-cua-computer'],
        entries: {
          'clawx-cua-computer': { enabled: true, config: { preserved: true } },
        },
      },
    };
    await writeOpenClawJson(config);
    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();
    expect((await readOpenClawJson()).plugins).toEqual(config.plugins);
  });
});

describe('syncProviderConfigToOpenClaw', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.restoreAllMocks();
    await rm(testHome, { recursive: true, force: true });
    await rm(testUserData, { recursive: true, force: true });
  });

  it('mutates the running Gateway snapshot without replacing it from the fallback file', async () => {
    await writeOpenClawJson({ fallbackOnly: true });
    const rpc = vi.fn(async (method: string) => {
      if (method === 'config.get') {
        return {
          raw: JSON.stringify({
            gatewayOnly: true,
            commands: { restart: false },
            models: { providers: {} },
          }),
          hash: 'gateway-hash',
        };
      }
      if (method === 'config.set') return { ok: true };
      throw new Error(`Unexpected RPC method: ${method}`);
    });
    const { registerOpenClawConfigCoordinator } = await import('@electron/gateway/config-delivery');
    registerOpenClawConfigCoordinator({
      getStatus: () => ({ state: 'running' }),
      rpc,
    } as never);

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await syncProviderConfigToOpenClaw('custom-example', 'model-a', {
      baseUrl: 'https://example.com/v1',
      api: 'openai-completions',
    });

    expect(rpc.mock.calls.map(([method]) => method)).toEqual(['config.get', 'config.set']);
    const delivered = JSON.parse((rpc.mock.calls[1]?.[1] as { raw: string }).raw) as Record<string, unknown>;
    expect(delivered.gatewayOnly).toBe(true);
    expect(delivered).not.toHaveProperty('fallbackOnly');
    expect(delivered.commands).toEqual({ restart: false });
    expect(((delivered.models as { providers: Record<string, unknown> }).providers)['custom-example']).toBeDefined();
    expect(await readOpenClawJson()).toEqual({ fallbackOnly: true });
  });

  it('lets GPT models inherit the subscription transport after switching protocols', async () => {
    const provider = 'custom-example';
    const id = 'gpt-5.5';
    const baseUrl = 'https://example.com/v1';
    const modelsPath = join(testHome, '.openclaw', 'agents', 'main', 'agent', 'models.json');
    await writeOpenClawJson({ agents: { list: [{ id: 'main' }] } });
    const { syncProviderConfigToOpenClaw, updateAgentModelProvider } = await import('@electron/utils/openclaw-auth');
    for (const api of ['openai-completions', 'openai-chatgpt-responses']) {
      await syncProviderConfigToOpenClaw(provider, id, { baseUrl, api });
      await updateAgentModelProvider(provider, { baseUrl, api, models: [{ id, name: id }] });
      const config = await readOpenClawJson();
      const agent = JSON.parse(await readFile(modelsPath, 'utf8'));
      for (const catalog of [config.models, agent]) {
        const entry = catalog.providers[provider];
        expect(entry.api).toBe(api);
        expect(entry.models[0].api ?? entry.api).toBe(
          api === 'openai-completions' ? 'openai-responses' : 'openai-chatgpt-responses',
        );
      }
    }
  });

  it.each([
    ['openai-responses', 'openai-chatgpt-responses'],
    ['openai-chatgpt-responses', 'openai-responses'],
  ])('replaces the old inherited Astra route when switching from %s to %s', async (previous, api) => {
    const id = 'gpt-6.3-astra';
    const baseUrl = 'https://example.com/v1';
    await writeOpenClawJson({ models: { providers: { openai: {
      baseUrl, api: previous, models: [{ id, api: previous }, { id: 'other', api: previous }],
    } } } });
    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await syncProviderConfigToOpenClaw('openai', id, { baseUrl, api });
    const config = await readOpenClawJson();
    const entry = (config.models as { providers: { openai: { api: string; models: { api?: string }[] } } }).providers.openai;
    expect(entry.models[0].api ?? entry.api).toBe(api);
    expect(entry.models[1].api).toBe(previous);
  });

  it('preserves existing custom-provider model metadata during provider sync', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          'custom-example': {
            baseUrl: 'https://example.com/v1',
            api: 'openai-completions',
            models: [
              {
                id: 'model-a',
                name: 'Model A',
                input: ['text', 'image'],
                reasoning: true,
                contextWindow: 200000,
                customField: 'keep-me',
              },
            ],
          },
        },
      },
    });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await syncProviderConfigToOpenClaw('custom-example', 'model-a', {
      baseUrl: 'https://example.com/v1',
      api: 'openai-completions',
    });

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const entry = providers['custom-example'] as Record<string, unknown>;
    const models = entry.models as Array<Record<string, unknown>>;

    expect(models).toEqual([
      expect.objectContaining({
        id: 'model-a',
        name: 'Model A',
        input: ['text', 'image'],
        reasoning: true,
        contextWindow: 200000,
        customField: 'keep-me',
      }),
    ]);
  });

  it.each([
    ['gpt-6.2-astra', 'low'],
    ['gpt-6.3-astra', 'low'],
    ['gpt-6.3-astra', 'none'],
  ])('migrates %s to Responses and clears legacy effort %s', async (id, effort) => {
    const ref = 'custom-example/' + id;
    await writeOpenClawJson({
      models: { providers: { 'custom-example': { api: 'openai-completions', models: [
        { id, reasoning: false, contextWindow: 200000 }, { id: 'other', reasoning: false },
      ] } } },
      agents: { defaults: { models: { [ref]: { params: { extra_body: { reasoning_effort: effort, keep: true } } } } } },
    });
    const { sanitizeOpenClawConfig, syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();
    const expected = {
      id, api: 'openai-responses', reasoning: true, contextWindow: 200000,
      thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
    };
    const provider = (config: Awaited<ReturnType<typeof readOpenClawJson>>) =>
      (config.models as { providers: Record<string, { api: string; models: Record<string, unknown>[] }> }).providers['custom-example'];
    const migrated = await readOpenClawJson();
    expect(provider(migrated).models).toEqual([expected, { id: 'other', reasoning: false }]);
    expect(migrated.agents).toMatchObject({ defaults: { models: { [ref]: { params: { extra_body: { keep: true } } } } } });
    expect(migrated.agents).not.toHaveProperty(['defaults', 'models', ref, 'params', 'extra_body', 'reasoning_effort']);
    await syncProviderConfigToOpenClaw('custom-example', id, { api: 'openai-completions', baseUrl: 'https://example.com/v1' });
    const updated = await readOpenClawJson();
    expect(provider(updated).api).toBe('openai-completions');
    expect(provider(updated).models.find((m) => m.id === id)).toMatchObject(expected);
    expect(updated.agents).not.toHaveProperty(['defaults', 'models', ref, 'params', 'extra_body', 'reasoning_effort']);
  });

  it('repairs legacy enterprise DeepSeek rows and isolates the next login using the same provider key', async () => {
    const { createRequire } = await import('node:module');
    const { mutateOpenClawConfig } = await import('@electron/gateway/config-delivery');
    const { sanitizeOpenClawConfig, removeProviderFromOpenClaw } = await import('@electron/utils/openclaw-auth');
    const key = 'custom-enterpri';
    const id = 'deepseek-v4.1-flash-1017';
    const ref = `${key}/${id}`;
    const root = join(testHome, '.openclaw');
    const dir = join(root, 'agents/main/agent');
    const registry = join(dir, 'models.json');
    const row = { name: id, id, reasoning: false, maxTokens: 12000, compat: { supportsUsageInStreaming: false } };
    const provider = { api: 'openai-completions', baseUrl: 'https://account-a.invalid/v1', models: [row] };
    const catalog = { [ref]: { alias: 'my-flash' }, 'other/untouched': { alias: 'keep' } };
    await writeOpenClawJson({ models: { providers: { [key]: provider } }, agents: { defaults: { models: catalog } } });
    await mkdir(dir, { recursive: true });
    await writeFile(registry, JSON.stringify({ providers: { [key]: provider } }));
    vi.stubEnv('OPENCLAW_STATE_DIR', root);
    vi.stubEnv('OPENCLAW_CONFIG_PATH', join(root, 'openclaw.json'));
    try {
      await sanitizeOpenClawConfig();
      const migrated = await readOpenClawJson();
      const expected = { ...row, reasoning: true, compat: { ...row.compat, thinkingFormat: 'deepseek' } };
      expect(migrated).toMatchObject({ models: { providers: { [key]: { models: [expected] } } }, agents: { defaults: { models: catalog } } });
      expect(migrated).not.toHaveProperty(['agents', 'defaults', 'models', ref, 'params']);
      await sanitizeOpenClawConfig();
      expect(await readOpenClawJson()).toEqual(migrated);

      // Regenerate a stale agent-local catalog through the pinned OpenClaw runtime.
      const requireRuntime = createRequire(import.meta.url);
      const { ensureOpenClawModelsJson } = requireRuntime(join(process.cwd(), 'node_modules/openclaw/dist/agents/models-config.runtime.js'));
      await ensureOpenClawModelsJson(migrated, dir, { providerDiscoveryProviderIds: [key], env: { OPENCLAW_STATE_DIR: root } });
      expect(JSON.parse(await readFile(registry, 'utf8')).providers[key].models).toMatchObject([expected]);

      await removeProviderFromOpenClaw(key);
      await sanitizeOpenClawConfig();
      const loggedOut = await readOpenClawJson();
      expect(loggedOut).not.toHaveProperty(['models', 'providers', key]);
      expect(loggedOut).not.toHaveProperty(['agents', 'defaults', 'models', ref]);
      expect(loggedOut).toHaveProperty(['agents', 'defaults', 'models', 'other/untouched', 'alias'], 'keep');
      expect(JSON.parse(await readFile(registry, 'utf8')).providers).not.toHaveProperty(key);

      const nextRow = { name: 'B', id: 'account-b-only', reasoning: false };
      const nextProvider = { ...provider, baseUrl: 'https://account-b.invalid/v1', models: [nextRow] };
      await mutateOpenClawConfig(config => { config.models = { providers: { [key]: nextProvider } }; });
      await sanitizeOpenClawConfig();
      expect((await readOpenClawJson()).models).toMatchObject({ providers: { [key]: nextProvider } });
      expect(nextRow).not.toHaveProperty('thinkingLevelMap');
      expect(JSON.stringify(await readOpenClawJson())).not.toContain(id);

      // The enterprise extension also writes this same object to its agent files after delivery.
      const restored = structuredClone(provider);
      await mutateOpenClawConfig(config => { config.models = { providers: { [key]: restored } }; });
      expect(restored.models).toMatchObject([expected]);
      expect(await readOpenClawJson()).not.toHaveProperty(['agents', 'defaults', 'models', ref]);
    } finally {
      vi.unstubAllEnvs();
    }
  }, 60_000);

  it('defaults only non-GPT Astra completions runtime params to reasoning_effort low', async () => {
    await writeOpenClawJson({ models: { providers: {} } });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await syncProviderConfigToOpenClaw('custom-example', 'gpt-6-astra', {
      baseUrl: 'https://example.com/v1',
      api: 'openai-completions',
    });
    await syncProviderConfigToOpenClaw('custom-example', 'relay-astra', {
      baseUrl: 'https://example.com/v1',
      api: 'openai-completions',
    });

    const result = await readOpenClawJson();
    const agents = result.agents as Record<string, Record<string, unknown>>;
    const configuredModels = agents.defaults.models as Record<string, Record<string, unknown>>;

    expect(configuredModels['custom-example/gpt-6-astra']).toBeUndefined();
    expect(configuredModels['custom-example/relay-astra'].params).toEqual({
      extra_body: { reasoning_effort: 'low' },
    });
  });

  it('migrates legacy non-GPT Astra reasoning_effort none to low', async () => {
    await writeOpenClawJson({
      models: { providers: {} },
      agents: {
        defaults: {
          models: {
            'custom-example/relay-astra': {
              alias: 'astra',
              params: {
                keepAtParams: true,
                extra_body: { reasoning_effort: 'none', keep: true },
              },
            },
          },
        },
      },
    });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await syncProviderConfigToOpenClaw('custom-example', 'relay-astra', {
      baseUrl: 'https://example.com/v1',
      api: 'openai-completions',
    });

    const result = await readOpenClawJson();
    const agents = result.agents as Record<string, Record<string, unknown>>;
    const configuredModels = agents.defaults.models as Record<string, Record<string, unknown>>;

    expect(configuredModels['custom-example/relay-astra']).toEqual({
      alias: 'astra',
      params: {
        keepAtParams: true,
        extra_body: { reasoning_effort: 'low', keep: true },
      },
    });
  });

  it('preserves explicit Astra runtime params and skips non-completions protocols', async () => {
    await writeOpenClawJson({
      models: { providers: {} },
      agents: {
        defaults: {
          models: {
            'custom-example/gpt-6-astra': {
              alias: 'astra',
              params: { extra_body: { reasoning_effort: 'high', keep: true } },
            },
          },
        },
      },
    });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await syncProviderConfigToOpenClaw('custom-example', 'gpt-6-astra', {
      baseUrl: 'https://example.com/v1',
      api: 'openai-completions',
    });
    await syncProviderConfigToOpenClaw('custom-responses', 'gpt-6-astra', {
      baseUrl: 'https://example.com/v1',
      api: 'openai-responses',
    });

    const result = await readOpenClawJson();
    const agents = result.agents as Record<string, Record<string, unknown>>;
    const configuredModels = agents.defaults.models as Record<string, Record<string, unknown>>;

    expect(configuredModels['custom-example/gpt-6-astra']).toEqual({
      alias: 'astra',
      params: { extra_body: { reasoning_effort: 'high', keep: true } },
    });
    expect(configuredModels['custom-responses/gpt-6-astra']).toBeUndefined();
  });

  it('infers text-only input for a new unknown custom-provider model', async () => {
    await writeOpenClawJson({ models: { providers: {} } });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await syncProviderConfigToOpenClaw('custom-example', 'private-model-x', {
      baseUrl: 'https://example.com/v1',
      api: 'openai-completions',
    });

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const entry = providers['custom-example'] as Record<string, unknown>;
    const models = entry.models as Array<Record<string, unknown>>;

    expect(models).toEqual([
      expect.objectContaining({
        id: 'private-model-x',
        input: ['text'],
      }),
    ]);
  });

  it('writes image input for the DeepSeek default model and keeps V4 Pro text-only', async () => {
    await writeOpenClawJson({ models: { providers: {} } });

    const { getProviderDefaultModel } = await import('@electron/shared/providers/registry');
    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    const deepseekOverride = {
      baseUrl: 'https://api.deepseek.com/v1',
      api: 'openai-completions',
      apiKeyEnv: 'DEEPSEEK_API_KEY',
    };

    await syncProviderConfigToOpenClaw('deepseek', getProviderDefaultModel('deepseek'), deepseekOverride);
    await syncProviderConfigToOpenClaw('deepseek', 'deepseek-v4-pro', deepseekOverride);

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const entry = providers.deepseek as Record<string, unknown>;

    expect(entry.models).toEqual([
      expect.objectContaining({
        id: 'deepseek-flash',
        input: ['text', 'image'],
        contextWindow: 1_000_000,
      }),
      expect.objectContaining({
        id: 'deepseek-v4-pro',
        input: ['text'],
        contextWindow: 1_000_000,
      }),
    ]);
  });

  it('infers modalities for aggregator defaults that ship no catalog rows', async () => {
    await writeOpenClawJson({ models: { providers: {} } });

    const { getProviderDefaultModel } = await import('@electron/shared/providers/registry');
    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');

    await syncProviderConfigToOpenClaw('openrouter', getProviderDefaultModel('openrouter'), {
      baseUrl: 'https://openrouter.ai/api/v1',
      api: 'openai-completions',
      apiKeyEnv: 'OPENROUTER_API_KEY',
    });
    await syncProviderConfigToOpenClaw('siliconflow', getProviderDefaultModel('siliconflow'), {
      baseUrl: 'https://api.siliconflow.cn/v1',
      api: 'openai-completions',
      apiKeyEnv: 'SILICONFLOW_API_KEY',
    });

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;

    // The `~` prefix marks an OpenRouter floating alias; V4.1-Flash reads images.
    expect((providers.openrouter as Record<string, unknown>).models).toEqual([
      expect.objectContaining({
        id: '~deepseek/deepseek-flash-latest',
        input: ['text', 'image'],
        contextWindow: 1_000_000,
      }),
    ]);
    expect((providers.siliconflow as Record<string, unknown>).models).toEqual([
      expect.objectContaining({
        id: 'zai-org/GLM-5.3',
        input: ['text'],
        contextWindow: 1_000_000,
      }),
    ]);
  });

  it('copies registered model metadata into newly synchronized built-in rows', async () => {
    await writeOpenClawJson({ models: { providers: {} } });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await syncProviderConfigToOpenClaw('moonshot', 'kimi-k3', {
      baseUrl: 'https://api.moonshot.cn/v1',
      api: 'openai-completions',
      apiKeyEnv: 'MOONSHOT_API_KEY',
    });

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const entry = providers.moonshot as Record<string, unknown>;

    expect(entry.models).toEqual([
      expect.objectContaining({
        id: 'kimi-k3',
        name: 'Kimi K3',
        reasoning: true,
        input: ['text', 'image'],
        contextWindow: 1_000_000,
        maxTokens: 131_072,
      }),
    ]);
  });

  it('preserves explicit context metadata when synchronizing a known built-in model', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          deepseek: {
            baseUrl: 'https://api.deepseek.com/v1',
            api: 'openai-completions',
            models: [{ id: 'deepseek-flash', name: 'Custom DeepSeek', contextWindow: 64000 }],
          },
        },
      },
    });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await syncProviderConfigToOpenClaw('deepseek', 'deepseek-flash', {
      baseUrl: 'https://api.deepseek.com/v1',
      api: 'openai-completions',
      apiKeyEnv: 'DEEPSEEK_API_KEY',
    });

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const entry = providers.deepseek as Record<string, unknown>;

    expect(entry.models).toEqual([
      expect.objectContaining({
        id: 'deepseek-flash',
        name: 'Custom DeepSeek',
        contextWindow: 64000,
      }),
    ]);
  });

  it.each([
    [undefined, ['text', 'image']],
    [['text'], ['text']],
  ])('fills only missing input on existing custom model rows (%j)', async (input, expected) => {
    await writeOpenClawJson({ models: { providers: { 'custom-example': {
      baseUrl: 'https://example.com/v1', api: 'openai-completions',
      models: [{ id: 'gpt-5.5', name: 'Existing model', input }],
    } } } });
    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await syncProviderConfigToOpenClaw('custom-example', 'gpt-5.5', {
      baseUrl: 'https://example.com/v1', api: 'openai-completions',
    });
    const result = await readOpenClawJson();
    const providers = (result.models as { providers: Record<string, { models: unknown[] }> }).providers;
    expect(providers['custom-example'].models[0]).toMatchObject({
      name: 'Existing model', input: expected,
    });
  });

  it('does not infer contextWindow for new custom-provider model rows', async () => {
    await writeOpenClawJson({ models: { providers: {} } });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await syncProviderConfigToOpenClaw('custom-example', 'gpt-5.5', {
      baseUrl: 'https://example.com/v1',
      api: 'openai-completions',
    });

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const entry = providers['custom-example'] as Record<string, unknown>;
    const models = entry.models as Array<Record<string, unknown>>;

    expect(entry.timeoutSeconds).toBeUndefined();
    expect(models).toEqual([
      expect.objectContaining({
        id: 'gpt-5.5',
        input: ['text', 'image'],
      }),
    ]);
    expect(models[0]?.contextWindow).toBeUndefined();
  });

  it('preserves an explicit custom-provider request timeout on re-sync', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          'custom-example': {
            baseUrl: 'https://example.com/v1',
            api: 'openai-completions',
            timeoutSeconds: 90,
            models: [{ id: 'gpt-5.5', name: 'gpt-5.5' }],
          },
        },
      },
    });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await syncProviderConfigToOpenClaw('custom-example', 'gpt-5.5', {
      baseUrl: 'https://example.com/v1',
      api: 'openai-completions',
    });

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const entry = providers['custom-example'] as Record<string, unknown>;

    expect(entry.timeoutSeconds).toBe(90);
  });

  it('does not overwrite an existing contextWindow on re-sync', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          'custom-example': {
            baseUrl: 'https://example.com/v1',
            api: 'openai-completions',
            models: [
              { id: 'gpt-5.5', name: 'gpt-5.5', input: ['text'], contextWindow: 64000 },
            ],
          },
        },
      },
    });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await syncProviderConfigToOpenClaw('custom-example', 'gpt-5.5', {
      baseUrl: 'https://example.com/v1',
      api: 'openai-completions',
    });

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const entry = providers['custom-example'] as Record<string, unknown>;
    const models = entry.models as Array<Record<string, unknown>>;

    expect(models).toEqual([
      expect.objectContaining({ id: 'gpt-5.5', contextWindow: 64000 }),
    ]);
  });

  it('uses legacy minimax-portal-auth plugin registration when only the legacy plugin exists', async () => {
    await writeOpenClawJson({
      models: { providers: {} },
    });

    const openclawDir = join(testHome, '.openclaw-package-old');
    await mkdir(join(openclawDir, 'extensions', 'minimax-portal-auth'), { recursive: true });
    await writeFile(
      join(openclawDir, 'extensions', 'minimax-portal-auth', 'openclaw.plugin.json'),
      JSON.stringify({
        id: 'minimax-portal-auth',
        providers: ['minimax-portal'],
      }, null, 2),
      'utf8',
    );

    vi.doMock('@electron/utils/paths', async () => {
      const actual = await vi.importActual<typeof import('@electron/utils/paths')>('@electron/utils/paths');
      return {
        ...actual,
        getOpenClawResolvedDir: () => openclawDir,
      };
    });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');

    await syncProviderConfigToOpenClaw('minimax-portal', 'MiniMax-M2.7', {
      baseUrl: 'https://api.minimax.io/anthropic',
      api: 'anthropic-messages',
      apiKeyEnv: 'minimax-oauth',
    });

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    const allow = plugins.allow as string[];
    const entries = plugins.entries as Record<string, Record<string, unknown>>;

    expect(allow).toContain('minimax-portal-auth');
    expect(entries['minimax-portal-auth']).toEqual({ enabled: true });
    expect(entries.minimax).toBeUndefined();
  });

  it('uses merged minimax plugin registration and removes stale legacy ids when minimax plugin is installed', async () => {
    await writeOpenClawJson({
      plugins: {
        allow: ['minimax-portal-auth', 'custom-plugin'],
        entries: {
          'minimax-portal-auth': { enabled: true },
          'custom-plugin': { enabled: true },
        },
      },
      models: { providers: {} },
    });

    const openclawDir = join(testHome, '.openclaw-package-new');
    await mkdir(join(openclawDir, 'dist', 'extensions', 'minimax'), { recursive: true });
    await writeFile(
      join(openclawDir, 'dist', 'extensions', 'minimax', 'openclaw.plugin.json'),
      JSON.stringify({
        id: 'minimax',
        providers: ['minimax', 'minimax-portal'],
        legacyPluginIds: ['minimax-portal-auth'],
      }, null, 2),
      'utf8',
    );

    vi.doMock('@electron/utils/paths', async () => {
      const actual = await vi.importActual<typeof import('@electron/utils/paths')>('@electron/utils/paths');
      return {
        ...actual,
        getOpenClawResolvedDir: () => openclawDir,
      };
    });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');

    await syncProviderConfigToOpenClaw('minimax-portal', 'MiniMax-M2.7', {
      baseUrl: 'https://api.minimax.io/anthropic',
      api: 'anthropic-messages',
      apiKeyEnv: 'minimax-oauth',
    });

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    const allow = plugins.allow as string[];
    const entries = plugins.entries as Record<string, Record<string, unknown>>;

    expect(allow).toContain('minimax');
    expect(allow).toContain('custom-plugin');
    expect(allow).not.toContain('minimax-portal-auth');
    expect(entries.minimax).toEqual({ enabled: true });
    expect(entries['minimax-portal-auth']).toBeUndefined();
  });

  it('registers MiniMax OAuth without moving the default model or changing the fallback policy', async () => {
    const model = { primary: 'openai/gpt-5', fallbacks: ['external/safe'] };
    await writeOpenClawJson({ agents: { defaults: { model } } });
    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await syncProviderConfigToOpenClaw('minimax-portal', 'MiniMax-M3', {
      api: 'anthropic-messages', baseUrl: 'https://api.minimax.io/anthropic', apiKeyEnv: 'minimax-oauth', authHeader: true,
    });
    expect(await readOpenClawJson()).toMatchObject({
      agents: { defaults: { model } },
      models: { providers: { 'minimax-portal': { apiKey: 'minimax-oauth', authHeader: true, models: [{ id: 'MiniMax-M3' }] } } },
    });
  });

  async function setupFallbackEdit() {
    const id = 'custom-12345678';
    const account = { id, label: 'Local', vendorId: 'custom', model: 'a', baseUrl: 'https://old.test', authMode: 'api_key' };
    const store = new Map<string, unknown>([
      ['schemaVersion', 3], ['providerAccounts', { [id]: account }], ['apiKeys', { [id]: 'old-key' }],
      ['providers', { [id]: { ...account, type: account.vendorId } }],
    ]);
    const stores = await import('@electron/services/providers/store-instance');
    vi.spyOn(stores, 'getClawXProviderStore').mockResolvedValue(store);
    const agents = await import('@electron/utils/agent-config');
    vi.spyOn(agents, 'listAgentsSnapshot').mockResolvedValue({
      agents: [{ id: 'main', modelRef: `${id}/a` }],
    } as never);
    await writeOpenClawJson({ agents: { defaults: { model: { primary: `${id}/a` } } } });
    await writeAgentAuthProfiles('main', { version: 1, profiles: {} });
    const { createProvidersApi } = await import('@electron/services/providers-api');
    const api = createProvidersApi({ gatewayManager: {} as never, mainWindow: {} as never });
    return { api, id, store };
  }

  it.each([
    ['updateAccount', 'providerAccounts'],
    ['updateAccount', 'apiKeys'],
    ['updateAccount', 'providerSecrets'],
    ['updateAccount', 'sqlite'],
    ['updateAccount', 'owner'],
    ['updateWithKey', 'apiKeys'],
    ['updateWithKey', 'owner'],
  ] as const)('restores a combined %s edit on %s failure and accepts the same retry', async (method, failure) => {
    const { api, id, store } = await setupFallbackEdit();
    const save = (key: string, baseUrl: string, backup: string) => {
      const updates = { baseUrl, fallbackModels: [backup] };
      return method === 'updateAccount'
        ? api.updateAccount({ accountId: id, apiKey: key, updates })
        : api.updateWithKey({ providerId: id, apiKey: key, updates });
    };
    await expect(save('old-key', 'https://old.test/v1', 'b')).resolves.toMatchObject({ success: true });
    const original = await readOpenClawJson();
    const cached = structuredClone(store);
    const path = join(testHome, '.openclaw', 'agents', 'main', 'agent', 'models.json');
    const models = await readFile(path, 'utf8');

    if (failure === 'sqlite') {
      const sqlite = await import('@electron/utils/openclaw-auth-sqlite');
      const agents = await import('@electron/utils/agent-config');
      vi.spyOn(agents, 'listConfiguredAgentIds').mockResolvedValueOnce(['main', 'second']);
      const write = sqlite.writeAuthProfilesToSqlite;
      vi.spyOn(sqlite, 'writeAuthProfilesToSqlite').mockImplementationOnce(write).mockImplementationOnce(() => {
        throw new Error('second credential store failed');
      });
    } else if (failure === 'owner') {
      const delivery = await import('@electron/gateway/config-delivery');
      const mutate = delivery.mutateOpenClawConfig;
      vi.spyOn(delivery, 'mutateOpenClawConfig').mockImplementationOnce(async (change, options) => {
        await writeOpenClawJson({ ...original, agents: { defaults: { model: 'other/text' } } });
        return mutate(change, options);
      });
    } else {
      // Like electron-store, return independent values so failed writes stay failed.
      const get = store.get.bind(store);
      const set = store.set.bind(store);
      vi.spyOn(store, 'get').mockImplementation(name => structuredClone(get(name)));
      vi.spyOn(store, 'set').mockImplementation((name, value) => {
        if (name === failure) throw new Error('cache write failed');
        return set(name, value);
      });
    }

    const retry = () => save('new-key', 'https://new.test/v1', 'c');
    await expect(retry()).resolves.toMatchObject({ success: false });
    if (failure === 'owner') {
      expect((await readOpenClawJson()).agents).toEqual({ defaults: { model: 'other/text' } });
      await writeOpenClawJson(original);
    } else {
      expect(await readOpenClawJson()).toEqual(original);
    }
    for (const name of ['providerAccounts', 'apiKeys', 'providerSecrets']) {
      expect(store.get(name)).toEqual(cached.get(name));
    }
    expect(await readAuthProfiles('main')).toMatchObject({ profiles: { [`${id}:default`]: { key: 'old-key' } } });
    expect(await readFile(path, 'utf8')).toBe(models);

    if (vi.isMockFunction(store.set)) store.set.mockRestore();
    await expect(retry()).resolves.toMatchObject({ success: true });
    expect(await readOpenClawJson()).toMatchObject({
      agents: { defaults: { model: { fallbacks: [`${id}/c`] } } },
      models: { providers: { [id]: { baseUrl: 'https://new.test/v1' } } },
    });
    expect(await readAuthProfiles('main')).toMatchObject({ profiles: { [`${id}:default`]: { key: 'new-key' } } });
    expect(JSON.parse(await readFile(path, 'utf8')).providers[id]).toMatchObject({
      apiKey: 'new-key', baseUrl: 'https://new.test/v1',
    });
  });

  it('keeps committed keys paired with their endpoint if publishing the agent file fails', async () => {
    const { api, id, store } = await setupFallbackEdit();
    const auth = await import('@electron/utils/openclaw-auth');
    const write = vi.spyOn(auth, 'updateAgentModelProvider').mockRejectedValueOnce(new Error('model file unavailable'));
    const updates = { baseUrl: 'https://new.test/v1', fallbackModels: ['b'] };
    await expect(api.updateAccount({ accountId: id, apiKey: 'new-key', updates }))
      .resolves.toMatchObject({ success: false, error: expect.stringContaining('model file unavailable') });
    expect(store.get('apiKeys')).toEqual({ [id]: 'new-key' });
    expect(await readOpenClawJson()).toMatchObject({
      models: { providers: { [id]: { baseUrl: updates.baseUrl } } },
    });
    expect(await readAuthProfiles('main')).toMatchObject({ profiles: { [`${id}:default`]: { key: 'new-key' } } });

    // Retrying unchanged settings without retyping the key must repair the file.
    await expect(api.updateAccount({ accountId: id, updates })).resolves.toMatchObject({ success: true });
    expect(write).toHaveBeenCalledTimes(2);
    const path = join(testHome, '.openclaw', 'agents', 'main', 'agent', 'models.json');
    expect(JSON.parse(await readFile(path, 'utf8')).providers[id]).toMatchObject({
      apiKey: 'new-key', baseUrl: updates.baseUrl,
    });
  });

  it('does not overwrite an external key rotation when a fallback edit loses ownership', async () => {
    const { id } = await setupFallbackEdit();
    const auth = await import('@electron/utils/openclaw-auth');
    await auth.saveProviderKeyToOpenClaw(id, 'old-key');
    await expect(auth.publishWithProviderKey(id, 'pending-key', async () => {
      await auth.saveProviderKeyToOpenClaw(id, 'external-key');
      throw new Error('FALLBACK_SCOPE_CHANGED');
    })).rejects.toThrow('FALLBACK_SCOPE_CHANGED');
    expect(await readAuthProfiles('main')).toMatchObject({ profiles: { [`${id}:default`]: { key: 'external-key' } } });
  });

  it('keeps the saved fallback, credentials and agent model file consistent after a combined edit', async () => {
    const { api, id, store } = await setupFallbackEdit();
    const baseUrl = 'https://new.test/v1';
    const result = await api.updateAccount({
      accountId: id, apiKey: 'new-key', updates: { baseUrl, fallbackModels: ['b'] },
    });
    expect(result, JSON.stringify(result)).toMatchObject({ success: true });
    expect(await readOpenClawJson()).toMatchObject({
      agents: { defaults: { model: { primary: `${id}/a`, fallbacks: [`${id}/b`] } } },
    });
    expect(await readAuthProfiles('main')).toMatchObject({ profiles: { [`${id}:default`]: { key: 'new-key' } } });
    const path = join(testHome, '.openclaw', 'agents', 'main', 'agent', 'models.json');
    const saved = await readFile(path, 'utf8');
    expect(JSON.parse(saved).providers[id]).toMatchObject({ baseUrl, apiKey: 'new-key' });

    // An external default change must reject the next edit before rotating the key.
    await writeOpenClawJson({ agents: { defaults: { model: { primary: 'other/text' } } } });
    await expect(api.updateAccount({
      accountId: id, apiKey: 'rejected', updates: { baseUrl: 'https://rejected.test', fallbackModels: [] },
    })).resolves.toMatchObject({ success: false, error: expect.stringContaining('FALLBACK_SCOPE_CHANGED') });
    expect(store.get('apiKeys')).toEqual({ [id]: 'new-key' });
    expect(store.get('providerAccounts')).toMatchObject({ [id]: { baseUrl, fallbackModels: ['b'] } });
    expect(await readAuthProfiles('main')).toMatchObject({ profiles: { [`${id}:default`]: { key: 'new-key' } } });
    expect(await readFile(path, 'utf8')).toBe(saved);
  });

  it('updates the native chain without changing primary, agent overrides or unknown references', async () => {
    const agent = { model: { primary: 'other/agent', fallbacks: [] } };
    const model = { primary: 'custom-12345678/alternate', fallbacks: ['other/external', 'custom-12345678/old'] };
    await writeOpenClawJson({ agents: { defaults: { model }, entries: { main: agent } } });
    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    await syncProviderConfigToOpenClaw('custom-12345678', 'account-model', {
      api: 'openai-completions', baseUrl: 'https://example.com/v1',
      fallbackEdit: { previous: ['custom-12345678/old'], next: ['custom-12345678/new', 'other/backup'] },
    });
    const updated = await readOpenClawJson();
    expect(updated.agents).toMatchObject({
      defaults: { model: { primary: model.primary, fallbacks: ['custom-12345678/new', 'other/backup', 'other/external'] } },
      entries: { main: agent },
    });
    expect(updated.models).toMatchObject({ providers: { 'custom-12345678': { models: expect.arrayContaining([expect.objectContaining({ id: 'new' })]) } } });
  });

  it.each([undefined, 'other/text', { primary: 'other/text', fallbacks: [] }])(
    'rejects a fallback edit when there is no matching native default %j',
    async model => {
      const agents = { defaults: { model }, entries: { main: { model: 'zai/agent' } } };
      await writeOpenClawJson({ agents });
      const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
      await expect(syncProviderConfigToOpenClaw('zai', 'glm', {
        api: 'openai-completions', baseUrl: 'https://example.com/v1',
        fallbackEdit: { previous: [], next: ['zai/unused'] },
      })).rejects.toThrow('FALLBACK_SCOPE_CHANGED');
      expect((await readOpenClawJson()).agents).toEqual(agents);
    },
  );

  it('accepts a string-form native primary and supports clearing the managed chain', async () => {
    await writeOpenClawJson({ agents: { defaults: { model: 'zai/glm' } } });
    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');
    const options = { api: 'openai-completions', baseUrl: 'https://example.com/v1' };
    await syncProviderConfigToOpenClaw('zai', 'glm', { ...options, fallbackEdit: { previous: [], next: ['zai/backup'] } });
    await syncProviderConfigToOpenClaw('zai', 'glm', { ...options, fallbackEdit: { previous: ['zai/backup'], next: [] } });
    expect((await readOpenClawJson()).agents).toMatchObject({ defaults: { model: { primary: 'zai/glm', fallbacks: [] } } });
  });

  it('writes moonshot web search config to plugin config instead of tools.web.search.kimi', async () => {
    await writeOpenClawJson({
      models: {
        providers: {},
      },
    });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');

    await syncProviderConfigToOpenClaw('moonshot', 'kimi-k2.6', {
      baseUrl: 'https://api.moonshot.cn/v1',
      api: 'openai-completions',
    });

    const result = await readOpenClawJson();
    const tools = (result.tools as Record<string, unknown> | undefined) || {};
    const web = (tools.web as Record<string, unknown> | undefined) || {};
    const search = (web.search as Record<string, unknown> | undefined) || {};
    const moonshot = ((((result.plugins as Record<string, unknown>).entries as Record<string, unknown>).moonshot as Record<string, unknown>).config as Record<string, unknown>).webSearch as Record<string, unknown>;

    expect(search).not.toHaveProperty('kimi');
    expect(moonshot.baseUrl).toBe('https://api.moonshot.cn/v1');
  });

  it('preserves legacy plugins array by converting it into plugins.load during moonshot sync', async () => {
    await writeOpenClawJson({
      plugins: ['/tmp/custom-plugin.js'],
      models: {
        providers: {},
      },
    });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');

    await syncProviderConfigToOpenClaw('moonshot', 'kimi-k2.6', {
      baseUrl: 'https://api.moonshot.cn/v1',
      api: 'openai-completions',
    });

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    const load = plugins.load as string[];
    const moonshot = (((plugins.entries as Record<string, unknown>).moonshot as Record<string, unknown>).config as Record<string, unknown>).webSearch as Record<string, unknown>;

    expect(load).toEqual(['/tmp/custom-plugin.js']);
    expect(moonshot.baseUrl).toBe('https://api.moonshot.cn/v1');
  });
});

describe('setOpenClawDefaultModelWithOverride model metadata', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.restoreAllMocks();
    await rm(testHome, { recursive: true, force: true });
    await rm(testUserData, { recursive: true, force: true });
  });

  it('preserves the global fallback chain when the default provider changes', async () => {
    await writeOpenClawJson({ agents: { defaults: { model: { primary: 'old/main', fallbacks: ['backup/one', 'backup/two'], custom: 'keep' } } } });
    const { setOpenClawDefaultModelWithOverride } = await import('@electron/utils/openclaw-auth');
    await setOpenClawDefaultModelWithOverride('custom-example', 'custom-example/new', { baseUrl: 'https://example.com/v1', api: 'openai-completions' });
    expect((await readOpenClawJson()).agents).toMatchObject({ defaults: { model: { primary: 'custom-example/new', fallbacks: ['backup/one', 'backup/two'], custom: 'keep' } } });
  });

  it('preserves old rows and infers image input for a newly selected vision model', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          'custom-example': {
            baseUrl: 'https://example.com/v1',
            api: 'openai-completions',
            models: [
              {
                id: 'model-a',
                name: 'Model A',
                input: ['text', 'image'],
                customField: 'keep-me',
              },
            ],
          },
        },
      },
    });

    const { setOpenClawDefaultModelWithOverride } = await import('@electron/utils/openclaw-auth');
    await setOpenClawDefaultModelWithOverride(
      'custom-example',
      'custom-example/claude-opus-4-6',
      {
        baseUrl: 'https://example.com/v1',
        api: 'openai-completions',
      },
    );

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const entry = providers['custom-example'] as Record<string, unknown>;
    const models = entry.models as Array<Record<string, unknown>>;
    const oldModel = models.find((model) => model.id === 'model-a');
    const newModel = models.find((model) => model.id === 'claude-opus-4-6');

    expect(oldModel).toEqual(expect.objectContaining({
      input: ['text', 'image'],
      customField: 'keep-me',
    }));
    expect(newModel).toEqual(expect.objectContaining({
      input: ['text', 'image'],
    }));
    expect(newModel).not.toHaveProperty('contextWindow');
    expect(newModel).not.toHaveProperty('customField');
    const defaults = (result.agents as Record<string, unknown>).defaults as Record<string, unknown>;
    expect(defaults).not.toHaveProperty('compaction');
  });

  it('preserves an explicitly configured context window over built-in metadata', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          deepseek: {
            baseUrl: 'https://api.deepseek.com/v1',
            api: 'openai-completions',
            models: [{
              id: 'deepseek-flash',
              name: 'Custom DeepSeek',
              contextTokens: 64_000,
            }],
          },
        },
      },
    });

    const { setOpenClawDefaultModel } = await import('@electron/utils/openclaw-auth');
    await setOpenClawDefaultModel('deepseek', 'deepseek-flash');

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const entry = providers.deepseek as Record<string, unknown>;
    const models = entry.models as Array<Record<string, unknown>>;
    const selected = models.find((model) => model.id === 'deepseek-flash');
    const defaults = (result.agents as Record<string, unknown>).defaults as Record<string, unknown>;

    expect(selected).toEqual(expect.objectContaining({
      name: 'Custom DeepSeek',
      contextTokens: 64_000,
    }));
    expect(selected).not.toHaveProperty('contextWindow');
    expect(defaults).not.toHaveProperty('compaction');
  });

  it('writes known built-in context metadata for the selected model', async () => {
    await writeOpenClawJson({ models: { providers: {} } });

    const { setOpenClawDefaultModelWithOverride } = await import('@electron/utils/openclaw-auth');
    await setOpenClawDefaultModelWithOverride(
      'deepseek',
      'deepseek/deepseek-flash',
      {
        baseUrl: 'https://api.deepseek.com/v1',
        api: 'openai-completions',
        apiKeyEnv: 'DEEPSEEK_API_KEY',
      },
    );

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const entry = providers.deepseek as Record<string, unknown>;
    const models = entry.models as Array<Record<string, unknown>>;
    const defaults = (result.agents as Record<string, unknown>).defaults as Record<string, unknown>;

    expect(models).toEqual([
      expect.objectContaining({
        id: 'deepseek-flash',
        input: ['text', 'image'],
        contextWindow: 1_000_000,
      }),
    ]);
    expect(defaults).not.toHaveProperty('compaction');
  });

  it('preserves model input metadata after switching to another provider and back', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          'custom-a': {
            baseUrl: 'https://a.example.com/v1',
            api: 'openai-completions',
            models: [
              {
                id: 'model-a',
                name: 'Model A',
                input: ['text', 'image'],
              },
            ],
          },
          'custom-b': {
            baseUrl: 'https://b.example.com/v1',
            api: 'openai-completions',
            models: [
              {
                id: 'model-b',
                name: 'Model B',
                input: ['text'],
              },
            ],
          },
        },
      },
    });

    const { setOpenClawDefaultModelWithOverride } = await import('@electron/utils/openclaw-auth');
    await setOpenClawDefaultModelWithOverride('custom-b', 'custom-b/model-b', {
      baseUrl: 'https://b.example.com/v1',
      api: 'openai-completions',
    });
    await setOpenClawDefaultModelWithOverride('custom-a', 'custom-a/model-a', {
      baseUrl: 'https://a.example.com/v1',
      api: 'openai-completions',
    });

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const providerA = providers['custom-a'] as Record<string, unknown>;
    const models = providerA.models as Array<Record<string, unknown>>;

    expect(models.find((model) => model.id === 'model-a')).toEqual(expect.objectContaining({
      input: ['text', 'image'],
    }));
  });
});

describe('auth-backed provider discovery', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.restoreAllMocks();
    await rm(testHome, { recursive: true, force: true });
    await rm(testUserData, { recursive: true, force: true });
  });

  it('detects active providers from openclaw auth profiles and per-agent auth stores', async () => {
    await writeOpenClawJson({
      agents: {
        list: [
          { id: 'main', name: 'Main', default: true, workspace: '~/.openclaw/workspace', agentDir: '~/.openclaw/agents/main/agent' },
          { id: 'work', name: 'Work', workspace: '~/.openclaw/workspace-work', agentDir: '~/.openclaw/agents/work/agent' },
        ],
      },
      auth: {
        profiles: {
          'openai-codex:default': { type: 'oauth', provider: 'openai-codex', access: 'acc', refresh: 'ref', expires: 1 },
          'anthropic:default': { type: 'api_key', provider: 'anthropic', key: 'sk-ant' },
        },
      },
    });

    await writeAgentAuthProfiles('work', {
      version: 1,
      profiles: {
        'google-gemini-cli:default': {
          type: 'oauth',
          provider: 'google-gemini-cli',
          access: 'goog-access',
          refresh: 'goog-refresh',
          expires: 2,
        },
      },
    });

    const { getActiveOpenClawProviders } = await import('@electron/utils/openclaw-auth');

    // Raw runtime keys (openai-codex / google-gemini-cli) are kept alongside
    // their normalized UI aliases: newer OpenClaw versions no longer write
    // explicit models.providers / plugins entries for OAuth CLI providers, so
    // the auth profile is the only signal that the runtime provider is active.
    await expect(getActiveOpenClawProviders()).resolves.toEqual(
      new Set(['openai', 'openai-codex', 'anthropic', 'google', 'google-gemini-cli']),
    );
  });

  it('seeds provider config entries from auth profiles when models.providers is empty', async () => {
    await writeOpenClawJson({
      agents: {
        list: [
          { id: 'main', name: 'Main', default: true, workspace: '~/.openclaw/workspace', agentDir: '~/.openclaw/agents/main/agent' },
          { id: 'work', name: 'Work', workspace: '~/.openclaw/workspace-work', agentDir: '~/.openclaw/agents/work/agent' },
        ],
        defaults: {
          model: {
            primary: 'openai/gpt-5.5',
          },
        },
      },
      auth: {
        profiles: {
          'openai-codex:default': { type: 'oauth', provider: 'openai-codex', access: 'acc', refresh: 'ref', expires: 1 },
        },
      },
    });

    await writeAgentAuthProfiles('work', {
      version: 1,
      profiles: {
        'anthropic:default': {
          type: 'api_key',
          provider: 'anthropic',
          key: 'sk-ant',
        },
      },
    });

    const { getOpenClawProvidersConfig } = await import('@electron/utils/openclaw-auth');
    const result = await getOpenClawProvidersConfig();

    expect(result.defaultModel).toBe('openai/gpt-5.5');
    expect(result.providers).toMatchObject({
      openai: {},
      anthropic: {},
    });
  });

  it('reads provider config from the resolved OpenClaw config path', async () => {
    const configuredPath = join(testHome, 'custom-state', 'configured-openclaw.json');
    await mkdir(join(testHome, 'custom-state'), { recursive: true });
    await writeFile(configuredPath, JSON.stringify({
      agents: { defaults: { model: { primary: 'custom-resolved/model-a' } } },
      models: { providers: { 'custom-resolved': { api: 'openai-completions' } } },
    }), 'utf8');
    const previousConfigPath = process.env.OPENCLAW_CONFIG_PATH;
    process.env.OPENCLAW_CONFIG_PATH = configuredPath;

    try {
      const { getOpenClawProvidersConfig } = await import('@electron/utils/openclaw-auth');
      const result = await getOpenClawProvidersConfig();

      expect(result.defaultModel).toBe('custom-resolved/model-a');
      expect(result.providers).toHaveProperty('custom-resolved');
    } finally {
      if (previousConfigPath === undefined) {
        delete process.env.OPENCLAW_CONFIG_PATH;
      } else {
        process.env.OPENCLAW_CONFIG_PATH = previousConfigPath;
      }
    }
  });

  it('removes all matching auth profiles for a deleted provider so it does not reappear', async () => {
    await writeOpenClawJson({
      agents: {
        list: [
          { id: 'main', name: 'Main', default: true, workspace: '~/.openclaw/workspace', agentDir: '~/.openclaw/agents/main/agent' },
          { id: 'work', name: 'Work', workspace: '~/.openclaw/workspace-work', agentDir: '~/.openclaw/agents/work/agent' },
        ],
      },
      models: {
        providers: {
          'custom-abc12345': {
            baseUrl: 'https://api.moonshot.cn/v1',
            api: 'openai-completions',
          },
        },
      },
      auth: {
        profiles: {
          'custom-abc12345:oauth': {
            type: 'oauth',
            provider: 'custom-abc12345',
            access: 'acc',
            refresh: 'ref',
            expires: 1,
          },
          'custom-abc12345:secondary': {
            type: 'api_key',
            provider: 'custom-abc12345',
            key: 'sk-inline',
          },
        },
      },
    });

    await writeAgentAuthProfiles('main', {
      version: 1,
      profiles: {
        'custom-abc12345:default': {
          type: 'api_key',
          provider: 'custom-abc12345',
          key: 'sk-main',
        },
        'custom-abc12345:backup': {
          type: 'api_key',
          provider: 'custom-abc12345',
          key: 'sk-backup',
        },
      },
      order: {
        'custom-abc12345': [
          'custom-abc12345:default',
          'custom-abc12345:backup',
        ],
      },
      lastGood: {
        'custom-abc12345': 'custom-abc12345:backup',
      },
      usageStats: {
        'custom-abc12345:default': { lastUsed: 123 },
        'custom-abc12345:orphaned': { lastUsed: 456 },
      },
    });

    const {
      getActiveOpenClawProviders,
      getOpenClawProvidersConfig,
      removeProviderFromOpenClaw,
    } = await import('@electron/utils/openclaw-auth');

    await expect(getActiveOpenClawProviders()).resolves.toEqual(new Set(['custom-abc12345']));

    await removeProviderFromOpenClaw('custom-abc12345');

    const mainProfiles = await readAuthProfiles('main');
    const config = await readOpenClawJson();
    const result = await getOpenClawProvidersConfig();

    expect(mainProfiles.profiles).toEqual({});
    expect(mainProfiles.order).toEqual({});
    expect(mainProfiles.lastGood).toEqual({});
    expect(mainProfiles.usageStats).toEqual({});
    expect((config.auth as { profiles?: Record<string, unknown> }).profiles).toEqual({});
    expect((config.models as { providers?: Record<string, unknown> }).providers).toEqual({});
    expect(result.providers).toEqual({});
    await expect(getActiveOpenClawProviders()).resolves.toEqual(new Set());
  });

  it('removes deleted provider refs from agent defaults and overrides', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          'custom-abc12345': {
            baseUrl: 'https://api.example.com/v1',
            api: 'openai-completions',
          },
          'minimax-portal': {
            baseUrl: 'https://api.minimax.io/anthropic',
            api: 'anthropic-messages',
          },
        },
      },
      agents: {
        defaults: {
          model: {
            primary: 'custom-abc12345/gpt-5.5',
            fallbacks: ['minimax-portal/MiniMax-M3'],
          },
          models: {
            'custom-abc12345/gpt-5.5': { params: { temperature: 0.5 } },
            'minimax-portal/MiniMax-M3': { alias: 'minimax' },
          },
        },
        list: [
          {
            id: 'main',
            name: 'Main',
            default: true,
            model: { primary: 'custom-abc12345/gpt-5.5' },
            models: {
              'custom-abc12345/gpt-5.5': { alias: 'custom' },
              'minimax-portal/MiniMax-M3': { alias: 'minimax' },
            },
          },
        ],
      },
    });

    const { removeProviderFromOpenClaw } = await import('@electron/utils/openclaw-auth');
    await removeProviderFromOpenClaw('custom-abc12345');

    const config = await readOpenClawJson();
    const agents = config.agents as {
      defaults?: {
        model?: { primary?: string; fallbacks?: string[] };
        models?: Record<string, unknown>;
      };
      list?: Array<{
        id: string;
        model?: { primary?: string };
        models?: Record<string, unknown>;
      }>;
    };

    expect(agents.defaults?.model?.primary).toBeUndefined();
    expect(agents.defaults?.model?.fallbacks).toEqual(['minimax-portal/MiniMax-M3']);
    expect(agents.defaults?.models).toEqual({
      'minimax-portal/MiniMax-M3': { alias: 'minimax' },
    });
    expect(agents.list?.[0]?.model).toBeUndefined();
    expect(agents.list?.[0]?.models).toEqual({
      'minimax-portal/MiniMax-M3': { alias: 'minimax' },
    });
  });

  it('commits provider and model-catalog deletion as separate gateway mutations', async () => {
    let runningConfig: Record<string, unknown> = {
      models: {
        providers: {
          'custom-abc12345': {
            baseUrl: 'https://api.example.com/v1',
            api: 'openai-completions',
          },
        },
      },
      agents: {
        defaults: {
          models: {
            'custom-abc12345/gpt-6-astra': {
              params: { extra_body: { reasoning_effort: 'none' } },
            },
          },
        },
      },
    };
    let revision = 1;
    const commits: Array<Record<string, unknown>> = [];
    const manager = {
      getStatus: vi.fn(() => ({ state: 'running' as const })),
      rpc: vi.fn(async (method: string, params?: { raw?: string }) => {
        if (method === 'config.get') {
          return { config: structuredClone(runningConfig), hash: `hash-${revision}` };
        }
        if (method === 'config.set') {
          const nextConfig = JSON.parse(params?.raw ?? '{}') as Record<string, unknown>;
          const currentDefaults = ((runningConfig.agents as Record<string, unknown> | undefined)
            ?.defaults as Record<string, unknown> | undefined);
          const nextDefaults = ((nextConfig.agents as Record<string, unknown> | undefined)
            ?.defaults as Record<string, unknown> | undefined);
          // Match OpenClaw's protected-map behavior: an omitted models field is
          // preserved, while an explicit empty object clears the catalog.
          if (currentDefaults?.models !== undefined
            && nextDefaults
            && !Object.hasOwn(nextDefaults, 'models')) {
            nextDefaults.models = structuredClone(currentDefaults.models);
          }
          runningConfig = nextConfig;
          commits.push(structuredClone(runningConfig));
          revision += 1;
          return { ok: true };
        }
        throw new Error(`Unexpected RPC method: ${method}`);
      }),
    };
    const { registerOpenClawConfigCoordinator } = await import('@electron/gateway/config-delivery');
    registerOpenClawConfigCoordinator(manager);
    const { removeProviderFromOpenClaw } = await import('@electron/utils/openclaw-auth');

    await removeProviderFromOpenClaw('custom-abc12345');

    expect(commits).toHaveLength(2);
    expect(((commits[0].models as Record<string, unknown>).providers as Record<string, unknown>))
      .not.toHaveProperty('custom-abc12345');
    expect((((commits[0].agents as Record<string, unknown>).defaults as Record<string, unknown>)
      .models as Record<string, unknown>)).toHaveProperty('custom-abc12345/gpt-6-astra');
    expect(((commits[1].agents as Record<string, unknown>).defaults as Record<string, unknown>)
      .models).toEqual({});
  });

  it('propagates a coordinator failure while removing a provider', async () => {
    const runningConfig = {
      models: {
        providers: {
          'custom-abc12345': {
            baseUrl: 'https://api.example.com/v1',
            api: 'openai-completions',
          },
        },
      },
      agents: { list: [{ id: 'main', name: 'Main', default: true }] },
    };
    const manager = {
      getStatus: vi.fn(() => ({ state: 'running' as const })),
      rpc: vi.fn(async (method: string) => {
        if (method === 'config.get') {
          return { raw: JSON.stringify(runningConfig), hash: 'hash-1' };
        }
        if (method === 'config.set') {
          throw new Error('config.set unavailable');
        }
        throw new Error(`Unexpected RPC method: ${method}`);
      }),
    };
    const { registerOpenClawConfigCoordinator } = await import('@electron/gateway/config-delivery');
    registerOpenClawConfigCoordinator(manager);
    const { removeProviderFromOpenClaw } = await import('@electron/utils/openclaw-auth');

    await expect(removeProviderFromOpenClaw('custom-abc12345')).rejects.toThrow('config.set unavailable');
  });

  it('removes merged and legacy minimax plugin registrations when deleting the provider', async () => {
    await writeOpenClawJson({
      plugins: {
        allow: ['minimax', 'minimax-portal-auth', 'custom-plugin'],
        entries: {
          minimax: { enabled: true },
          'minimax-portal-auth': { enabled: true },
          'custom-plugin': { enabled: true },
        },
      },
      models: {
        providers: {
          'minimax-portal': {
            baseUrl: 'https://api.minimax.io/anthropic',
            api: 'anthropic-messages',
          },
        },
      },
    });

    const openclawDir = join(testHome, '.openclaw-package-new');
    await mkdir(join(openclawDir, 'dist', 'extensions', 'minimax'), { recursive: true });
    await writeFile(
      join(openclawDir, 'dist', 'extensions', 'minimax', 'openclaw.plugin.json'),
      JSON.stringify({
        id: 'minimax',
        providers: ['minimax', 'minimax-portal'],
        legacyPluginIds: ['minimax-portal-auth'],
      }, null, 2),
      'utf8',
    );

    vi.doMock('@electron/utils/paths', async () => {
      const actual = await vi.importActual<typeof import('@electron/utils/paths')>('@electron/utils/paths');
      return {
        ...actual,
        getOpenClawResolvedDir: () => openclawDir,
      };
    });

    const { removeProviderFromOpenClaw } = await import('@electron/utils/openclaw-auth');

    await removeProviderFromOpenClaw('minimax-portal');

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    const allow = plugins.allow as string[];
    const entries = plugins.entries as Record<string, Record<string, unknown>>;

    expect(allow).toEqual(['custom-plugin']);
    expect(entries.minimax).toBeUndefined();
    expect(entries['minimax-portal-auth']).toBeUndefined();
    expect(entries['custom-plugin']).toEqual({ enabled: true });
  });

  it('sanitizes stale minimax-portal-auth entries when merged minimax plugin is installed', async () => {
    await writeOpenClawJson({
      plugins: {
        allow: ['minimax-portal-auth', 'custom-plugin'],
        entries: {
          'minimax-portal-auth': { enabled: true },
          'custom-plugin': { enabled: true },
        },
      },
    });

    const openclawDir = join(testHome, '.openclaw-package-new');
    await mkdir(join(openclawDir, 'dist', 'extensions', 'minimax'), { recursive: true });
    await writeFile(
      join(openclawDir, 'dist', 'extensions', 'minimax', 'openclaw.plugin.json'),
      JSON.stringify({
        id: 'minimax',
        providers: ['minimax', 'minimax-portal'],
        legacyPluginIds: ['minimax-portal-auth'],
      }, null, 2),
      'utf8',
    );

    vi.doMock('@electron/utils/paths', async () => {
      const actual = await vi.importActual<typeof import('@electron/utils/paths')>('@electron/utils/paths');
      return {
        ...actual,
        getOpenClawResolvedDir: () => openclawDir,
      };
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');

    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const plugins = result.plugins as Record<string, unknown>;
    const allow = plugins.allow as string[];
    const entries = plugins.entries as Record<string, Record<string, unknown>>;

    expect(allow).toEqual(['custom-plugin']);
    expect(entries['minimax-portal-auth']).toBeUndefined();
    expect(entries['custom-plugin']).toEqual({ enabled: true });
  });
});

describe('assertValidApiProtocol guard at write sites', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.restoreAllMocks();
    await rm(testHome, { recursive: true, force: true });
    await rm(testUserData, { recursive: true, force: true });
  });

  afterEach(() => {
    vi.doUnmock('@electron/utils/provider-registry');
  });

  it('setOpenClawDefaultModel throws InvalidApiProtocolError and leaves openclaw.json untouched when registry api is invalid', async () => {
    const initialConfig = {
      agents: {
        list: [
          {
            id: 'main',
            name: 'Main',
            default: true,
            workspace: '~/.openclaw/workspace',
            agentDir: '~/.openclaw/agents/main/agent',
          },
        ],
      },
      models: {
        providers: {
          'minimax-portal': {
            baseUrl: 'https://api.minimax.io/anthropic',
            api: 'anthropic-messages',
          },
        },
      },
    };
    await writeOpenClawJson(initialConfig);
    const before = await readOpenClawJson();

    vi.doMock('@electron/utils/provider-registry', async () => {
      const actual = await vi.importActual<typeof import('@electron/utils/provider-registry')>(
        '@electron/utils/provider-registry',
      );
      return {
        ...actual,
        getProviderConfig: () => ({
          baseUrl: 'https://example.invalid/v1',
          api: 'totally-bogus-protocol',
          apiKeyEnv: 'EXAMPLE_API_KEY',
        }),
        getProviderDefaultModel: () => 'some-model',
      };
    });

    const { setOpenClawDefaultModel } = await import('@electron/utils/openclaw-auth');
    const { InvalidApiProtocolError } = await import('@electron/shared/providers/types');

    await expect(setOpenClawDefaultModel('bogus-provider')).rejects.toBeInstanceOf(InvalidApiProtocolError);

    const after = await readOpenClawJson();
    expect(after).toEqual(before);
  });
});

describe('anthropic-messages maxTokens', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.restoreAllMocks();
    await rm(testHome, { recursive: true, force: true });
    await rm(testUserData, { recursive: true, force: true });
  });

  it('adds maxTokens when syncProviderConfigToOpenClaw writes anthropic-messages providers', async () => {
    await writeOpenClawJson({ models: { providers: {} } });

    const { syncProviderConfigToOpenClaw, MINIMAX_M27_MAX_TOKENS } = await import('@electron/utils/openclaw-auth');

    await syncProviderConfigToOpenClaw('minimax-portal', 'MiniMax-M2.7', {
      baseUrl: 'https://api.minimax.io/anthropic',
      api: 'anthropic-messages',
      apiKeyEnv: 'minimax-oauth',
    });

    const result = await readOpenClawJson();
    const provider = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const entry = provider['minimax-portal'] as Record<string, unknown>;
    const models = entry.models as Array<Record<string, unknown>>;

    expect(entry.maxTokens).toBe(MINIMAX_M27_MAX_TOKENS);
    expect(models).toHaveLength(1);
    expect(models[0]?.maxTokens).toBe(MINIMAX_M27_MAX_TOKENS);
  });

  it('adds maxTokens for custom providers using anthropic-messages', async () => {
    await writeOpenClawJson({ models: { providers: {} } });

    const { syncProviderConfigToOpenClaw, ANTHROPIC_MESSAGES_DEFAULT_MAX_TOKENS } = await import('@electron/utils/openclaw-auth');

    await syncProviderConfigToOpenClaw('custom-a1b2c3d4', 'my-claude-proxy', {
      baseUrl: 'https://example.com/anthropic',
      api: 'anthropic-messages',
      apiKeyEnv: 'CUSTOM_API_KEY',
    });

    const result = await readOpenClawJson();
    const provider = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const entry = provider['custom-a1b2c3d4'] as Record<string, unknown>;
    const models = entry.models as Array<Record<string, unknown>>;

    expect(entry.maxTokens).toBe(ANTHROPIC_MESSAGES_DEFAULT_MAX_TOKENS);
    expect(models[0]?.maxTokens).toBe(ANTHROPIC_MESSAGES_DEFAULT_MAX_TOKENS);
  });

  it('does not inject maxTokens for openai-completions providers', async () => {
    await writeOpenClawJson({ models: { providers: {} } });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');

    await syncProviderConfigToOpenClaw('custom-a1b2c3d4', 'gpt-proxy', {
      baseUrl: 'https://example.com/v1',
      api: 'openai-completions',
      apiKeyEnv: 'CUSTOM_API_KEY',
    });

    const result = await readOpenClawJson();
    const provider = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const entry = provider['custom-a1b2c3d4'] as Record<string, unknown>;
    const models = entry.models as Array<Record<string, unknown>>;

    expect(entry.maxTokens).toBeUndefined();
    expect(models[0]?.maxTokens).toBeUndefined();
  });

  it('heals legacy anthropic-messages entries missing maxTokens', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          'minimax-portal': {
            baseUrl: 'https://api.minimax.io/anthropic',
            api: 'anthropic-messages',
            models: [{ id: 'MiniMax-M2.7', name: 'MiniMax-M2.7' }],
          },
        },
      },
    });

    const { ensureAnthropicMessagesModelMaxTokens, MINIMAX_M27_MAX_TOKENS } = await import('@electron/utils/openclaw-auth');
    const healed = await ensureAnthropicMessagesModelMaxTokens();

    expect(healed).toEqual(['minimax-portal']);

    const result = await readOpenClawJson();
    const entry = ((result.models as Record<string, unknown>).providers as Record<string, unknown>)['minimax-portal'] as Record<string, unknown>;
    const models = entry.models as Array<Record<string, unknown>>;

    expect(entry.maxTokens).toBe(MINIMAX_M27_MAX_TOKENS);
    expect(models[0]?.maxTokens).toBe(MINIMAX_M27_MAX_TOKENS);
  });

  it('preserves a valid user-configured maxTokens value', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          'custom-a1b2c3d4': {
            baseUrl: 'https://example.com/anthropic',
            api: 'anthropic-messages',
            maxTokens: 4096,
            models: [{ id: 'claude-proxy', name: 'claude-proxy', maxTokens: 12288 }],
          },
        },
      },
    });

    const { ensureAnthropicMessagesModelMaxTokens } = await import('@electron/utils/openclaw-auth');
    const healed = await ensureAnthropicMessagesModelMaxTokens();

    expect(healed).toEqual([]);

    const result = await readOpenClawJson();
    const entry = ((result.models as Record<string, unknown>).providers as Record<string, unknown>)['custom-a1b2c3d4'] as Record<string, unknown>;
    const models = entry.models as Array<Record<string, unknown>>;

    expect(entry.maxTokens).toBe(4096);
    expect(models[0]?.maxTokens).toBe(12288);
  });

  it('repairs invalid zero maxTokens during sanitizeOpenClawConfig', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          'minimax-portal': {
            baseUrl: 'https://api.minimax.io/anthropic',
            api: 'anthropic-messages',
            models: [{ id: 'MiniMax-M2.7', name: 'MiniMax-M2.7', maxTokens: 0 }],
          },
        },
      },
    });

    const { sanitizeOpenClawConfig, MINIMAX_M27_MAX_TOKENS } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const entry = ((result.models as Record<string, unknown>).providers as Record<string, unknown>)['minimax-portal'] as Record<string, unknown>;
    const models = entry.models as Array<Record<string, unknown>>;

    expect(entry.maxTokens).toBe(MINIMAX_M27_MAX_TOKENS);
    expect(models[0]?.maxTokens).toBe(MINIMAX_M27_MAX_TOKENS);
  });

  it('does not add a request timeout to custom providers in agent models.json', async () => {
    await writeOpenClawJson({ agents: { list: [{ id: 'main', name: 'Main' }] } });

    const { updateAgentModelProvider } = await import('@electron/utils/openclaw-auth');

    await updateAgentModelProvider('custom-example', {
      baseUrl: 'https://example.com/v1',
      api: 'openai-completions',
      apiKey: 'custom-key',
      models: [{ id: 'model-a', name: 'model-a' }],
    });

    const modelsPath = join(testHome, '.openclaw', 'agents', 'main', 'agent', 'models.json');
    const first = JSON.parse(await readFile(modelsPath, 'utf8')) as Record<string, unknown>;
    const firstEntry = (first.providers as Record<string, Record<string, unknown>>)['custom-example'];
    expect(firstEntry.timeoutSeconds).toBeUndefined();
    expect((firstEntry.models as Array<Record<string, unknown>>)[0]?.contextWindow).toBeUndefined();

    firstEntry.timeoutSeconds = 90;
    await writeFile(modelsPath, JSON.stringify(first, null, 2), 'utf8');
    await updateAgentModelProvider('custom-example', {
      baseUrl: 'https://example.com/v1',
      api: 'openai-completions',
      apiKey: 'custom-key',
      models: [{ id: 'model-a', name: 'model-a' }],
    });

    const second = JSON.parse(await readFile(modelsPath, 'utf8')) as Record<string, unknown>;
    const secondEntry = (second.providers as Record<string, Record<string, unknown>>)['custom-example'];
    expect(secondEntry.timeoutSeconds).toBe(90);
  });

  it.each([false, true])('fills missing agent model inputs (existing=%s) without overriding text-only models', async (existing) => {
    await writeOpenClawJson({ agents: { list: [{ id: 'main', name: 'Main' }] } });
    const modelsPath = join(testHome, '.openclaw', 'agents', 'main', 'agent', 'models.json');
    const models = [
      { id: 'gpt-5.5', name: 'gpt-5.5' },
      { id: 'private-model-x', name: 'private-model-x' },
      { id: 'gpt-4o', name: 'Text-only deployment', input: ['text'] },
    ];
    if (existing) {
      await mkdir(join(testHome, '.openclaw', 'agents', 'main', 'agent'), { recursive: true });
      await writeFile(modelsPath, JSON.stringify({ providers: { 'custom-example': { models } } }));
    }
    const { updateAgentModelProvider } = await import('@electron/utils/openclaw-auth');
    await updateAgentModelProvider('custom-example', {
      api: 'openai-completions', models,
    });
    const result = JSON.parse(await readFile(modelsPath, 'utf8'));
    expect(result.providers['custom-example'].models.map((model: { input?: string[] }) => model.input))
      .toEqual([['text', 'image'], ['text'], ['text']]);
    expect(result.providers['custom-example'].models.map((model: { api?: string }) => model.api))
      .toEqual(['openai-responses', undefined, 'openai-responses']);
  });

  it('adds maxTokens to agent models.json for anthropic-messages providers', async () => {
    await writeOpenClawJson({ agents: { list: [{ id: 'main', name: 'Main' }] } });

    const { updateAgentModelProvider, MINIMAX_M27_MAX_TOKENS } = await import('@electron/utils/openclaw-auth');

    await updateAgentModelProvider('minimax-portal', {
      baseUrl: 'https://api.minimax.io/anthropic',
      api: 'anthropic-messages',
      authHeader: true,
      apiKey: 'minimax-oauth',
      models: [{ id: 'MiniMax-M2.7', name: 'MiniMax-M2.7', cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
    });

    const content = await readFile(join(testHome, '.openclaw', 'agents', 'main', 'agent', 'models.json'), 'utf8');
    const result = JSON.parse(content) as Record<string, unknown>;
    const providers = result.providers as Record<string, Record<string, unknown>>;
    const entry = providers['minimax-portal'];
    const models = entry.models as Array<Record<string, unknown>>;

    expect(entry.maxTokens).toBe(MINIMAX_M27_MAX_TOKENS);
    expect(models[0]?.maxTokens).toBe(MINIMAX_M27_MAX_TOKENS);
    expect(models[0]?.cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  });

  it('repairs legacy agent models.json anthropic-messages entries during update', async () => {
    await writeOpenClawJson({ agents: { list: [{ id: 'main', name: 'Main' }] } });
    const agentDir = join(testHome, '.openclaw', 'agents', 'main', 'agent');
    await mkdir(agentDir, { recursive: true });
    await writeFile(join(agentDir, 'models.json'), JSON.stringify({
      providers: {
        'minimax-portal': {
          baseUrl: 'https://api.minimax.io/anthropic',
          api: 'anthropic-messages',
          models: [{ id: 'MiniMax-M2.7', name: 'MiniMax-M2.7', maxTokens: 0 }],
        },
      },
    }, null, 2), 'utf8');

    const { updateAgentModelProvider, MINIMAX_M27_MAX_TOKENS } = await import('@electron/utils/openclaw-auth');

    await updateAgentModelProvider('minimax-portal', {
      baseUrl: 'https://api.minimax.io/anthropic',
      api: 'anthropic-messages',
      models: [{ id: 'MiniMax-M2.7', name: 'MiniMax-M2.7', cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
    });

    const content = await readFile(join(agentDir, 'models.json'), 'utf8');
    const result = JSON.parse(content) as Record<string, unknown>;
    const entry = ((result.providers as Record<string, unknown>)['minimax-portal']) as Record<string, unknown>;
    const models = entry.models as Array<Record<string, unknown>>;

    expect(entry.maxTokens).toBe(MINIMAX_M27_MAX_TOKENS);
    expect(models[0]?.maxTokens).toBe(MINIMAX_M27_MAX_TOKENS);
  });
});

describe('pruneInvalidApiProviderEntries', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.restoreAllMocks();
    await rm(testHome, { recursive: true, force: true });
    await rm(testUserData, { recursive: true, force: true });
  });

  it('removes only the entries whose api field is not in the OpenClaw allowlist', async () => {
    await writeOpenClawJson({
      agents: { list: [{ id: 'main', name: 'Main', default: true, workspace: '~/.openclaw/workspace', agentDir: '~/.openclaw/agents/main/agent' }] },
      models: {
        providers: {
          openrouter: {
            baseUrl: 'https://openrouter.ai/api/v1',
            api: 'openrouter',
            apiKey: 'OPENROUTER_API_KEY',
          },
          'minimax-portal': {
            baseUrl: 'https://api.minimax.io/anthropic',
            api: 'anthropic-messages',
          },
          ark: {
            baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
            api: 'openai-completions',
          },
          someBroken: {
            baseUrl: 'https://example.invalid/v1',
            api: 'no-such-protocol',
          },
        },
      },
    });

    const { pruneInvalidApiProviderEntries } = await import('@electron/utils/openclaw-auth');

    const removed = await pruneInvalidApiProviderEntries();
    expect(new Set(removed)).toEqual(new Set(['openrouter', 'someBroken']));

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    expect(Object.keys(providers).sort()).toEqual(['ark', 'minimax-portal']);
    expect((providers['minimax-portal'] as { api: string }).api).toBe('anthropic-messages');
    expect((providers.ark as { api: string }).api).toBe('openai-completions');
  });

  it('returns an empty array and leaves the file untouched when all entries are valid', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          'minimax-portal': {
            baseUrl: 'https://api.minimax.io/anthropic',
            api: 'anthropic-messages',
          },
        },
      },
    });
    const before = await readOpenClawJson();

    const { pruneInvalidApiProviderEntries } = await import('@electron/utils/openclaw-auth');
    const removed = await pruneInvalidApiProviderEntries();

    expect(removed).toEqual([]);
    const after = await readOpenClawJson();
    expect(after).toEqual(before);
  });

  it('migrates legacy openai-codex-responses api values instead of pruning them', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          'openai-codex': {
            baseUrl: 'https://api.openai.com/v1',
            api: 'openai-codex-responses',
          },
          openrouter: {
            baseUrl: 'https://openrouter.ai/api/v1',
            api: 'openrouter',
          },
        },
      },
    });

    const { pruneInvalidApiProviderEntries } = await import('@electron/utils/openclaw-auth');
    const removed = await pruneInvalidApiProviderEntries();

    expect(removed).toEqual(['openrouter']);
    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    expect(providers['openai-codex']).toBeUndefined();
    expect((providers.openai as { api: string }).api).toBe('openai-chatgpt-responses');
    expect((providers.openai as { baseUrl: string }).baseUrl).toBe('https://chatgpt.com/backend-api/codex');
  });
});

describe('openai agentRuntime pin', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.restoreAllMocks();
    await rm(testHome, { recursive: true, force: true });
    await rm(testUserData, { recursive: true, force: true });
  });

  it('pins agentRuntime to the embedded "pi" runtime when syncProviderConfigToOpenClaw writes the openai entry', async () => {
    await writeOpenClawJson({
      models: { providers: {} },
    });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');

    await syncProviderConfigToOpenClaw('openai', 'gpt-5.5', {
      baseUrl: 'https://api.openai.com/v1',
      api: 'openai-responses',
      apiKeyEnv: 'OPENAI_API_KEY',
    });

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const openai = providers.openai as Record<string, unknown>;

    expect(openai).toBeDefined();
    expect(openai.agentRuntime).toEqual({ id: 'pi' });
    expect(openai.api).toBe('openai-responses');
    expect(openai.baseUrl).toBe('https://api.openai.com/v1');
  });

  it('pins agentRuntime to the embedded "pi" runtime for the OAuth openai-codex provider entry', async () => {
    await writeOpenClawJson({
      models: { providers: {} },
    });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');

    await syncProviderConfigToOpenClaw('openai-codex', 'gpt-5.5', {
      baseUrl: 'https://api.openai.com/v1',
      api: 'openai-chatgpt-responses',
    });

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const codex = providers['openai-codex'] as Record<string, unknown>;

    expect(codex).toBeDefined();
    expect(codex.agentRuntime).toEqual({ id: 'pi' });
    expect(codex.api).toBe('openai-chatgpt-responses');
    expect(codex.baseUrl).toBe('https://chatgpt.com/backend-api/codex');
  });

  it('preserves a user-provided agentRuntime override on the openai entry', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          openai: {
            baseUrl: 'https://api.openai.com/v1',
            api: 'openai-responses',
            apiKey: 'OPENAI_API_KEY',
            agentRuntime: { id: 'custom-harness' },
            models: [],
          },
        },
      },
    });

    const { syncProviderConfigToOpenClaw } = await import('@electron/utils/openclaw-auth');

    await syncProviderConfigToOpenClaw('openai', 'gpt-5.5', {
      baseUrl: 'https://api.openai.com/v1',
      api: 'openai-responses',
      apiKeyEnv: 'OPENAI_API_KEY',
    });

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const openai = providers.openai as Record<string, unknown>;

    expect(openai.agentRuntime).toEqual({ id: 'custom-harness' });
  });
});

describe('syncOpenAiCompatibleImageRelay', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.restoreAllMocks();
    await rm(testHome, { recursive: true, force: true });
    await rm(testUserData, { recursive: true, force: true });
  });

  it('writes a ClawX-owned provider with a custom image base URL without changing OpenAI chat config', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          openai: { baseUrl: 'https://api.openai.com/v1', api: 'openai-responses', models: [] },
        },
      },
    });

    const { syncOpenAiCompatibleImageRelay } = await import('@electron/utils/openclaw-auth');
    await syncOpenAiCompatibleImageRelay({
      enabled: true,
      baseUrl: 'https://relay.example.com',
      apiKey: 'sk-relay-test',
      imageModelIds: ['gpt-image-2'],
    });

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const openai = providers.openai as Record<string, unknown>;
    const imageRelay = providers['clawx-openai-image'] as Record<string, unknown>;
    expect(openai.baseUrl).toBe('https://api.openai.com/v1');
    expect(openai.api).toBe('openai-responses');
    expect(imageRelay.baseUrl).toBe('https://relay.example.com/v1');
    expect(imageRelay.api).toBe('openai-completions');
    expect(imageRelay.request).toEqual({ allowPrivateNetwork: true });
    expect(imageRelay.models).toEqual([{ id: 'gpt-image-2', name: 'gpt-image-2' }]);

    const plugins = result.plugins as Record<string, unknown>;
    const entries = plugins.entries as Record<string, unknown>;
    expect((entries['clawx-openai-image'] as Record<string, unknown>).enabled).toBe(true);

    const auth = await readAuthProfiles('main');
    expect((auth.profiles['clawx-openai-image:default'] as Record<string, unknown>).key).toBe('sk-relay-test');
  });

  it('preserves metadata for retained relay models while dropping deselected models', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          'clawx-openai-image': {
            baseUrl: 'https://old-relay.example.com/v1',
            api: 'openai-completions',
            models: [
              { id: 'gpt-image-2', name: 'GPT Image 2', contextWindow: 1234 },
              { id: 'old-image', name: 'Old Image', contextWindow: 5678 },
            ],
          },
        },
      },
    });
    const { syncOpenAiCompatibleImageRelay } = await import('@electron/utils/openclaw-auth');

    await syncOpenAiCompatibleImageRelay({
      enabled: true,
      baseUrl: 'https://relay.example.com',
      imageModelIds: ['gpt-image-2'],
    });

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const imageRelay = providers['clawx-openai-image'] as Record<string, unknown>;
    expect(imageRelay.models).toEqual([
      { id: 'gpt-image-2', name: 'GPT Image 2', contextWindow: 1234 },
    ]);
  });

  it('removes only the ClawX image provider when relay is disabled', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          openai: { baseUrl: 'https://api.openai.com/v1', api: 'openai-responses', models: [] },
          'clawx-openai-image': { baseUrl: 'https://relay.example.com/v1', api: 'openai-completions', models: [] },
        },
      },
      agents: {
        defaults: {
          imageGenerationModel: {
            primary: 'clawx-openai-image/gpt-image-2',
            fallbacks: [
              'clawx-openai-image/old-image',
              'google/gemini-3.1-flash-image-preview',
            ],
            timeoutMs: 180000,
            maxPixels: 4194304,
          },
        },
      },
      plugins: {
        allow: ['clawx-openai-image'],
        entries: { 'clawx-openai-image': { enabled: true } },
      },
    });

    const { syncOpenAiCompatibleImageRelay } = await import('@electron/utils/openclaw-auth');
    await syncOpenAiCompatibleImageRelay({ enabled: false });

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    expect(providers.openai).toEqual({ baseUrl: 'https://api.openai.com/v1', api: 'openai-responses', models: [] });
    expect(providers['clawx-openai-image']).toBeUndefined();
    const defaults = (result.agents as Record<string, unknown>).defaults as Record<string, unknown>;
    expect(defaults).toEqual({
      mediaModels: {
        image: {
          primary: 'google/gemini-3.1-flash-image-preview',
          fallbacks: [],
          timeoutMs: 180000,
          maxPixels: 4194304,
        },
      },
    });
    expect(result.plugins).toBeUndefined();
  });
});

describe('setOpenClawDefaultModel for OpenAI OAuth', () => {
  beforeEach(async () => {
    vi.doUnmock('@electron/utils/provider-registry');
    vi.resetModules();
    vi.restoreAllMocks();
    await rm(testHome, { recursive: true, force: true });
    await rm(testUserData, { recursive: true, force: true });
  });

  it('writes models.providers.openai with a pinned pi runtime for legacy openai-codex calls', async () => {
    await writeOpenClawJson({
      models: { providers: {} },
    });

    const { setOpenClawDefaultModel } = await import('@electron/utils/openclaw-auth');
    await setOpenClawDefaultModel('openai-codex', 'openai-codex/gpt-5.5');

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const openai = providers.openai as Record<string, unknown>;
    const defaults = ((result.agents as Record<string, unknown>).defaults as Record<string, unknown>).model as Record<string, unknown>;

    expect(defaults.primary).toBe('openai/gpt-5.5');
    expect(openai.agentRuntime).toEqual({ id: 'pi' });
    expect(openai.api).toBe('openai-chatgpt-responses');
    expect(openai.baseUrl).toBe('https://chatgpt.com/backend-api/codex');
    expect(providers['openai-codex']).toBeUndefined();
  });
});

describe('ensureOpenClawProviderAgentRuntimePins', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.restoreAllMocks();
    await rm(testHome, { recursive: true, force: true });
    await rm(testUserData, { recursive: true, force: true });
  });

  it('pins agentRuntime:{id:"pi"} on legacy openai entries that lack it', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          openai: {
            baseUrl: 'https://api.openai.com/v1',
            api: 'openai-responses',
            apiKey: 'OPENAI_API_KEY',
            models: [{ id: 'gpt-5.5', name: 'gpt-5.5' }],
          },
        },
      },
    });

    const { ensureOpenClawProviderAgentRuntimePins } = await import('@electron/utils/openclaw-auth');
    const pinned = await ensureOpenClawProviderAgentRuntimePins();

    expect(pinned).toEqual(['openai']);
    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const openai = providers.openai as Record<string, unknown>;
    expect(openai.agentRuntime).toEqual({ id: 'pi' });
    expect(openai.api).toBe('openai-responses');
  });

  it('pins agentRuntime:{id:"pi"} on legacy openai-codex OAuth entries that lack it', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          'openai-codex': {
            baseUrl: 'https://api.openai.com/v1',
            api: 'openai-chatgpt-responses',
            models: [{ id: 'gpt-5.5', name: 'gpt-5.5' }],
          },
        },
      },
    });

    const { ensureOpenClawProviderAgentRuntimePins } = await import('@electron/utils/openclaw-auth');
    const pinned = await ensureOpenClawProviderAgentRuntimePins();

    expect(pinned).toEqual(['openai-codex']);
    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    const codex = providers['openai-codex'] as Record<string, unknown>;
    expect(codex.agentRuntime).toEqual({ id: 'pi' });
  });

  it('pins legacy OpenAI entries during sanitizeOpenClawConfig before Gateway launch', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          openai: {
            baseUrl: 'https://api.openai.com/v1',
            api: 'openai-responses',
            models: [{ id: 'gpt-5.5', name: 'gpt-5.5' }],
          },
          'openai-codex': {
            baseUrl: 'https://api.openai.com/v1',
            api: 'openai-chatgpt-responses',
            models: [{ id: 'gpt-5.5', name: 'gpt-5.5' }],
          },
        },
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    expect((providers.openai as Record<string, unknown>).agentRuntime).toEqual({ id: 'pi' });
    expect(providers['openai-codex']).toBeUndefined();
  });

  it('migrates legacy openai-codex-responses api values during sanitizeOpenClawConfig', async () => {
    await writeOpenClawJson({
      models: {
        providers: {
          'openai-codex': {
            baseUrl: 'https://api.openai.com/v1',
            api: 'openai-codex-responses',
            models: [{ id: 'gpt-5.5', name: 'gpt-5.5' }],
          },
        },
      },
    });

    const { sanitizeOpenClawConfig } = await import('@electron/utils/openclaw-auth');
    await sanitizeOpenClawConfig();

    const result = await readOpenClawJson();
    const providers = (result.models as Record<string, unknown>).providers as Record<string, unknown>;
    expect((providers.openai as { api: string }).api).toBe('openai-chatgpt-responses');
    expect((providers.openai as { baseUrl: string }).baseUrl).toBe('https://chatgpt.com/backend-api/codex');
    expect(providers['openai-codex']).toBeUndefined();
  });

  it('leaves entries untouched when the openai entry already has any agentRuntime.id', async () => {
    const initial = {
      models: {
        providers: {
          openai: {
            baseUrl: 'https://api.openai.com/v1',
            api: 'openai-responses',
            apiKey: 'OPENAI_API_KEY',
            agentRuntime: { id: 'custom-harness' },
            models: [],
          },
          'minimax-portal': {
            baseUrl: 'https://api.minimax.io/anthropic',
            api: 'anthropic-messages',
          },
        },
      },
    };
    await writeOpenClawJson(initial);
    const before = await readOpenClawJson();

    const { ensureOpenClawProviderAgentRuntimePins } = await import('@electron/utils/openclaw-auth');
    const pinned = await ensureOpenClawProviderAgentRuntimePins();

    expect(pinned).toEqual([]);
    const after = await readOpenClawJson();
    expect(after).toEqual(before);
  });

  it('returns an empty array when openclaw.json has no openai provider entry', async () => {
    const initial = {
      models: {
        providers: {
          'minimax-portal': {
            baseUrl: 'https://api.minimax.io/anthropic',
            api: 'anthropic-messages',
          },
        },
      },
    };
    await writeOpenClawJson(initial);
    const before = await readOpenClawJson();

    const { ensureOpenClawProviderAgentRuntimePins } = await import('@electron/utils/openclaw-auth');
    const pinned = await ensureOpenClawProviderAgentRuntimePins();

    expect(pinned).toEqual([]);
    const after = await readOpenClawJson();
    expect(after).toEqual(before);
  });
});

describe('batchSyncConfigFields', () => {
  it('disables dreaming on a fresh config without disabling memory-core', async () => {
    await writeOpenClawJson({});
    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');
    const config = await readOpenClawJson();
    expect(config.plugins).toMatchObject({ entries: {
      'memory-core': { config: { dreaming: { enabled: false } } },
    } });
    const entries = (config.plugins as { entries: Record<string, Record<string, unknown>> }).entries;
    expect(entries['memory-core']).not.toHaveProperty('enabled');
  });

  it('overrides enabled dreaming while preserving memory and unrelated plugin settings across syncs', async () => {
    const plugins = {
      slots: { memory: 'memory-core' },
      entries: {
        'memory-core': { enabled: true, config: {
          dreaming: { enabled: true, frequency: '0 4 * * *', phases: { rem: { enabled: true } } },
        } },
        other: { enabled: false, config: { custom: 'keep' } },
      },
    };
    await writeOpenClawJson({ plugins });
    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');
    await batchSyncConfigFields('new-token');
    plugins.entries['memory-core'].config.dreaming.enabled = false;
    expect((await readOpenClawJson()).plugins).toEqual(plugins);
  });

  beforeEach(async () => {
    vi.resetModules();
    vi.restoreAllMocks();
    getSettingMock.mockReset();
    setSettingMock.mockReset();
    getSettingMock.mockImplementation(async (key: string) => {
      if (key === 'gatewayPort') return 18789;
      if (key === 'memorySearchFtsMigrationVersion') return 0;
      return undefined;
    });
    setSettingMock.mockResolvedValue(undefined);
    await rm(testHome, { recursive: true, force: true });
    await rm(testUserData, { recursive: true, force: true });
  });

  it('seeds web_fetch SSRF policy for fake-IP proxy environments', async () => {
    await writeOpenClawJson({ gateway: { auth: { mode: 'token', token: 'old' } } });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    const fetch = (config.tools as Record<string, unknown>).web as Record<string, unknown>;
    const ssrfPolicy = (fetch.fetch as Record<string, unknown>).ssrfPolicy as Record<string, unknown>;
    expect(ssrfPolicy.allowRfc2544BenchmarkRange).toBe(true);
    expect(ssrfPolicy.allowIpv6UniqueLocalRange).toBe(true);
  });

  it('loads external inputs once when a Gateway hash conflict replays the mutator', async () => {
    let setAttempts = 0;
    const manager = {
      getStatus: vi.fn(() => ({ state: 'running' as const })),
      rpc: vi.fn(async (method: string) => {
        if (method === 'config.get') {
          return { raw: '{}', hash: `hash-${setAttempts + 1}` };
        }
        if (method === 'config.set') {
          setAttempts += 1;
          if (setAttempts === 1) {
            throw new Error('config changed since last load; re-run config.get and retry');
          }
          return { ok: true };
        }
        throw new Error(`Unexpected RPC method: ${method}`);
      }),
    };
    const { registerOpenClawConfigCoordinator } = await import('@electron/gateway/config-delivery');
    registerOpenClawConfigCoordinator(manager);
    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');

    await batchSyncConfigFields('new-token');

    expect(getSettingMock.mock.calls.filter(([key]) => key === 'gatewayPort')).toHaveLength(1);
    expect(getSettingMock.mock.calls.filter(([key]) => key === 'memorySearchFtsMigrationVersion')).toHaveLength(1);
  });

  it('does not override explicit web_fetch SSRF policy opt-outs', async () => {
    await writeOpenClawJson({
      gateway: { auth: { mode: 'token', token: 'old' } },
      tools: {
        web: {
          fetch: {
            ssrfPolicy: {
              allowRfc2544BenchmarkRange: false,
              allowIpv6UniqueLocalRange: false,
            },
          },
        },
      },
    });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    const fetch = (config.tools as Record<string, unknown>).web as Record<string, unknown>;
    const ssrfPolicy = (fetch.fetch as Record<string, unknown>).ssrfPolicy as Record<string, unknown>;
    expect(ssrfPolicy.allowRfc2544BenchmarkRange).toBe(false);
    expect(ssrfPolicy.allowIpv6UniqueLocalRange).toBe(false);
  });

  it('seeds compaction safeguard default when compaction is unset', async () => {
    await writeOpenClawJson({
      gateway: { auth: { mode: 'token', token: 'old' } },
      agents: { defaults: { model: { primary: 'openai/gpt-5.6-luna' } } },
    });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    const defaults = ((config.agents as Record<string, unknown>).defaults as Record<string, unknown>);
    expect(defaults.compaction).toEqual({
      mode: 'safeguard',
      qualityGuard: { enabled: false },
      keepRecentTokens: 0,
      recentTurnsPreserve: 0,
      midTurnPrecheck: { enabled: true },
    });
  });

  it('drops compaction keys that OpenClaw 2026.10 retired from earlier ClawX seeds', async () => {
    await writeOpenClawJson({
      gateway: { auth: { mode: 'token', token: 'old' } },
      models: {
        providers: {
          openai: {
            models: [{ id: 'gpt-5.6-luna', contextWindow: 272_000 }],
          },
        },
      },
      agents: {
        defaults: {
          model: { primary: 'openai/gpt-5.6-luna' },
          compaction: {
            mode: 'safeguard',
            qualityGuard: { enabled: false },
            keepRecentTokens: 0,
            recentTurnsPreserve: 0,
            identifierPolicy: 'custom',
            identifierInstructions: COMPACTION_IDENTIFIER_INSTRUCTIONS,
            reserveTokensFloor: 68_000,
            midTurnPrecheck: { enabled: true },
          },
        },
      },
    });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    const defaults = ((config.agents as Record<string, unknown>).defaults as Record<string, unknown>);
    expect(defaults.compaction).toEqual({
      mode: 'safeguard',
      qualityGuard: { enabled: false },
      keepRecentTokens: 0,
      recentTurnsPreserve: 0,
      identifierPolicy: 'strict',
      midTurnPrecheck: { enabled: true },
    });
  });

  it('does not infer a context window or reserve floor from a known model name', async () => {
    await writeOpenClawJson({
      gateway: { auth: { mode: 'token', token: 'old' } },
      models: {
        providers: {
          deepseek: {
            models: [{ id: 'deepseek-v4-pro', name: 'deepseek-v4-pro' }],
          },
        },
      },
      agents: {
        defaults: {
          model: { primary: 'deepseek/deepseek-v4-pro' },
          compaction: { mode: 'safeguard' },
        },
      },
    });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    const defaults = ((config.agents as Record<string, unknown>).defaults as Record<string, unknown>);
    const compaction = defaults.compaction as Record<string, unknown>;
    const providers = (config.models as Record<string, unknown>).providers as Record<string, unknown>;
    const deepseekModels = (providers.deepseek as Record<string, unknown>).models as Array<Record<string, unknown>>;

    expect(compaction).not.toHaveProperty('reserveTokensFloor');
    expect(deepseekModels[0]?.contextWindow).toBeUndefined();
  });

  it('enables mid-turn precheck on an existing safeguard config', async () => {
    await writeOpenClawJson({
      gateway: { auth: { mode: 'token', token: 'old' } },
      agents: {
        defaults: {
          compaction: { mode: 'safeguard' },
        },
      },
    });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    const defaults = ((config.agents as Record<string, unknown>).defaults as Record<string, unknown>);
    expect(defaults.compaction).toEqual({
      mode: 'safeguard',
      qualityGuard: { enabled: false },
      keepRecentTokens: 0,
      recentTurnsPreserve: 0,
      midTurnPrecheck: { enabled: true },
    });
  });

  it('backfills compaction safety fields on safeguard config seeded without them', async () => {
    await writeOpenClawJson({
      gateway: { auth: { mode: 'token', token: 'old' } },
      agents: {
        defaults: {
          model: { primary: 'openai/gpt-5.6-luna' },
          compaction: { mode: 'safeguard', qualityGuard: {} },
        },
      },
    });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    const defaults = ((config.agents as Record<string, unknown>).defaults as Record<string, unknown>);
    expect(defaults.compaction).toEqual({
      mode: 'safeguard',
      qualityGuard: { enabled: false },
      keepRecentTokens: 0,
      recentTurnsPreserve: 0,
      midTurnPrecheck: { enabled: true },
    });
  });

  it('overrides ClawX-managed compaction values while preserving explicit user tuning', async () => {
    await writeOpenClawJson({
      gateway: { auth: { mode: 'token', token: 'old' } },
      agents: {
        defaults: {
          compaction: {
            mode: 'default',
            qualityGuard: { enabled: true, maxRetries: 3 },
            keepRecentTokens: 50_000,
            recentTurnsPreserve: 9,
            identifierPolicy: 'off',
            identifierInstructions: 'Keep every local identifier.',
            reserveTokensFloor: 30000,
            midTurnPrecheck: { enabled: false },
          },
          model: { primary: 'openai/gpt-5.6-luna' },
        },
      },
    });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    const defaults = ((config.agents as Record<string, unknown>).defaults as Record<string, unknown>);
    expect(defaults.compaction).toEqual({
      mode: 'default',
      qualityGuard: { enabled: false },
      keepRecentTokens: 50_000,
      recentTurnsPreserve: 9,
      identifierPolicy: 'off',
      midTurnPrecheck: { enabled: false },
    });
  });

  it('seeds an idle-only session reset when no session lifecycle is configured', async () => {
    await writeOpenClawJson({ gateway: { auth: { mode: 'token', token: 'old' } } });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    expect(config.session).toEqual({ reset: { mode: 'idle', idleMinutes: 10_080 } });
  });

  it('moves a legacy session.idleMinutes under session.reset', async () => {
    await writeOpenClawJson({
      gateway: { auth: { mode: 'token', token: 'old' } },
      session: { dmScope: 'per-channel-peer', idleMinutes: 720 },
    });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    expect(config.session).toEqual({
      dmScope: 'per-channel-peer',
      reset: { mode: 'idle', idleMinutes: 720 },
    });
  });

  it('leaves an explicit session reset policy untouched', async () => {
    await writeOpenClawJson({
      gateway: { auth: { mode: 'token', token: 'old' } },
      session: { reset: { mode: 'daily', atHour: 4 } },
    });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    expect(config.session).toEqual({ reset: { mode: 'daily', atHour: 4 } });
  });

  it('seeds FTS-only memory search when no OpenAI embedding key exists', async () => {
    await writeOpenClawJson({ gateway: { auth: { mode: 'token', token: 'old' } } });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    const defaults = ((config.agents as Record<string, unknown>).defaults as Record<string, unknown>);
    expect(config.memory).toEqual({ search: { enabled: true, provider: 'none' } });
    expect(defaults).not.toHaveProperty('memorySearch');
    expect(setSettingMock).toHaveBeenCalledWith('memorySearchFtsMigrationVersion', 1);
  });

  it('keeps OpenClaw defaults when an OpenAI embedding key exists', async () => {
    await writeOpenClawJson({ gateway: { auth: { mode: 'token', token: 'old' } } });
    await writeAgentAuthProfiles('main', {
      version: 1,
      profiles: {
        'openai:default': {
          type: 'api_key',
          provider: 'openai',
          key: 'sk-openai-test',
        },
      },
      order: { openai: ['openai:default'] },
    });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    const defaults = ((config.agents as Record<string, unknown>).defaults as Record<string, unknown>);
    expect(config.memory).toBeUndefined();
    expect(defaults.memorySearch).toBeUndefined();
    expect(setSettingMock).toHaveBeenCalledWith('memorySearchFtsMigrationVersion', 1);
  });

  it('migrates the exact legacy disabled memory-search default once', async () => {
    await writeOpenClawJson({
      gateway: { auth: { mode: 'token', token: 'old' } },
      agents: { defaults: { memorySearch: { enabled: false } } },
    });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    const defaults = ((config.agents as Record<string, unknown>).defaults as Record<string, unknown>);
    expect(config.memory).toEqual({ search: { enabled: true, provider: 'none' } });
    expect(defaults).not.toHaveProperty('memorySearch');
    expect(setSettingMock).toHaveBeenCalledWith('memorySearchFtsMigrationVersion', 1);
  });

  it('respects an explicit memory-search opt-out after the migration completed', async () => {
    getSettingMock.mockImplementation(async (key: string) => {
      if (key === 'gatewayPort') return 18789;
      if (key === 'memorySearchFtsMigrationVersion') return 1;
      return undefined;
    });
    await writeOpenClawJson({
      gateway: { auth: { mode: 'token', token: 'old' } },
      agents: { defaults: { memorySearch: { enabled: false } } },
    });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    const defaults = ((config.agents as Record<string, unknown>).defaults as Record<string, unknown>);
    expect(defaults.memorySearch).toEqual({ enabled: false });
    expect(setSettingMock).not.toHaveBeenCalled();
  });

  it('does not infer missing contextWindow on custom provider model rows', async () => {
    await writeOpenClawJson({
      gateway: { auth: { mode: 'token', token: 'old' } },
      models: {
        providers: {
          'custom-enterpri': {
            baseUrl: 'https://example.com/v1',
            api: 'openai-completions',
            models: [
              { id: 'gpt-5.5', name: 'gpt-5.5', input: ['text', 'image'] },
              { id: 'private-x', name: 'private-x', input: ['text'], contextTokens: 32000 },
            ],
          },
          'custom-explicit': {
            baseUrl: 'https://example.net/v1',
            api: 'openai-completions',
            timeoutSeconds: 0,
            models: [{ id: 'private-y', name: 'private-y' }],
          },
          'clawx-openai-image': {
            baseUrl: 'https://images.example.com/v1',
            api: 'openai-completions',
            models: [{ id: 'gpt-image-2', name: 'gpt-image-2' }],
          },
          moonshot: {
            baseUrl: 'https://api.moonshot.cn/v1',
            api: 'openai-completions',
            models: [{ id: 'kimi-k2.6', name: 'Kimi K2.6' }],
          },
        },
      },
    });

    const { batchSyncConfigFields } = await import('@electron/utils/openclaw-auth');
    await batchSyncConfigFields('new-token');

    const config = await readOpenClawJson();
    const providers = (config.models as Record<string, unknown>).providers as Record<string, unknown>;
    const customEntry = providers['custom-enterpri'] as Record<string, unknown>;
    const custom = customEntry.models as Array<Record<string, unknown>>;
    const explicitCustom = providers['custom-explicit'] as Record<string, unknown>;
    const imageEntry = providers['clawx-openai-image'] as Record<string, unknown>;
    const moonshotEntry = providers.moonshot as Record<string, unknown>;
    const moonshot = moonshotEntry.models as Array<Record<string, unknown>>;

    expect(customEntry.timeoutSeconds).toBeUndefined();
    expect(explicitCustom.timeoutSeconds).toBe(0);
    expect(imageEntry.timeoutSeconds).toBeUndefined();
    expect(moonshotEntry.timeoutSeconds).toBeUndefined();
    expect(custom[0]).toEqual(expect.objectContaining({ id: 'gpt-5.5' }));
    expect(custom[0].contextWindow).toBeUndefined();
    // Rows with explicit contextTokens are user-owned — leave untouched.
    expect(custom[1].contextWindow).toBeUndefined();
    expect(custom[1].contextTokens).toBe(32000);
    // Non custom-* providers own their metadata — never backfilled.
    expect(moonshot[0].contextWindow).toBeUndefined();
  });
});
