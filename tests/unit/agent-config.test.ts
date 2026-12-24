// @vitest-environment node

import { access, mkdir, readFile, rm, writeFile } from 'fs/promises';
import { join, resolve } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { testHome, testUserData } = await vi.hoisted(async () => {
  const os = await vi.importActual<typeof import('os')>('os');
  const path = await vi.importActual<typeof import('path')>('path');
  const suffix = Math.random().toString(36).slice(2);
  return {
    testHome: path.join(os.tmpdir(), `clawx-agent-config-${suffix}`),
    testUserData: path.join(os.tmpdir(), `clawx-agent-config-user-data-${suffix}`),
  };
});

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

async function writeOpenClawJson(config: unknown): Promise<void> {
  const openclawDir = join(testHome, '.openclaw');
  await mkdir(openclawDir, { recursive: true });
  await writeFile(join(openclawDir, 'openclaw.json'), JSON.stringify(config, null, 2), 'utf8');
}

async function readOpenClawJson(): Promise<Record<string, unknown>> {
  const content = await readFile(join(testHome, '.openclaw', 'openclaw.json'), 'utf8');
  return JSON.parse(content) as Record<string, unknown>;
}

describe('agent config lifecycle', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.restoreAllMocks();
    vi.stubEnv('HOME', testHome);
    vi.stubEnv('USERPROFILE', testHome);
    vi.stubEnv('OPENCLAW_HOME', testHome);
    vi.stubEnv('OPENCLAW_STATE_DIR', '');
    vi.stubEnv('OPENCLAW_WORKSPACE_DIR', '');
    vi.stubEnv('OPENCLAW_PROFILE', '');
    await rm(testHome, { recursive: true, force: true });
    await rm(testUserData, { recursive: true, force: true });
  });

  afterEach(() => vi.unstubAllEnvs());

  async function useGateway(config: Record<string, unknown>, handle?: (method: string, params: Record<string, string>) => unknown) {
    const { registerOpenClawConfigCoordinator } = await import('@electron/gateway/config-delivery');
    const rpc = vi.fn(async (method: string, params: Record<string, string>) => {
      if (method === 'config.get') return { hash: 'version', config };
      if (handle) return handle(method, params);
      throw new Error('Unexpected request: ' + method);
    });
    registerOpenClawConfigCoordinator({ rpc, getStatus: () => ({ state: 'running', gatewayReady: true }) } as never);
    return rpc;
  }

  it('allows offline reads without pruning models and rejects every assistant write', async () => {
    const config = { agents: { entries: { main: {}, other: { model: 'custom-abcdef01/old' } } } };
    await writeOpenClawJson(config);
    const api = await import('@electron/utils/agent-config');
    const snapshot = await api.listAgentsSnapshot();
    expect(snapshot.agents.find(agent => agent.id === 'other')?.modelRef).toBe('custom-abcdef01/old');
    for (const call of [
      () => api.createAgent('Writer'),
      () => api.updateAgentName('other', 'Rename'),
      () => api.updateAgentModel('other', 'a/b'),
      () => api.saveAgentInstructions('other', 'old', 'new'),
      () => api.deleteAgentConfig('other'),
    ]) await expect(call()).rejects.toThrow('Gateway is not ready');
    expect(await readOpenClawJson()).toEqual(config);
  });

  it('uses the live roster for reads and sends only the display name on rename', async () => {
    await writeOpenClawJson({ localOnly: true });
    const config = { agents: { entries: { main: {}, other: { name: 'Other', model: { primary: 'b/main', fallbacks: [] } } } } };
    const rpc = await useGateway(config, (method, params) => {
      expect(method).toBe('agents.update');
      config.agents.entries.other.name = params.name;
      return { ok: true, agentId: 'other' };
    });
    const { listAgentsSnapshot, updateAgentName } = await import('@electron/utils/agent-config');
    expect((await listAgentsSnapshot()).agents.map(a => a.id)).toContain('other');
    const result = await updateAgentName('other', '研究搭档');
    expect(rpc).toHaveBeenCalledWith('agents.update', { agentId: 'other', name: '研究搭档' }, undefined);
    expect(result).toMatchObject({ agents: expect.arrayContaining([expect.objectContaining({ name: '研究搭档' })]) });
    expect(await readOpenClawJson()).toEqual({ localOnly: true });
  });

  it.each([[], ['legacy-alias', 'missing/backup']].map(fallbacks => ({ fallbacks })))(
    'protects the explicit fallback policy $fallbacks with a versioned model-only patch',
    async ({ fallbacks }) => {
      const config = { agents: {
        defaults: { model: { primary: 'a/main', fallbacks: ['a/backup'] } },
        entries: { main: { model: { primary: 'b/main', fallbacks } } },
      } };
      const rpc = await useGateway(config, () => ({ ok: true }));
      const { updateAgentModel } = await import('@electron/utils/agent-config');
      await updateAgentModel('main', 'b/new');
      const patch = rpc.mock.calls.find(([method]) => method === 'config.patch')![1];
      expect(patch.baseHash).toBe('version');
      expect(JSON.parse(patch.raw)).toEqual({ agents: { entries: { main: { model: { primary: 'b/new', fallbacks } } } } });
      expect(rpc.mock.calls.map(([method]) => method)).toEqual(['config.get', 'config.patch', 'config.get']);
    },
  );

  it('preserves inherited fallbacks and never retries a stale model patch', async () => {
    const rpc = await useGateway({ agents: { defaults: { model: { primary: 'a/main', fallbacks: ['a/backup'] } }, entries: { main: {} } } },
      () => { throw new Error('config changed'); });
    const { updateAgentModel } = await import('@electron/utils/agent-config');
    await expect(updateAgentModel('main', 'b/new')).rejects.toThrow('config changed');
    expect(rpc.mock.calls.map(([method]) => method)).toEqual(['config.get', 'config.patch']);
    expect(JSON.parse(rpc.mock.calls[1][1].raw)).toMatchObject({ agents: { entries: { main: { model: { fallbacks: ['a/backup'] } } } } });
  });

  it('selects and clears a scalar override through the native API and refreshes the effective context', async () => {
    const coder: { model?: string } = { model: 'a/strict' };
    const config = { agents: { defaults: { model: { primary: 'openai/gpt-5.6-sol', fallbacks: ['a/backup'] } }, entries: { main: {}, coder } },
      models: { providers: { deepseek: { models: [{ id: 'deepseek-chat', contextWindow: 400_000 }] },
        openai: { api: 'openai-chatgpt-responses', models: [{ id: 'gpt-5.6-sol', contextWindow: 1_050_000 }] } } } };
    const rpc = await useGateway(config, (method, params) => {
      expect(method).toBe('agents.update');
      if (params.model === null) delete coder.model;
      else coder.model = params.model;
      return { ok: true, agentId: 'coder' };
    });
    const { updateAgentModel } = await import('@electron/utils/agent-config');
    const selected = await updateAgentModel('coder', 'deepseek/deepseek-chat');
    expect(selected).toMatchObject({ agents: expect.arrayContaining([expect.objectContaining({ id: 'coder', contextWindow: 400_000 })]) });
    const inherited = await updateAgentModel('coder', null);
    expect(inherited).toMatchObject({ agents: expect.arrayContaining([expect.objectContaining({ id: 'coder', inheritedModel: true, contextWindow: 272_000 })]) });
    expect(rpc).toHaveBeenCalledWith('agents.update', { agentId: 'coder', model: null }, undefined);
  });

  it('creates distinct identities for duplicate Unicode names and only copies allowed documents', async () => {
    const entries: Record<string, { name?: string; model?: string }> = { main: {} };
    const workspaces = new Map<string, string>();
    const rpc = await useGateway({ agents: { entries } }, (method, params) => {
      switch (method) {
        case 'agents.create':
          workspaces.set(params.name, params.workspace);
          entries[params.name] = { model: params.model };
          return { ok: true, agentId: params.name, workspace: params.workspace };
        case 'agents.update':
          entries[params.agentId].name = params.name;
          return { ok: true, agentId: params.agentId };
        case 'agents.files.get':
          return { workspace: workspaces.get(params.agentId), file: { content: 'source', hash: 'revision' } };
        case 'agents.files.set': return { ok: true };
        default: throw new Error(method);
      }
    });
    const { createAgent } = await import('@electron/utils/agent-config');
    for (let i = 0; i < 2; i++) {
      const result = await createAgent('研究搭档', { inheritWorkspace: true, modelRef: 'a/model', instructions: 'Own' });
      expect(result.initializationIncomplete).toBe(false);
    }
    expect(new Set(workspaces.values()).size).toBe(2);
    for (const id of workspaces.keys()) {
      expect(entries[id]).toEqual({ name: '研究搭档', model: 'a/model' });
      expect(rpc).toHaveBeenCalledWith('agents.files.set', {
        agentId: id, name: 'SOUL.md', content: 'Own\n', expectedHash: 'revision',
      }, undefined);
    }
    expect(rpc.mock.calls.filter(([method, params]) => method === 'agents.files.get' && params.agentId === 'main')
      .map(([, params]) => params.name)).toEqual(['AGENTS.md', 'USER.md', 'AGENTS.md', 'USER.md']);
  });

  it('reconciles a lost create acknowledgement without issuing another write', async () => {
    const entries: Record<string, object> = { main: {} };
    const rpc = await useGateway({ agents: { entries } }, (method, params) => {
      if (method === 'agents.list') return { agents: Object.keys(entries).map(id => ({ id })) };
      entries[params.name] = {};
      throw new Error('RPC timeout');
    });
    const { createAgent } = await import('@electron/utils/agent-config');
    expect(await createAgent('Writer')).toMatchObject({ initializationIncomplete: true });
    expect(rpc.mock.calls.map(([method]) => method)).toEqual(['config.get', 'agents.create', 'agents.list', 'config.get']);
  });

  it('reports committed creation on initialization failure without rollback or a duplicate create', async () => {
    const rpc = await useGateway({ agents: { entries: { main: {} } } }, (method, params) => {
      if (method === 'agents.create') return { ok: true, agentId: params.name, workspace: params.workspace };
      throw new Error('lost connection');
    });
    const { createAgent } = await import('@electron/utils/agent-config');
    expect(await createAgent('Writer')).toMatchObject({ initializationIncomplete: true });
    expect(rpc.mock.calls.map(([method]) => method)).toEqual(['config.get', 'agents.create', 'agents.update', 'config.get']);
  });

  it('checks the current SOUL.md and guards the actual write with its native revision', async () => {
    const rpc = await useGateway({}, method => method === 'agents.files.get'
      ? { file: { content: 'latest', hash: 'revision' } } : { ok: true });
    const { saveAgentInstructions } = await import('@electron/utils/agent-config');
    await expect(saveAgentInstructions('main', 'previous', 'draft')).resolves.toEqual({ conflict: true, content: 'latest' });
    expect(rpc).toHaveBeenCalledTimes(1);
    await saveAgentInstructions('main', 'latest', 'draft');
    expect(rpc).toHaveBeenLastCalledWith('agents.files.set', {
      agentId: 'main', name: 'SOUL.md', content: 'draft', expectedHash: 'revision',
    }, undefined);
  });

  it.each(['success', 'pending', 'rejected', 'ambiguous'])('leaves all files and channel accounts to OpenClaw on deletion (%s)', async mode => {
    const workspace = join(testHome, '.openclaw/workspace-research');
    const config = {
      agents: { entries: { main: {}, research: { workspace } } as Record<string, object> },
      channels: { telegram: { accounts: { research: { botToken: 'keep' } } } },
      bindings: [{ agentId: 'research', match: { channel: 'telegram', accountId: 'research' } }],
    };
    await writeOpenClawJson(config);
    await mkdir(workspace, { recursive: true });
    await writeFile(join(workspace, 'keep.txt'), 'important');
    const rpc = await useGateway(config, (method, params) => {
      if (method === 'agents.list' && mode !== 'ambiguous') return { agents: Object.keys(config.agents.entries).map(id => ({ id })) };
      if (method !== 'agents.delete') throw new Error('Disconnected');
      if (mode === 'rejected' || mode === 'ambiguous') throw new Error('Not confirmed');
      delete config.agents.entries.research;
      config.bindings = [];
      if (mode === 'pending') throw new Error('Cleanup pending');
      return { ok: true, agentId: params.agentId };
    });
    const { deleteAgentConfig } = await import('@electron/utils/agent-config');
    const deletion = deleteAgentConfig('research');
    if (mode === 'rejected' || mode === 'ambiguous') await expect(deletion).rejects.toThrow('Not confirmed');
    else await expect(deletion).resolves.toMatchObject({ agents: [{ id: 'main' }], cleanupPending: mode === 'pending' });
    expect(rpc).toHaveBeenCalledWith('agents.delete', { agentId: 'research', deleteFiles: false }, 60_000);
    expect(rpc.mock.calls.filter(([method]) => method === 'agents.delete')).toHaveLength(1);
    expect(rpc.mock.calls.every(([method]) => ['agents.delete', 'agents.list', 'config.get'].includes(method))).toBe(true);
    expect(await readFile(join(workspace, 'keep.txt'), 'utf8')).toBe('important');
    expect((await readOpenClawJson()).channels).toEqual(config.channels);
  });

  it.each([
    { label: 'implicit first agent', list: [{ id: 'main' }, { id: 'coder' }], defaults: {}, owner: 'main' },
    { label: 'marked main', list: [{ id: 'coder' }, { id: 'main', default: true }], defaults: {}, owner: 'main' },
    { label: 'named default with a base', list: [{ id: 'main' }, { id: 'research', default: true }], defaults: { workspace: '~/工程 Alpha' }, owner: 'research' },
  ])('preserves all effective workspaces for $label and migrates only once', async ({ list, defaults, owner }) => {
    const { migrateLegacyAgentRosterInConfig, listAgentsSnapshotFromConfig } = await import('@electron/utils/agent-config');
    const config = { agents: { defaults, list }, tools: { allow: ['read'] } };
    const before = await listAgentsSnapshotFromConfig(config, []);
    expect(migrateLegacyAgentRosterInConfig(config)).toBe(true);
    const after = await listAgentsSnapshotFromConfig(config, []);
    expect(after.agents.map(({ id, workspace }) => [id, workspace])).toEqual(before.agents.map(({ id, workspace }) => [id, workspace]));
    expect(after.agents.find(({ id }) => id === owner)?.workspace).toBe(resolve(testHome, defaults.workspace ? '工程 Alpha' : '.openclaw/workspace'));
    expect(config.tools).toEqual({ allow: ['read'] });
    const migrated = structuredClone(config);
    expect(migrateLegacyAgentRosterInConfig(config)).toBe(false);
    expect(config).toEqual(migrated);
  });

  it('preserves explicit external paths and default owner roles', async () => {
    const { migrateLegacyAgentRosterInConfig } = await import('@electron/utils/agent-config');
    const config: Record<string, unknown> = { agents: { list: [
      { id: 'main', workspace: '~/External Project' },
      { id: 'research', default: true },
    ] }, channels: { telegram: { enabled: true } } };
    expect(migrateLegacyAgentRosterInConfig(config)).toBe(true);
    expect(config.agents).toMatchObject({
      defaults: { systemAgent: { agentId: 'research' }, authInheritance: { agentId: 'research' } },
      entries: { main: { workspace: '~/External Project' }, research: { workspace: resolve(testHome, '.openclaw/workspace') } },
    });
    expect(config.bindings).toContainEqual({ agentId: 'research', match: { channel: 'telegram', accountId: '*' } });
  });

  it.each([
    { list: [{ id: 'main' }, { id: 'MAIN' }] },
    { list: [{ id: 'main', default: true }, { id: 'coder', default: true }] },
    { list: [{ id: 'main', default: 'true' }] },
    { list: [{ id: 'main' }], entries: { coder: {} } },
    { list: [{ id: 'a b' }, { id: 'a-b' }] },
    { list: [{ id: 'main' }], ownership: 'explicit' },
  ])('leaves ambiguous roster shapes unchanged for Doctor: %j', async (agents) => {
    const { migrateLegacyAgentRosterInConfig } = await import('@electron/utils/agent-config');
    const config = { agents };
    const before = structuredClone(config);
    expect(migrateLegacyAgentRosterInConfig(config)).toBe(false);
    expect(config).toEqual(before);
  });

  it('lists configured agent ids from openclaw.json', async () => {
    await writeOpenClawJson({
      agents: {
        list: [
          { id: 'main', name: 'Main', default: true },
          { id: 'test3', name: 'test3' },
        ],
      },
    });

    const { listConfiguredAgentIds } = await import('@electron/utils/agent-config');

    await expect(listConfiguredAgentIds()).resolves.toEqual(['main', 'test3']);
  });

  it('does not migrate ambiguous legacy rosters with duplicate ids', async () => {
    const { migrateLegacyAgentRosterInConfig } = await import('@electron/utils/agent-config');
    const config = {
      agents: {
        list: [
          { id: 'main', name: 'First' },
          { id: 'main', name: 'Second' },
        ],
      },
    };

    expect(migrateLegacyAgentRosterInConfig(config)).toBe(false);
    expect(config.agents.list).toHaveLength(2);
    expect(config.agents).not.toHaveProperty('entries');
  });

  it('falls back to the implicit main agent when no list exists', async () => {
    await writeOpenClawJson({});

    const { listConfiguredAgentIds } = await import('@electron/utils/agent-config');

    await expect(listConfiguredAgentIds()).resolves.toEqual(['main']);
  });

  it.each([
    { agents: { entries: { research: {} } }, owner: 'research' },
    { agents: { list: [{ id: 'writer' }, { id: 'research', default: true }] }, owner: 'research' },
    { agents: { ownership: 'explicit', entries: { writer: {}, research: {} }, defaults: { systemAgent: { agentId: 'missing' } } }, owner: undefined },
  ])('recognizes only a sole or declared owner in $agents', async ({ agents, owner }) => {
    const { listAgentsSnapshotFromConfig } = await import('@electron/utils/agent-config');
    const snapshot = await listAgentsSnapshotFromConfig({ agents }, []);
    expect(snapshot.selectionRequired).toBe(!owner);
    expect(snapshot.agents.find(agent => agent.isDefault)?.id).toBe(owner);
  });

  it('reads a keyed OpenClaw 2026.10 roster and its system agent as the default', async () => {
    await writeOpenClawJson({
      agents: {
        ownership: 'explicit',
        defaults: { systemAgent: { agentId: 'main' } },
        entries: {
          coder: { name: 'Coder' },
          main: { name: 'Main' },
        },
      },
    });

    const { listAgentsSnapshot, listConfiguredAgentIds } = await import('@electron/utils/agent-config');

    await expect(listConfiguredAgentIds()).resolves.toEqual(['coder', 'main']);
    const snapshot = await listAgentsSnapshot();
    expect(snapshot.defaultAgentId).toBe('main');
    expect(snapshot.selectionRequired).toBe(false);
    expect(snapshot.agents.map((agent) => [agent.id, agent.isDefault])).toEqual([
      ['coder', false],
      ['main', true],
    ]);
  });

  it('includes canonical per-agent main session keys in the snapshot', async () => {
    await writeOpenClawJson({
      session: {
        mainKey: 'desk',
      },
      agents: {
        list: [
          { id: 'main', name: 'Main', default: true },
          { id: 'research', name: 'Research' },
        ],
      },
    });

    const { listAgentsSnapshot } = await import('@electron/utils/agent-config');

    const snapshot = await listAgentsSnapshot();
    expect(snapshot.agents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'main',
          mainSessionKey: 'agent:main:desk',
        }),
        expect.objectContaining({
          id: 'research',
          mainSessionKey: 'agent:research:desk',
        }),
      ]),
    );
  });

  it.each(['authInheritance', 'sessionStore'])('refuses to delete an Agent that owns shared %s data', async (role) => {
    const config = { agents: {
      ownership: 'explicit', defaults: { [role]: { agentId: 'research' }, systemAgent: { agentId: 'main' } },
      entries: { main: {}, research: {} },
    } };
    await writeOpenClawJson(config);
    await useGateway(config);
    const runtimeDir = resolve(testHome, '.openclaw/agents/research/agent');
    await mkdir(runtimeDir, { recursive: true });
    await writeFile(join(runtimeDir, 'keep.txt'), 'Shared data');
    const { deleteAgentConfig } = await import('@electron/utils/agent-config');
    await expect(deleteAgentConfig('research')).rejects.toThrow(`owns agents.defaults.${role}`);
    expect(await readOpenClawJson()).toEqual(config);
    await expect(readFile(join(runtimeDir, 'keep.txt'), 'utf8')).resolves.toBe('Shared data');
  });

  it('exposes effective and override model refs in the snapshot', async () => {
    await writeOpenClawJson({
      agents: {
        defaults: {
          model: {
            primary: 'moonshot/kimi-k2.6',
          },
        },
        list: [
          { id: 'main', name: 'Main', default: true },
          { id: 'coder', name: 'Coder', model: { primary: 'ark/ark-code-latest' } },
        ],
      },
    });

    const { listAgentsSnapshot } = await import('@electron/utils/agent-config');
    const snapshot = await listAgentsSnapshot();
    const main = snapshot.agents.find((agent) => agent.id === 'main');
    const coder = snapshot.agents.find((agent) => agent.id === 'coder');

    expect(snapshot.defaultModelRef).toBe('moonshot/kimi-k2.6');
    expect(main).toMatchObject({
      modelRef: 'moonshot/kimi-k2.6',
      overrideModelRef: null,
      inheritedModel: true,
      modelDisplay: 'kimi-k2.6',
    });
    expect(coder).toMatchObject({
      modelRef: 'ark/ark-code-latest',
      overrideModelRef: 'ark/ark-code-latest',
      inheritedModel: false,
      modelDisplay: 'ark-code-latest',
    });
  });

  it('rejects invalid model ref formats when updating agent model', async () => {
    await writeOpenClawJson({
      agents: {
        list: [{ id: 'main', name: 'Main', default: true }],
      },
    });

    const { updateAgentModel } = await import('@electron/utils/agent-config');

    await expect(updateAgentModel('main', 'invalid-model-ref')).rejects.toThrow(
      'modelRef must be in "provider/model" format',
    );
  });

  it('allows the same agent to bind multiple different channels', async () => {
    await writeOpenClawJson({
      agents: {
        list: [
          { id: 'main', name: 'Main', default: true },
        ],
      },
      channels: {
        feishu: { enabled: true },
        telegram: { enabled: true },
      },
    });

    const { assignChannelAccountToAgent, listAgentsSnapshot } = await import('@electron/utils/agent-config');

    await assignChannelAccountToAgent('main', 'feishu', 'default');
    await assignChannelAccountToAgent('main', 'telegram', 'default');

    const snapshot = await listAgentsSnapshot();
    expect(snapshot.channelAccountOwners['feishu:default']).toBe('main');
    expect(snapshot.channelAccountOwners['telegram:default']).toBe('main');
  });

  it('keeps sibling account bindings for the same agent and channel', async () => {
    await writeOpenClawJson({
      agents: {
        list: [
          { id: 'main', name: 'Main', default: true },
        ],
      },
      channels: {
        feishu: {
          enabled: true,
          defaultAccount: 'default',
          accounts: {
            default: { enabled: true, appId: 'main-app' },
            alt: { enabled: true, appId: 'alt-app' },
          },
        },
      },
    });

    const { assignChannelAccountToAgent, listAgentsSnapshot } = await import('@electron/utils/agent-config');

    await assignChannelAccountToAgent('main', 'feishu', 'default');
    await assignChannelAccountToAgent('main', 'feishu', 'alt');

    const snapshot = await listAgentsSnapshot();
    expect(snapshot.channelAccountOwners['feishu:default']).toBe('main');
    expect(snapshot.channelAccountOwners['feishu:alt']).toBe('main');
  });

  it('uses a legacy channel binding for the default account alongside an explicit sibling account', async () => {
    await writeOpenClawJson({
      agents: {
        list: [
          { id: 'main', name: 'Main', default: true },
          { id: 'research', name: 'Research' },
        ],
      },
      channels: {
        feishu: {
          enabled: true,
          defaultAccount: 'default',
          accounts: {
            default: { enabled: true, appId: 'main-app' },
            alt: { enabled: true, appId: 'alt-app' },
          },
        },
      },
      bindings: [
        { agentId: 'main', match: { channel: 'feishu' } },
        { agentId: 'research', match: { channel: 'feishu', accountId: 'alt' } },
      ],
    });

    const { listAgentsSnapshot } = await import('@electron/utils/agent-config');

    const snapshot = await listAgentsSnapshot();
    expect(snapshot.channelAccountOwners['feishu:default']).toBe('main');
    expect(snapshot.channelAccountOwners['feishu:alt']).toBe('research');
  });

  it('atomically migrates a legacy binding while assigning a scoped sibling account', async () => {
    await writeOpenClawJson({
      agents: {
        list: [
          { id: 'main', name: 'Main', default: true },
          { id: 'alt', name: 'Alt' },
        ],
      },
      bindings: [
        { agentId: 'main', match: { channel: 'feishu' } },
      ],
    });
    const { ensureScopedChannelBinding } = await import('@electron/utils/agent-config');

    await ensureScopedChannelBinding('feishu', 'alt');

    const config = await readOpenClawJson();
    expect(config.bindings).toEqual([
      { agentId: 'main', match: { channel: 'feishu', accountId: 'default' } },
      { agentId: 'alt', match: { channel: 'feishu', accountId: 'alt' } },
    ]);
  });

  it('preserves original agentId casing when persisting bindings', async () => {
    await writeOpenClawJson({
      agents: {
        list: [
          { id: 'MainAgent', name: 'Main Agent', default: true },
        ],
      },
      channels: {
        feishu: {
          enabled: true,
          accounts: {
            default: { enabled: true, appId: 'main-app' },
          },
        },
      },
    });

    const { assignChannelAccountToAgent } = await import('@electron/utils/agent-config');

    await assignChannelAccountToAgent('MainAgent', 'feishu', 'default');

    const config = await readOpenClawJson();
    expect(config.bindings).toEqual([
      {
        agentId: 'MainAgent',
        match: { channel: 'feishu', accountId: 'default' },
      },
    ]);
  });

  it('keeps a single owner for the same channel account', async () => {
    await writeOpenClawJson({
      agents: {
        list: [
          { id: 'main', name: 'Main', default: true },
          { id: 'test2', name: 'test2' },
        ],
      },
      channels: {
        feishu: {
          enabled: true,
          accounts: {
            default: { enabled: true, appId: 'main-app' },
          },
        },
      },
    });

    const { assignChannelAccountToAgent, listAgentsSnapshot } = await import('@electron/utils/agent-config');

    await assignChannelAccountToAgent('main', 'feishu', 'default');
    await assignChannelAccountToAgent('test2', 'feishu', 'default');

    const snapshot = await listAgentsSnapshot();
    expect(snapshot.channelAccountOwners['feishu:default']).toBe('test2');
  });

  it('can clear one channel account binding without affecting another channel on the same agent', async () => {
    await writeOpenClawJson({
      agents: {
        list: [
          { id: 'main', name: 'Main', default: true },
        ],
      },
      channels: {
        feishu: { enabled: true },
        telegram: { enabled: true },
      },
    });

    const { assignChannelAccountToAgent, clearChannelBinding, listAgentsSnapshot } = await import('@electron/utils/agent-config');

    await assignChannelAccountToAgent('main', 'feishu', 'default');
    await assignChannelAccountToAgent('main', 'telegram', 'default');
    await clearChannelBinding('feishu', 'default');

    const snapshot = await listAgentsSnapshot();
    expect(snapshot.channelAccountOwners['feishu:default']).toBeUndefined();
    expect(snapshot.channelAccountOwners['telegram:default']).toBe('main');
  });

  it('rejects an invalid creation model before writing config or provisioning files', async () => {
    await writeOpenClawJson({ agents: { defaults: { model: 'openai/old-model' } } });
    const before = await readFile(join(testHome, '.openclaw', 'openclaw.json'), 'utf8');
    const { createAgent } = await import('@electron/utils/agent-config');
    await expect(createAgent('Research', { modelRef: 'invalid' })).rejects.toThrow('provider/model');
    await expect(createAgent('Research', { modelRef: '' })).rejects.toThrow('provider/model');
    expect(await readFile(join(testHome, '.openclaw', 'openclaw.json'), 'utf8')).toBe(before);
    await expect(access(join(testHome, '.openclaw', 'workspace-research'))).rejects.toThrow();
  });

});
