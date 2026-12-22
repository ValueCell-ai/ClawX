// @vitest-environment node
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { registerOpenClawConfigCoordinator, resetOpenClawConfigCoordinatorForTests } from '@electron/gateway/config-delivery';
import { rejectPendingGatewayRequest, resolvePendingGatewayRequest, type PendingGatewayRequest } from '@electron/gateway/request-store';
import { connectGatewaySocket } from '@electron/gateway/ws-client';
import { createAgent, deleteAgentConfig, saveAgentInstructions, updateAgentModel } from '@electron/utils/agent-config';
import { loadOrCreateDeviceIdentity } from '@electron/utils/device-identity';

vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => process.env.OPENCLAW_STATE_DIR } }));

// Explicit integration profile. The ordinary component suite never launches another Gateway.
it.runIf(process.env.CLAWX_TEST_AGENT_GATEWAY === '1')('retires a native agent without reusing its files or removing accounts', async () => {
  const home = await mkdtemp(join(process.platform === 'win32' ? homedir() : tmpdir(), 'clawx-lifecycle-'));
  const state = join(home, '.openclaw');
  const configPath = join(state, 'openclaw.json');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|PATHEXT|SystemRoot|WINDIR|COMSPEC|SystemDrive|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS)$/i.test(key)));
  Object.assign(env, {
    HOME: home, USERPROFILE: home, OPENCLAW_HOME: home, OPENCLAW_STATE_DIR: state, OPENCLAW_CONFIG_PATH: configPath,
    TEMP: home, TMP: home, TMPDIR: home, APPDATA: home, LOCALAPPDATA: home, OPENCLAW_NO_RESPAWN: '1',
    OPENCLAW_SKIP_CHANNELS: '1', OPENCLAW_DISABLE_BONJOUR: '1', OPENCLAW_EXEC_SHELL_SNAPSHOT: '0', CI: '1',
  });
  vi.stubEnv('OPENCLAW_STATE_DIR', state);
  vi.stubEnv('OPENCLAW_CONFIG_PATH', configPath);
  try {
    await mkdir(state, { mode: 0o700 });
    const server = createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as { port: number }).port;
    await new Promise<void>(done => server.close(() => done()));
    const token = randomUUID();
    const fallback = ['fixture/backup'];
    await writeFile(configPath, JSON.stringify({
      gateway: { mode: 'local', port, bind: 'loopback', auth: { mode: 'token', token }, controlUi: { enabled: false } },
      update: { checkOnStart: false, auto: { enabled: false } }, plugins: { enabled: false },
      models: { catalogRefresh: { enabled: false }, providers: { fixture: {
        baseUrl: 'http://127.0.0.1:1/v1', api: 'openai-completions', apiKey: 'fixture',
        models: ['a', 'b', 'backup'].map(id => ({ id, name: id, input: ['text'], contextWindow: 128000, maxTokens: 4096 })),
      } } },
      agents: { defaults: { workspace: join(state, 'workspace'), model: { primary: 'fixture/a', fallbacks: fallback } }, entries: { main: {} } },
    }), { mode: 0o600 });

    const gateway = fork(resolve('tests/fixtures/openclaw-061-cron-gateway.mjs'),
      [resolve('node_modules/openclaw/openclaw.mjs'), String(port), token],
      { cwd: home, env, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], execArgv: [] });
    gateway.stderr?.resume();
    const exited = once(gateway, 'exit');
    let socket: Awaited<ReturnType<typeof connectGatewaySocket>> | undefined;
    try {
      // The WebSocket starts accepting connections before authenticated RPC is ready.
      await expect.poll(async () => {
        const response = await fetch('http://127.0.0.1:' + port + '/readyz', { signal: AbortSignal.timeout(2000) }).catch(() => null);
        return response?.ok;
      }, { timeout: 120_000, interval: 250 }).toBe(true);
      const pending = new Map<string, PendingGatewayRequest>();
      socket = await connectGatewaySocket({
        port, deviceIdentity: await loadOrCreateDeviceIdentity(join(home, 'device.json')), platform: process.platform,
        pendingRequests: pending, getToken: async () => token, onHandshakeComplete() {}, onCloseAfterHandshake() {},
        onMessage(message) {
          const frame = message as { type: string; id: string; error?: { message: string }; payload: unknown };
          if (frame.type !== 'res') return;
          if (frame.error) rejectPendingGatewayRequest(pending, frame.id, new Error(frame.error.message));
          else resolvePendingGatewayRequest(pending, frame.id, frame.payload);
        },
      });
      const rpc = <T>(method: string, params?: unknown, timeoutMs = 30_000) => new Promise<T>((accept, reject) => {
        const id = randomUUID();
        const timeout = setTimeout(() => rejectPendingGatewayRequest(pending, id, new Error(method + ' timed out')), timeoutMs);
        pending.set(id, { resolve: value => accept(value as T), reject, timeout });
        socket!.send(JSON.stringify({ type: 'req', id, method, params }));
      });
      registerOpenClawConfigCoordinator({ rpc, getStatus: () => ({ state: 'running', gatewayReady: true, port }) });
      const create = async (instructions: string) => {
        const result = await createAgent('研究搭档', { modelRef: 'fixture/a', instructions, inheritWorkspace: true });
        expect(result.initializationIncomplete).toBe(false);
        if (!('agents' in result)) throw new Error('Missing native roster');
        return result.agents.find(agent => agent.name === '研究搭档')!;
      };
      const agent = await create('first');
      expect(await readFile(join(agent.workspace, 'AGENTS.md'), 'utf8')).toContain('<!-- clawx:begin -->');
      expect(await saveAgentInstructions(agent.id, 'first\n', 'keep')).toEqual({ conflict: false });
      await updateAgentModel(agent.id, 'fixture/b');
      const config = JSON.parse(await readFile(configPath, 'utf8'));
      expect(config.agents.entries[agent.id].model).toEqual({ primary: 'fixture/b', fallbacks: fallback });
      const { hash } = await rpc<{ hash: string }>('config.get', {});
      const account = { enabled: false, botToken: 'synthetic-account-key' };
      await rpc('config.patch', { baseHash: hash, raw: JSON.stringify({
        channels: { telegram: { enabled: false, accounts: { [agent.id]: account } } },
        bindings: [{ agentId: agent.id, match: { channel: 'telegram', accountId: agent.id } }],
      }) });
      const job = await rpc<{ id: string }>('cron.add', {
        name: 'inactive', agentId: agent.id, enabled: false, schedule: { kind: 'every', everyMs: 600000 },
        sessionTarget: 'isolated', payload: { kind: 'agentTurn', message: 'never run' }, delivery: { mode: 'none' },
      });
      const jobs = async () => (await rpc<{ jobs: { id: string }[] }>('cron.list', { includeDisabled: true })).jobs.map(j => j.id);
      expect(await jobs()).toContain(job.id);
      expect(await deleteAgentConfig(agent.id)).toMatchObject({ agents: [{ id: 'main' }], cleanupPending: false });
      expect(await jobs()).not.toContain(job.id);
      const retired = JSON.parse(await readFile(configPath, 'utf8'));
      expect(retired.channels.telegram.accounts[agent.id]).toMatchObject(account);
      expect(retired.bindings ?? []).toEqual([]);
      const next = await create('fresh');
      expect(next.id).not.toBe(agent.id);
      expect(next.workspace).not.toBe(agent.workspace);
      expect(await readFile(join(next.workspace, 'SOUL.md'), 'utf8')).toBe('fresh\n');
      expect(await readFile(join(agent.workspace, 'SOUL.md'), 'utf8')).toBe('keep');
    } finally {
      socket?.close();
      if (gateway.connected) gateway.send('stop');
      const timer = setTimeout(() => gateway.kill('SIGKILL'), 15_000);
      try { await exited; } finally { clearTimeout(timer); }
    }
  } finally {
    resetOpenClawConfigCoordinatorForTests();
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  }
}, 240_000);
