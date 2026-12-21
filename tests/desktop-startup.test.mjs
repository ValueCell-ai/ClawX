import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { runInNewContext } from 'node:vm';
import { GatewayStartupHint, checkBundledPython, pendingAdmissionDelay } from '../electron/gateway/desktop-startup.ts';

test('only managed Windows startup retries pending database admission more quickly', () => {
  assert.deepEqual([0, 129, 130, 399, 400, 500].map(t => pendingAdmissionDelay(t, false, true)),
    [40, 40, 120, 120, undefined, undefined]);
  assert.equal(pendingAdmissionDelay(35, false, false), undefined);
  assert.equal(pendingAdmissionDelay(60000, true, true), 5000);
  assert.equal(pendingAdmissionDelay(60000, true, false), 5000);
});

const signal = { type: 'clawx:gateway:probe' };
test('only the first probe hint interrupts a connection delay', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hint = new GatewayStartupHint();
  let count = 0;
  const first = hint.waitForRetry(500).then(() => count++);
  hint.notify({ type: 'other' });
  hint.notify(null);
  t.mock.timers.tick(200);
  await Promise.resolve();
  assert.equal(hint.initialProbeDelay, undefined);
  assert.equal(count, 0);
  hint.notify(signal);
  await first;
  assert.equal(count, 1);
  assert.equal(hint.initialProbeDelay, 0);
  const second = hint.waitForRetry(1000).then(() => count++);
  hint.notify(signal);
  t.mock.timers.tick(999);
  await Promise.resolve();
  assert.equal(count, 1);
  t.mock.timers.tick(1);
  await second;
  assert.equal(count, 2);
});

test('a notification before the delay removes one wait, leaving future children unaffected', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hint = new GatewayStartupHint();
  hint.notify(signal);
  await hint.waitForRetry(500);
  const fresh = new GatewayStartupHint();
  assert.equal(fresh.initialProbeDelay, undefined);
  const retry = fresh.waitForRetry(500);
  t.mock.timers.tick(500);
  await retry;
  assert.equal(fresh.initialProbeDelay, undefined);
});

test('a missing Python probe binary returns false without installing anything', async () => {
  assert.equal(await checkBundledPython(join(tmpdir(), 'absent-clawx-uv-123.exe')), false);
});

// Load the actual host functions with an isolated platform, Electron and filesystem.
// No real app profile, shell, installed channel or network is involved.
function host(file, names, globals) {
  const source = readFileSync(new URL('../electron/' + file + '.ts', import.meta.url), 'utf8');
  const body = stripTypeScriptTypes(source).replace(/^import [^;]*;/gm, '').replace(/^export /gm, '');
  return runInNewContext(body + '\n({' + names.join(',') + '})', {
    join, dirname, delimiter, pathToFileURL, logger: { debug() {}, warn() {} }, ...globals,
  }, { filename: file });
}

test('only the current packaged Windows child can advance a probe, never database admission', async () => {
  for (const [platform, isPackaged, current, delay, next] of [
    ['win32', true, true, 0, 40], ['win32', true, false, undefined, 40],
    ['win32', false, true, undefined, undefined], ['darwin', true, true, undefined, undefined],
  ]) {
    const probes = [];
    const { GatewayManager } = host('gateway/manager', ['GatewayManager'], {
      process: { platform }, app: { isPackaged }, EventEmitter, GatewayStartupHint, pendingAdmissionDelay,
      Date: { now: () => 25 }, GATEWAY_AGENT_DATABASE_ADMISSION_WAIT_MS: 60_000,
      prepareGatewayLaunchContext() {}, unloadLaunchctlGatewayService() {}, scheduleLocalDeviceAutoApproval() {},
      launchGatewayProcess: () => ({ child: new EventEmitter() }),
      connectGatewaySocket({ onHandshakeComplete }) {
        const socket = new EventEmitter();
        onHandshakeComplete(socket);
        return socket;
      },
      probeAgentDatabaseAdmissions: () => ({ state: 'pending', agentIds: ['x'] }),
    });
    const manager = {
      status: { state: 'starting', port: 1234, gatewayReady: false }, startLock: true,
      diagnosticProcessGeneration: 0, startupTraceCollector: { reset() {} },
      recordDiagnosticStage() {}, assertStartupActive() {}, recordGatewayAlive() {}, startPing() {},
      setStatus(update) { Object.assign(this.status, update); },
      scheduleGatewayReadyFallback: ms => probes.push(ms),
      scheduleGatewayReadyAdmissionCheck: ms => probes.push(ms),
    };
    const api = GatewayManager.prototype;
    await api.startProcess.call(manager, 1);
    const previous = manager.process;
    await api.startProcess.call(manager, 1);
    previous.emit('message', signal);
    if (current) manager.process.emit('message', signal);
    assert.deepEqual(probes, []);
    await api.connect.call(manager, 1234);
    assert.deepEqual(probes, [delay]);
    manager.gatewayReadyAdmissionGate = { connectedAt: 25, startedAt: 0, pendingLogged: true };
    await api.checkGatewayReadyAdmission.call(manager);
    assert.deepEqual(probes, [delay, next]);
    assert.equal(manager.status.gatewayReady, false);
    assert.equal(manager.gatewayAdmissionBlocked, true);
  }
});

test('a Gateway probe can shorten the handshake delay but cannot shorten startup recovery', async () => {
  const delays = [];
  const { runGatewayStartupSequence } = host('gateway/startup-orchestrator', ['runGatewayStartupSequence'], {
    connectGatewayWithStartupRetry: async ({ delay }) => delay(500),
    LifecycleSupersededError: class extends Error {},
    GatewayStartupMigrationRequiredError: class extends Error {},
    GatewayStartupPreparationError: class extends Error {},
    getGatewayStartupFailureReason: () => undefined,
    getGatewayStartupRecoveryAction: () => 'retry',
  });
  let calls = 0;
  await runGatewayStartupSequence({
    port: 1234, assertLifecycle() {}, resetStartupStderrLines() {},
    getStartupStderrLines: () => [], getProcessExitCode: () => null,
    findExistingGateway() {
      if (!calls++) throw new Error('transient');
      return null;
    },
    hasOwnedProcess: () => false, startProcess() {}, waitForReady() {}, onConnectedToManagedGateway() {},
    waitForConnectRetry: ms => delays.push(['connect', ms]),
    delay: ms => delays.push(['recovery', ms]),
  });
  assert.deepEqual(delays, [['recovery', 1000], ['connect', 500]]);
});

test('only the packaged Windows bundled uv probe uses a worker and worker errors fall back', async () => {
  for (const [platform, isPackaged, bundled, fail, expected] of [
    ['win32', true, true, false, ['worker']], ['win32', true, true, true, ['worker', 'direct']],
    ['win32', true, false, false, ['direct']], ['win32', false, true, false, ['direct']],
    ['darwin', true, true, false, ['direct']], ['linux', true, true, false, ['direct']],
  ]) {
    const calls = [];
    const { ensureManagedPython } = host('utils/uv-setup', ['ensureManagedPython'], {
      process: { platform, resourcesPath: 'resources', cwd: () => 'dev' }, app: { isPackaged },
      existsSync: () => bundled, needsWinShell: () => false, promisify,
      execFile(_file, _args, _options, callback) { callback(null); },
      checkBundledPython(bin) {
        assert.equal(bin, join('resources', 'bin', 'uv.exe'));
        calls.push('worker');
        if (fail) throw new Error('worker unavailable');
        return true;
      },
      spawn(_file, args, options) {
        assert.deepEqual([...args], ['python', 'find', '3.12']);
        assert.equal(options.windowsHide, true);
        calls.push('direct');
        const child = new EventEmitter();
        queueMicrotask(() => child.emit('close', 0));
        return child;
      },
    });
    assert.equal((await ensureManagedPython()).success, true);
    assert.deepEqual(calls, expected);
  }
});

const compat = ['--import', pathToFileURL('shim.mjs').href];
function cli(platform, { isPackaged = true, NODE_OPTIONS, bundledNode = true, entry = true } = {}) {
  const calls = [];
  const api = host('utils/openclaw-cli', ['generateCompletionCache', 'getOpenClawEmbeddedForkSpec'], {
    app: { isPackaged, getPath: () => 'desktop', getName: () => 'ClawX' },
    process: { platform, execPath: 'app', resourcesPath: 'resources', versions: { electron: '41' },
      env: { PATH: 'dev', NODE_OPTIONS } },
    existsSync: file => file === 'entry' ? entry : file !== join('resources', 'bin', 'node.exe') || bundledNode,
    execFileSync: () => 'v24.18.1', getOpenClawEntryPath: () => 'entry', getOpenClawDir: () => 'runtime',
    resolveOpenClawStateDir: () => 'state', resolveOpenClawConfigPath: () => 'config',
    ensureOpenClawRuntimeCompat: () => 'shim.mjs',
    scheduleCompletions(options, start) {
      assert.equal(options.state, 'state');
      calls.push('deferred');
      start();
    },
    spawn(exe, args, options) {
      if (platform === 'darwin') assert.match(exe, /ClawX Helper$/);
      else assert.equal(exe, 'app');
      assert.deepEqual([...args], [...compat, 'entry', 'completion', '--write-state']);
      assert.equal(options.env.ELECTRON_RUN_AS_NODE, '1');
      assert.equal(options.windowsHide, true);
      calls.push(options.stdio[2]);
      return new EventEmitter();
    },
  });
  return { ...api, calls };
}

test('only packaged Windows defers automatic completions and inspects registration errors', () => {
  for (const [platform, options, expected] of [
    ['win32', {}, ['deferred', 'pipe']], ['win32', { isPackaged: false }, []], ['win32', { entry: false }, []],
    ['linux', {}, ['ignore']], ['darwin', {}, ['ignore']],
  ]) {
    const { generateCompletionCache, calls } = cli(platform, options);
    generateCompletionCache();
    assert.deepEqual(calls, expected);
  }
});

test('only packaged Windows ACP on bundled Node receives the default young-generation limit', () => {
  const argv = (platform, options, args = ['acp']) =>
    [...cli(platform, options).getOpenClawEmbeddedForkSpec(args).options.execArgv];
  assert.deepEqual(argv('win32'), [...compat, '--max-semi-space-size=2']);
  for (const options of [{ isPackaged: false }, { bundledNode: false },
    { NODE_OPTIONS: '--max_semi_space_size=8' }, { NODE_OPTIONS: '--max-semi-space-size=4' }]) {
    assert.deepEqual(argv('win32', options), compat);
  }
  for (const platform of ['linux', 'darwin']) assert.deepEqual(argv(platform), compat);
  for (const args of [[], ['gateway'], ['acp', '--help']]) assert.deepEqual(argv('win32', {}, args), compat);
});

function channels(platform, isPackaged, directory = true) {
  const calls = [];
  const sdk = host('utils/openclaw-sdk', [
    'normalizeDiscordMessagingTarget', 'listDiscordDirectoryPeersFromConfig', 'listDiscordDirectoryGroupsFromConfig',
    'normalizeTelegramMessagingTarget', 'listTelegramDirectoryPeersFromConfig',
    'normalizeSlackMessagingTarget', 'listSlackDirectoryPeersFromConfig', 'normalizeWhatsAppMessagingTarget',
  ], {
    process: { platform }, app: { isPackaged, getAppPath: () => 'app' },
    getOpenClawResolvedDir: () => 'runtime', getOpenClawDir: () => 'runtime',
    homedir: () => 'home', existsSync: () => false,
    createRequire: () => id => {
      calls.push(id);
      if (id === 'openclaw/plugin-sdk/discord') return {
        normalizeDiscordMessagingTarget: x => 'discord:' + x,
        listDiscordDirectoryPeersFromConfig: async x => [x],
        listDiscordDirectoryGroupsFromConfig: async () => ['group'],
      };
      const fast = id === './dist/clawx-telegram-directory.mjs';
      if ((fast && directory) || id === './dist/extensions/telegram/api.js') return {
        normalizeTelegramMessagingTarget: x => (fast ? 'telegram:' : 'original:') + x,
        listTelegramDirectoryPeersFromConfig: async () => [fast ? 'peer' : 'original'],
        listTelegramDirectoryGroupsFromConfig: async () => [],
      };
      return {};
    },
  });
  return { ...sdk, calls };
}

test('packaged Windows loads each channel once, including synchronous APIs and missing SDKs', async () => {
  const sdk = channels('win32', true);
  assert.deepEqual(sdk.calls, []);
  assert.equal(sdk.normalizeDiscordMessagingTarget('abc'), 'discord:abc');
  assert.deepEqual(await sdk.listDiscordDirectoryPeersFromConfig('p'), ['p']);
  assert.deepEqual(await sdk.listDiscordDirectoryGroupsFromConfig(), ['group']);
  assert.deepEqual(sdk.calls, ['openclaw/plugin-sdk/discord']);
  assert.deepEqual([...(await sdk.listSlackDirectoryPeersFromConfig())], []);
  const calls = sdk.calls.length;
  assert.equal(sdk.normalizeSlackMessagingTarget('x'), undefined);
  assert.equal(sdk.calls.length, calls);
  assert.equal(sdk.normalizeWhatsAppMessagingTarget('x'), undefined);
  assert.equal(sdk.normalizeTelegramMessagingTarget('42'), 'telegram:42');
  assert.deepEqual(await sdk.listTelegramDirectoryPeersFromConfig(), ['peer']);
  assert.deepEqual(sdk.calls.slice(-2), ['openclaw/plugin-sdk/telegram-surface', './dist/clawx-telegram-directory.mjs']);
  const fallback = channels('win32', true, false);
  assert.equal(fallback.normalizeTelegramMessagingTarget('42'), 'original:42');
  assert.deepEqual(await fallback.listTelegramDirectoryPeersFromConfig(), ['original']);
});

test('development and non-Windows packages retain eager channel APIs', () => {
  for (const [platform, packaged] of [['win32', false], ['linux', true], ['darwin', true]]) {
    const sdk = channels(platform, packaged);
    assert.equal(sdk.calls.filter(id => id.startsWith('openclaw/plugin-sdk/')).length, 4);
    assert.equal(sdk.calls.includes('./dist/clawx-telegram-directory.mjs'), false);
    assert.equal(sdk.normalizeDiscordMessagingTarget('abc'), 'discord:abc');
    assert.equal(sdk.normalizeTelegramMessagingTarget('42'), 'original:42');
  }
});

test('schema inspection uses a temporary cache only for a new bundled Windows import', () => {
  for (const [platform, mode, expected] of [
    ['win32', 'normal', ['install', 'require', 'release']],
    ['win32', 'throw', ['install', 'require', 'release']],
    ['win32', 'missing', ['install', 'require']],
    ['win32', 'loaded', ['require']], ['win32', 'dev', ['require']],
    ['darwin', 'normal', ['require']], ['linux', 'normal', ['require']],
  ]) {
    const calls = [];
    const root = join(mode === 'dev' ? 'dev' : 'resources', 'openclaw');
    const file = 'openclaw-agent-db-schema-helpers-1234.mjs';
    function requireRuntime(path) {
      if (path === './gateway-cache-runtime.mjs') return {
        install(gateway) {
          assert.equal(gateway, false);
          calls.push('install');
          if (mode === 'missing') throw new Error('cache unavailable');
          return () => calls.push('release');
        },
      };
      calls.push('require');
      if (mode === 'throw') throw new Error('schema unavailable');
      return { getOpenClawAgentMigrationSchema: version => 'schema ' + version };
    }
    requireRuntime.cache = { [join(root, 'dist', file)]: mode === 'loaded' };
    const { getBundledAgentSchema } = host('utils/openclaw-persistence-runtime', ['getBundledAgentSchema'], {
      process: { platform, resourcesPath: 'resources' }, paths: { getOpenClawResolvedDir: () => root },
      createRequire: () => requireRuntime, readdirSync: () => [file],
    });
    if (mode === 'throw') assert.throws(() => getBundledAgentSchema(3), /schema unavailable/);
    else assert.equal(getBundledAgentSchema(3), 'schema 3');
    assert.deepEqual(calls, expected);
  }
});
