import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { applyAcpWorkerMemory, applyGatewayWorkerMemory, sqliteAgentSource, startupWorkerHeap, startupWorkerSource } from '../scripts/gateway-worker-memory.mjs';

test('only known worker factories use smaller young generations while the cache is active', () => {
  const key = Symbol.for('clawx.gateway.startup-cache.v1');
  const fields = 'maxOldGenerationSizeMb: 512,\r\n  maxYoungGenerationSizeMb: 32';
  const sqlite = '({worker: createCpuTrackedWorker(carrierUrl, { resourceLimits: {' + fields + '} })}).worker';
  const cases = [
    ['prepared-model-catalog-worker', 'const CATALOG_WORKER_HEAP_LIMITS = {' + fields + '}; CATALOG_WORKER_HEAP_LIMITS'],
    ['session-transcript-read-pools', 'const SESSION_TRANSCRIPT_WORKER_LIMITS = {' + fields + '}; SESSION_TRANSCRIPT_WORKER_LIMITS'],
    ['sqlite-worker-store', sqlite],
    ['state/openclaw-state-read-sqlite-worker-store', sqlite],
    ['infra/sqlite-readonly-openclaw-agent-db', sqlite],
  ];
  for (const [stem, source] of cases) {
    const name = 'dist/' + stem + '-NewHash1.mjs';
    const patched = startupWorkerHeap(name, Buffer.from(source));
    assert.equal(startupWorkerHeap(name, patched), patched);
    const context = { [key]: true, process: {}, carrierUrl: null, createCpuTrackedWorker: (_, opts) => opts.resourceLimits };
    const limits = runInNewContext(patched.toString(), context);
    assert.equal(limits.maxOldGenerationSizeMb, 512);
    assert.equal(limits.maxYoungGenerationSizeMb, 8);
    delete context[key];
    assert.equal(limits.maxYoungGenerationSizeMb, 32);
    Object.assign(context.process, { platform: 'win32', parentPort: {} });
    assert.equal(limits.maxYoungGenerationSizeMb, stem === 'session-transcript-read-pools' ? 8 : 32);
    assert.throws(() => startupWorkerHeap(name, Buffer.from(source.replace('512', '768'))), /heap limits/);
    assert.throws(() => startupWorkerHeap(name, Buffer.from(source.replace('32', '32.5'))), /heap limits/);
  }
  const other = Buffer.from(sqlite);
  assert.equal(startupWorkerHeap('dist/other-NewHash1.mjs', other), other);
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'clawx-idle-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dist = join(root, 'dist');
  mkdirSync(dist);
  const read = file => readFileSync(join(dist, file), 'utf8');
  const write = (file, text) => writeFileSync(join(dist, file), text.replace(/\r?\n/g, '\r\n'));
  const worker = 'session-transcript-worker-resources-NewName1.mjs';
  const runtime = 'session-transcript-worker-runtime-NewName3.mjs';
  const pools = 'session-transcript-read-pools-NewName4.mjs';
  const handler = 'server-startup-post-attach-NewName2.mjs';
  write(pools, `
function createSessionTranscriptHistoryPool() {
  const pool = createOwnedWorkerTaskPool({}, { databaseAccess: "read-only" });
  return { ...pool, canCloseNativeResources: () => canCloseNativeResources === true };
}
function createSessionTranscriptWorkerLanes() {
  return {
    historyLane: createDatabaseWorkerLane("Session history", createSessionTranscriptHistoryPool(SESSION_TRANSCRIPT_FOREGROUND_WORKERS)),
    projectionLane: createDatabaseWorkerLane("Session projection", createSessionTranscriptHistoryPool()),
    maintenanceLane: createDatabaseWorkerLane("Session maintenance", createSessionTranscriptHistoryPool()),
    targetDiscoveryLane: createDatabaseWorkerLane("Session target discovery", createSessionTranscriptHistoryPool())
  };
}
`);
  write(runtime, `import { g as targetDiscoveryLane } from "./${worker}";
async function withSessionHistoryReadAdmission({ lane: requestedLane, ...options }, request, run) {
  let additionalLane;
  const admit = () => {};
  try {
    const cold = !request.knownSource && !hasSqliteDatabaseSchemaAdmissionForPath(options.path);
    const lane = cold ? targetDiscoveryLane : requestedLane;
    if (lane !== requestedLane) {
      historyClearTimeout(lane.idleTimer);
      lane.pending++;
      additionalLane = lane;
    }
    return await run(admit, lane);
  } finally {
    if (additionalLane) {
      additionalLane.pending--;
      armDatabaseWorkerIdleRetirement(additionalLane);
    }
  }
}
`);
  write(worker, `
const { historyLane, transcriptSearchLane, projectionLane, maintenanceLane, targetDiscoveryLane, costReadLane, costRefreshLane } = createSessionTranscriptWorkerLanes();
async function withSessionHistoryWorkerReadCandidates(candidates, operation, lane = historyLane) {
  const capturedCandidates = candidates.map(value => value);
  historyClearTimeout(lane.idleTimer);
  lane.pending++;
  try {
    return await lane.pool.run(operation);
  } finally {
    await lane.pool.closeResources(capturedCandidates);
    lane.pending--;
    armDatabaseWorkerIdleRetirement(lane);
  }
}
function armDatabaseWorkerIdleRetirement(lane) {
  historyClearTimeout(lane.idleTimer);
  if (lane.nativeSequence <= lane.retiredSequence || lane.pending > 0) return;
  lane.idleTimer = runInDetachedAsyncContext(() => historySetTimeout(() => {
    rotateDatabaseWorkers(lane).catch(() => {});
  }, 3e5));
  lane.idleTimer.unref();
}
`);
  write(handler, `
function gatewayPrewarmItems(getConfig) {
  return [{ name: "session-history-worker" }, { name: "chat.send" },
    { name: "memory-search", async load() { await prewarmMemorySearchWorker(); } },
    { name: "plugins" }, { name: "new-handler" }];
}
function scheduleGatewayHandlerPrewarm(params) {
  const items = params.items ?? gatewayPrewarmItems(params.getConfig);
  let nextIndex = 0;
  const item = items[nextIndex++];
  return items;
}
`);
  write('server-startup-post-attach-Facade01.mjs', 'export {};');
  const apply = () => applyGatewayWorkerMemory(root);
  const script = () => read(worker).replace('export function clawxSelectSessionReader', 'function clawxSelectSessionReader');
  return { dist, read, write, worker, handler, apply, runtime, pools, script, applyAcp: () => applyAcpWorkerMemory(root) };
}

const cache = Symbol.for('clawx.gateway.startup-cache.v1');

function archivePatch(name, source) {
  const file = 'dist/' + name + '-NewHash1.mjs';
  const out = startupWorkerSource(file, Buffer.from(source));
  assert.notEqual(out.toString(), source);
  assert.equal(startupWorkerSource(file, out), out);
  return out.toString();
}

test('startup-only burst readers and discovery resume the upstream idle settings after detach', () => {
  const scope = { [cache]: true, process: { parentPort: {} } };
  const src = `function createSessionTranscriptHistoryPool(maxWorkers) {
  return { maxWorkers, burstIdleTimeoutMs: 3e4, idleTimeoutMs: 0, databaseAccess: "read-only" };
}`;
  const pool = runInNewContext(archivePatch('session-transcript-read-pools', src) +
    '\ncreateSessionTranscriptHistoryPool(2)', scope);
  assert.equal(pool.burstIdleTimeoutMs, 1150);
  assert.equal(pool.idleTimeoutMs, 0);
  assert.equal(pool.maxWorkers, 2);
  const discovery = `function pool() {
  return {
    workerUrl: resolveRuntimeWorkerUrl(runtimeProcessEntrypoints.skillsDiscovery),
    workerClass: "singleton",
    idleTimeoutMs: 0
  };
}
function startPassiveRefresh() {}`;
  Object.assign(scope, { runtimeProcessEntrypoints: {}, resolveRuntimeWorkerUrl: () => 'worker' });
  const skills = runInNewContext(archivePatch('refresh', discovery) + '\npool()', scope);
  assert.equal(skills.idleTimeoutMs, 3000);
  assert.equal(skills.workerOptions.resourceLimits.maxYoungGenerationSizeMb, 8);
  delete scope[cache];
  assert.equal(pool.burstIdleTimeoutMs, 30_000);
  assert.equal(skills.idleTimeoutMs, 0);
  assert.throws(() => archivePatch('session-transcript-read-pools', src.replace('read-only', 'writer')), /contract/);
  assert.throws(() => archivePatch('refresh', discovery.replace('singleton', 'reader')), /contract/);
});

test('auxiliary pools respect host, existing limits and upstream option drift', () => {
  for (const [name, url, kind, delay] of [
    ['disk-budget', 'sessionDiskBudget', 'reader', 1500],
    ['builtin-openclaw', 'providerPromptState', 'compute', 2200],
  ]) {
    const src = `({
  workerUrl: resolveRuntimeProcessEntrypointUrl("${url}"),
  workerClass: "${kind}"
})`.replaceAll('\n', '\r\n');
    const text = archivePatch(name, src);
    assert.doesNotMatch(text, /(?<!\r)\n/);
    const read = process => runInNewContext(text, { process, resolveRuntimeProcessEntrypointUrl: key => key });
    const pool = read({ parentPort: {}, platform: 'win32' });
    assert.equal(pool.idleTimeoutMs, delay);
    assert.equal(pool.workerClass, kind);
    assert.equal(pool.workerOptions.resourceLimits.maxYoungGenerationSizeMb, 6);
    assert.equal(read({ platform: 'win32' }).workerOptions, undefined);
    assert.equal(read({ platform: 'linux', parentPort: {} }).idleTimeoutMs, undefined);
    assert.throws(() => archivePatch(name, src.replace('workerClass:', 'workerOptions: {}, workerClass:')), /auxiliary/);
  }
});

test('only a background backfill waits, publications and report reads resume the existing queue', async () => {
  const src = `function requestCostUsageCacheRefresh(params) {
  if (params.existing) { const existing = params.existing; mergeUsageCostRefreshRequest(existing, params); existing.resume?.(); return; }
  const state = { fullRefreshRequested: false, };
  mergeUsageCostRefreshRequest(state, params);
  return runQueuedUsageCostRefresh(state, refreshes, scopeSignal);
}
function mergeUsageCostRefreshRequest(state, params) {
  state.config = params.config ?? state.config;
  if (!params.sessionFiles) state.fullRefreshRequested = true;
}
async function flushPendingUsageCostRefresh(key) {
  for (const refreshes of [queues]) {
    const state = refreshes.get(key);
		if (!state) continue;
    state.resume?.();
  }
}
function usageCostRefreshDelay(state, now, file) {
  if (file === void 0 && (state.readingSessionFiles.size > 0 || state.fullRefreshRequested)) return 0;
  return 5;
}`;
  const queues = new Map();
  const api = runInNewContext(archivePatch('session-cost-usage-cache-runtime', src) +
    '\n({ add: requestCostUsageCacheRefresh, flush: flushPendingUsageCostRefresh, wait: usageCostRefreshDelay })', {
    queues, refreshes: queues, scopeSignal: null, performance: { now: () => 100 },
    runQueuedUsageCostRefresh: state => Object.assign(state, { readingSessionFiles: new Set() }),
  });
  assert.equal(api.wait(api.add({}), 100), 0);
  for (const wake of [{ sessionFiles: ['f'] }, { rebuildRows: [{}] }, null]) {
    const pending = api.add({ clawxBackfill: true });
    queues.set('db', pending);
    assert.equal(api.wait(pending, 100), 16500);
    assert.equal(api.wait(pending, 16600), 0);
    assert.equal(api.wait(pending, 100, 'file'), 5);
    let called = 0;
    pending.resume = () => { called++; assert.equal(api.wait(pending, 200), 0); };
    if (wake) api.add({ ...wake, existing: pending });
    else await api.flush('db');
    assert.equal(called, 1);
    assert.equal(pending.fullRefreshRequested, true);
  }
});

test('stopping during deferred update checks aborts the timer and never starts a stopped owner', async () => {
  const src = `// import { setTimeout } from "node:timers/promises"
async function runGatewayStartupObservers(params) {
  await prewarmGatewaySessionHistory(params.config, { includeMaintenance: true, });
  await recoverSessionSendDeliveries();
}
function createDeferredGatewayUpdateCheck(params) {
  let stopPromise;
  let stopped = false;
  const ownerReady = Promise.resolve();
  const runWatcher = startUpdateRunWatcher();
  async function start() {
    await ownerReady;
			await setImmediate$1();
    if (!stopped && !params.isClosing?.()) await runWithGatewayIndependentRootWorkAdmission(() => owner?.start());
  }
  return { start, stop() { stopped = true; } };
}`;
  const code = archivePatch('server-startup-post-attach', src);
  const timers = await import('node:timers/promises');
  let signal, started = 0, watchers = 0, recovered = 0, prewarmed;
  const ctx = {
    [cache]: true, process: { parentPort: {} }, AbortController, setImmediate$1: timers.setImmediate,
    setTimeout: (ms, value, options) => {
      assert.equal(ms, 26000);
      assert.equal(options.ref, false);
      signal = options.signal;
      return timers.setTimeout(ms, value, options);
    },
    startUpdateRunWatcher: () => watchers++, runWithGatewayIndependentRootWorkAdmission: fn => fn(),
    owner: { start: () => started++ }, recoverSessionSendDeliveries: () => recovered++,
    prewarmGatewaySessionHistory: (_, options) => { prewarmed = options.includeMaintenance; },
  };
  const api = runInNewContext(code + '\n({ updates: createDeferredGatewayUpdateCheck, recover: runGatewayStartupObservers })', ctx);
  await api.recover({});
  assert.equal(prewarmed, false);
  assert.equal(recovered, 1);
  const owner = api.updates({});
  const pending = owner.start();
  await Promise.resolve();
  await timers.setImmediate();
  await timers.setImmediate();
  assert.equal(watchers, 1);
  assert.equal(signal.aborted, false);
  owner.stop();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(started, 0);
  delete ctx[cache];
  await api.updates({}).start();
  assert.equal(started, 1);
});

test('SQLite prepares guards on demand even after caching an ordinary turn', async t => {
  const { dist, write, read } = fixture(t);
  mkdirSync(join(dist, 'state'));
  mkdirSync(join(dist, 'config/sessions'), { recursive: true });
  const projection = 'config/sessions/session-lifecycle-projection.worker.js';
  write(projection, 'function commitSessionLifecycleProjection() {}');
  write('session-turn-predicate-Impl1234.mjs', `
export let calls = 0;
export function n() { calls++; }
function prepareSessionTurnRouting(predicate, env) {
	if (!predicate) return;
}
function check(options) {
	const guard = options.acceptedResultGuard;
	if (!guard) return;
}`);
  write('session-turn-predicate-View1234.mjs',
    'export { n as prepareSessionTurnPredicates } from "./session-turn-predicate-Impl1234.mjs";');
  const actor = 'session-actor.worker-Hash1234.mjs';
  write(actor, `import { n as prepareSessionTurnPredicates } from "./session-turn-predicate-Impl1234.mjs";
export let voices = 0;
function prepareVoiceTranscriptCommit() { voices++; }
export const actor = {
		async prepare(command) {
			if (command.type === "session.actor.read") return;
			await prepareSessionTurnPredicates();
			if ("turn" in command.input && command.input.turn?.options.voiceTranscript) await prepareVoiceTranscriptCommit();
		},
};`);
  const src = `async function loadAgentCompoundOperations() {
  await (await import("../session-turn-predicate-View1234.mjs")).prepareSessionTurnPredicates();
}
const loaders = {
  "session.turn.prepare": loadAgentCompoundOperations,
  "session.turn.commit": loadAgentCompoundOperations,
  "session.lifecycle.reset": loadAgentCompoundOperations,
  "session.lifecycle.project": loadAgentCompoundOperations
};
const loaded = new Set();
const registry = { prepare(type) {
  if (loaded.has(type)) return;
  loaded.add(type);
  return loaders[type]();
} };
const isSessionActorCommand = c => c.type.startsWith("session.actor.");
export async function prepare(command) {
  if (isSessionActorCommand(command)) return import("../session-actor.worker-Hash1234.mjs").then(async ({actor}) => {
    await actor.prepare(command);
  });
  const preparing = registry.prepare(command.type);
  if (command.type === "session.turn.commit" && command.input.options.voiceTranscript) await preparing;
  return preparing;
}`;
  write('state/test.mjs', sqliteAgentSource(src, read));
  const load = file => import(pathToFileURL(join(dist, file)).href);
  const { prepare } = await load('state/test.mjs');
  const guards = await load('session-turn-predicate-Impl1234.mjs');
  const direct = (options, type = 'session.turn.prepare') => prepare({ type, input: { options } });
  const throughActor = (options, type = 'session.actor.acceptInput') => prepare({ type, input: { turn: { options } } });
  await direct({}, 'session.lifecycle.project');
  await direct({});
  await throughActor({});
  await prepare({ type: 'session.actor.appendTranscriptEvent', input: {} });
  assert.equal(guards.calls, 0);
  for (const options of [{ acceptedResultGuard: {} }, { sessionTurnMutation: { routingPredicate: {} } }]) {
    const before = guards.calls;
    await direct(options);
    await direct(options, 'session.turn.commit');
    await throughActor(options);
    assert.equal(guards.calls, before + 3);
  }
  await throughActor({ voiceTranscript: true });
  assert.equal((await load(actor)).voices, 1);
  await throughActor({}, 'session.actor.newCommand');
  await direct({}, 'session.lifecycle.reset');
  assert.equal(guards.calls, 9);
  assert.throws(() => sqliteAgentSource(src.replace('await actor.prepare(command);', ''), read), /anchor/);
  write(projection, 'function commitSessionLifecycleProjection() { applySessionTurn(); }');
  assert.throws(() => sqliteAgentSource(src, read), /projection contract/);
  write(projection, 'function commitSessionLifecycleProjection() {}');
  write(actor, read(actor).replace('await prepareSessionTurnPredicates();', 'await anotherOperation();'));
  assert.throws(() => sqliteAgentSource(src, read), /actor preparation/);
});

const stateFile = 'openclaw-state-read-worker-NewName5.mjs';
const statePool = `function createStateReadPool(workerUrl, nativeSource) {
  ensureSqliteLibrarySelected();
  return createOwnedWorkerTaskPool({
    workerUrl,
    maxWorkers: resolveStateReadWorkerCount(),
    idleTimeoutMs: SQLITE_IDLE_HANDLE_TTL_MS,
    burstIdleTimeoutMs: 3e4,
    maxPendingTasks: 128
  }, nativeSource ? {
    retainedTransport: true,
    nativeSource,
    databaseAccess: "read-only"
  } : { databaseAccess: "read-only" });
}
`;

test('only the desktop ACP bridge shortens state reader idle time, even after cache detach', t => {
  const { write, read, applyAcp } = fixture(t);
  write('openclaw-state-read-worker-Facade01.mjs', 'export {};');
  write(stateFile, statePool);
  applyAcp();
  const script = read(stateFile);
  applyAcp();
  assert.equal(read(stateFile), script);
  assert.doesNotMatch(script, /(?<!\r)\n/);
  function settings({ command = ['acp'], ipc = true, embedded = true, managed = true, native = true } = {}) {
    const context = {
      process: {
        argv: ['node.exe', 'openclaw.mjs', ...command],
        env: { OPENCLAW_EMBEDDED_IN: embedded ? 'ClawX' : undefined },
        send: ipc ? () => {} : undefined,
      },
      SQLITE_IDLE_HANDLE_TTL_MS: 18e5,
      resolveStateReadWorkerCount: () => 2,
      ensureSqliteLibrarySelected() {},
      createOwnedWorkerTaskPool: (options, access) => ({ ...options, ...access }),
    };
    if (managed) context[cache] = () => {};
    runInNewContext(script, context);
    delete context[cache];
    return context.createStateReadPool('worker', native ? 'native' : undefined);
  }
  assert.deepEqual(settings(), {
    workerUrl: 'worker', maxWorkers: 2, idleTimeoutMs: 1250, burstIdleTimeoutMs: 30000,
    maxPendingTasks: 128, retainedTransport: true, nativeSource: 'native', databaseAccess: 'read-only',
  });
  assert.equal(settings({ native: false }).idleTimeoutMs, 1250);
  for (const other of [{ command: ['gateway'] }, { command: ['acp', 'client'] },
    { embedded: false }, { managed: false }, { ipc: false }]) {
    assert.equal(settings(other).idleTimeoutMs, 18e5);
  }
});

test('state reader patch rejects incompatible or partially applied upstream code without writing', t => {
  const { write, read, applyAcp } = fixture(t);
  write(stateFile, statePool);
  applyAcp();
  const patched = read(stateFile);
  for (const drift of [
    statePool.replace('read-only', 'writer'),
    statePool.replace('SQLITE_IDLE_HANDLE_TTL_MS', 'otherTimeout'),
    statePool.replace('retainedTransport: true', 'retainedTransport: false'),
    patched.replace('clawxAcpStateReader ? 1250 : ', ''),
    patched.replace('process.argv.length === 3', 'true'),
  ]) {
    write(stateFile, drift);
    const before = read(stateFile);
    assert.throws(applyAcp, /Unexpected/);
    assert.equal(read(stateFile), before);
  }
});

function readers(t, { desktop = true, managed = true } = {}) {
  const f = fixture(t);
  f.apply();
  const closed = [];
  const snapshot = { workers: 1, pendingTasks: 0, activeTasks: 0 };
  function reader(name, warm = false) {
    const lane = {
      name, pending: 0, nativeSequence: warm ? 1 : 0, retiredSequence: 0,
      pool: {
        getSnapshot: () => snapshot,
        canCloseNativeResources: () => true,
        run: fn => { lane.nativeSequence++; return fn(lane); },
        closeResources: paths => closed.push([name, paths]),
      },
    };
    return lane;
  }
  const lanes = {
    historyLane: reader('history', true), transcriptSearchLane: reader('search'),
    projectionLane: reader('projection', true), maintenanceLane: reader('maintenance'),
    targetDiscoveryLane: reader('discovery'), costReadLane: reader('cost'), costRefreshLane: reader('writer'),
  };
  const context = {
    process: { parentPort: desktop ? {} : undefined },
    createSessionTranscriptWorkerLanes: () => lanes,
    hasSqliteDatabaseSchemaAdmissionForPath: () => false,
    historyClearTimeout: timer => { if (timer) timer.canceled = true; },
    historySetTimeout: (fire, ms) => ({ ms, unref() {} }),
    runInDetachedAsyncContext: fn => fn(),
  };
  if (managed) context[cache] = () => {};
  const runtime = f.read(f.runtime);
  assert.ok(runtime.includes(`import { clawxSelectSessionReader } from "./${f.worker}";`));
  const api = runInNewContext(f.script() + '\n' + runtime.replace(/^import .*$/gm, '') +
    '\n({ select: clawxSelectSessionReader, discover: withSessionHistoryWorkerReadCandidates, admit: withSessionHistoryReadAdmission });', context);
  return { ...api, ...lanes, context, closed, snapshot };
}

test('only managed readers may borrow an idle, retained projection worker after startup', t => {
  for (const options of [{ desktop: false }, { managed: false }, {}]) {
    const f = readers(t, options);
    const { select, targetDiscoveryLane: target, projectionLane: projection } = f;
    assert.equal(select(target, 0), target);
    delete f.context[cache];
    if (options.desktop === false || options.managed === false) {
      assert.equal(select(target, 0), target);
      continue;
    }
    assert.equal(select(target, 0), projection);
    for (const lane of [f.historyLane, f.transcriptSearchLane, f.costReadLane, f.costRefreshLane]) {
      assert.equal(select(lane, 0), lane);
    }
    for (const [object, key, value] of [
      [target, 'rotation', {}], [target, 'pending', 1], [target, 'nativeSequence', 1],
      [projection, 'rotation', {}], [projection, 'pending', 1], [projection, 'retiredSequence', 1],
      [projection.pool, 'canCloseNativeResources', () => false],
      [f.snapshot, 'workers', 0], [f.snapshot, 'activeTasks', 1], [f.snapshot, 'pendingTasks', 1],
    ]) {
      const old = object[key];
      object[key] = value;
      assert.equal(select(target, 0), target, key);
      object[key] = old;
    }
  }
});

test('startup maintenance borrows only one unoccupied, closable reader', t => {
  const { select, targetDiscoveryLane: target, maintenanceLane: own, projectionLane: projection, snapshot } = readers(t);
  target.nativeSequence = 1;
  assert.equal(select(own, 0), own);
  own.pending = 1;
  assert.equal(select(own, 1), target);
  target.pending = 1;
  assert.equal(select(own, 1), projection);
  target.pending = 0;
  target.pool.canCloseNativeResources = () => false;
  assert.equal(select(own, 1), projection);
  snapshot.activeTasks = 1;
  assert.equal(select(own, 1), own);
  snapshot.activeTasks = 0;
  own.pending = 2;
  assert.equal(select(own, 1), own);
  own.pending = 1;
  own.nativeSequence = 1;
  assert.equal(select(own, 1), own);
});

test('discovery binds cleanup to the selected worker and concurrent work keeps its original pool', async t => {
  const f = readers(t);
  delete f.context[cache];
  const { projectionLane: projection, targetDiscoveryLane: discovery } = f;
  const gate = Promise.withResolvers();
  const first = f.discover(['first'], async lane => {
    assert.equal(lane, projection);
    await gate.promise;
    throw new Error('canceled');
  }, discovery);
  assert.equal(projection.pending, 1);
  assert.equal(await f.discover(['second'], lane => lane, discovery), discovery);
  gate.resolve();
  await assert.rejects(first, /canceled/);
  assert.deepEqual(f.closed, [['discovery', ['second']], ['projection', ['first']]]);
  assert.equal(projection.pending, 0);
  assert.equal(discovery.pending, 0);
  assert.equal(projection.idleTimer.ms, 300_000);
  assert.equal(f.select(discovery, 0), discovery);
});

test('an idle discovery reservation accepts same-pool reads and expires with the outer call', async t => {
  const f = readers(t);
  delete f.context[cache];
  const { targetDiscoveryLane: target, projectionLane: projection } = f;
  const gate = Promise.withResolvers();
  let late;
  await f.discover([], async lane => {
    assert.equal(lane, projection);
    target.pending++;
    await f.admit({ lane: target }, { knownSource: true }, async (_, selected) => {
      assert.equal(selected, projection);
      assert.equal(projection.pending, 2);
    });
    assert.equal(projection.pending, 1);
    f.snapshot.activeTasks = 1;
    assert.equal(f.select(target, 1), target);
    f.snapshot.activeTasks = 0;
    late = gate.promise.then(() => f.select(target, 1));
  }, target);
  assert.equal(projection.pending, 0);
  projection.pending++;
  gate.resolve();
  assert.equal(await late, target);
});

test('a reservation does not lend a busy worker, transfer a candidate or admit maintenance', async t => {
  const f = readers(t);
  delete f.context[cache];
  f.historyLane.pool.getSnapshot = () => ({ workers: 2, activeTasks: 0, pendingTasks: 0 });
  const { targetDiscoveryLane: target, projectionLane: projection, maintenanceLane: maintenance } = f;
  const gate = Promise.withResolvers();
  const holder = f.discover(['one'], () => gate.promise, target);
  target.pending = 2;
  target.pool.getSnapshot = () => ({ workers: 0, activeTasks: 0, pendingTasks: 0 });
  maintenance.pending = 1;
  assert.equal(f.select(target, 1), projection);
  assert.equal(f.select(maintenance, 1), maintenance);
  f.snapshot.pendingTasks++;
  assert.equal(f.select(target, 1), target);
  f.snapshot.pendingTasks--;
  projection.pending++;
  assert.equal(f.select(target, 1), target);
  projection.pending--;
  gate.reject(new Error('caller gone'));
  await assert.rejects(holder, /caller gone/);
  assert.deepEqual(f.closed, [['projection', ['one']]]);
  projection.pending = 1;
  assert.equal(f.select(target, 1), f.historyLane);
  f.historyLane.pool.getSnapshot = () => ({ workers: 1, activeTasks: 0, pendingTasks: 0 });
  assert.equal(f.select(target, 1), target);
});

test('a retained batch can borrow while its own pool is empty, never while dispatching', t => {
  const f = readers(t);
  delete f.context[cache];
  const target = f.targetDiscoveryLane;
  target.pending = 3;
  const own = { workers: 0, activeTasks: 0, pendingTasks: 0 };
  target.pool.getSnapshot = () => own;
  assert.equal(f.select(target, 1), f.projectionLane);
  assert.equal(f.select(target, 0), target);
  target.pending = 0;
  assert.equal(f.select(target, 1), target);
  target.pending = 3;
  for (const key of Object.keys(own)) {
    own[key] = 1;
    assert.equal(f.select(target, 1), target);
    own[key] = 0;
  }
});

test('retained reads preserve the schema gate and release the extra reference on exceptions', async t => {
  const f = readers(t);
  delete f.context[cache];
  const { maintenanceLane: original, projectionLane: projection } = f;
  original.pending++;
  const oldTimer = projection.idleTimer = {};
  await assert.rejects(f.admit({ lane: original }, { knownSource: true }, async (_, lane) => {
    assert.equal(lane, projection);
    assert.equal(lane.pending, 1);
    assert.equal(oldTimer.canceled, true);
    throw new Error('aborted');
  }), /aborted/);
  assert.equal(projection.pending, 0);
  assert.equal(projection.idleTimer.ms, 300_000);
  assert.equal(original.pending, 1);
  assert.equal(await f.admit({ lane: original }, {}, (_, lane) => lane), f.targetDiscoveryLane);
  assert.equal(f.targetDiscoveryLane.pending, 0);
});

test('only retained discovery can borrow a spare history worker when projection is unavailable', t => {
  const f = readers(t);
  const { historyLane: history, projectionLane: projection, targetDiscoveryLane: target } = f;
  const spare = { workers: 2, activeTasks: 0, pendingTasks: 0 };
  history.pool.getSnapshot = () => spare;
  target.pending = 1;
  projection.pending = 1;
  assert.equal(f.select(target, 1), target);
  delete f.context[cache];
  assert.equal(f.select(target, 1), history);
  projection.pending = 0;
  assert.equal(f.select(target, 1), projection);
  f.snapshot.activeTasks = 1;
  assert.equal(f.select(target, 1), history);
  for (const [object, key, value] of [
    [spare, 'workers', 1], [spare, 'workers', 0], [spare, 'activeTasks', 1],
    [spare, 'pendingTasks', 1], [history, 'rotation', {}], [history, 'retiredSequence', 1],
    [history.pool, 'canCloseNativeResources', () => false], [target, 'nativeSequence', 1],
  ]) {
    const saved = object[key];
    object[key] = value;
    assert.equal(f.select(target, 1), target, key);
    object[key] = saved;
  }
  target.pending = 0;
  assert.equal(f.select(target, 0), target);
  f.maintenanceLane.pending = 1;
  assert.equal(f.select(f.maintenanceLane, 1), f.maintenanceLane);
});

test('overflow uses the normal read lease, including cancellation and the cold schema gate', async t => {
  const f = readers(t);
  delete f.context[cache];
  const { historyLane: history, projectionLane: projection, targetDiscoveryLane: target } = f;
  history.pool.getSnapshot = () => ({ workers: 2, activeTasks: 0, pendingTasks: 0 });
  target.pending = 1;
  projection.pending = 1;
  const timer = history.idleTimer = {};
  assert.equal(await f.admit({ lane: target }, {}, (_, lane) => lane), target);
  await assert.rejects(f.admit({ lane: target }, { knownSource: true }, async (_, lane) => {
    assert.equal(lane, history);
    assert.equal(history.pending, 1);
    assert.equal(timer.canceled, true);
    throw new Error('canceled');
  }), /canceled/);
  assert.equal(history.pending, 0);
  assert.equal(history.idleTimer.ms, 300_000);
  assert.equal(target.pending, 1);
  assert.equal(projection.pending, 1);
});

test('reject changed pool access and admission contracts before touching unrelated files', t => {
  const f = fixture(t);
  const pools = f.read(f.pools);
  const original = [f.read(f.worker), f.read(f.handler)];
  f.write(f.pools, pools.replace('read-only', 'writer'));
  assert.throws(f.apply, /read-only/);
  f.write(f.pools, pools.replace('SESSION_TRANSCRIPT_FOREGROUND_WORKERS', 'otherSize'));
  assert.throws(f.apply, /read-only/);
  f.write(f.pools, pools);
  f.write(f.runtime, f.read(f.runtime).replace('additionalLane.pending--;', ''));
  assert.throws(f.apply, /worker contract/);
  assert.deepEqual([f.read(f.worker), f.read(f.handler)], original);
});

test('only idle background workers used during managed startup get a shorter timeout', t => {
  const f = fixture(t);
  f.apply();
  const lanes = Object.fromEntries(['historyLane', 'projectionLane', 'targetDiscoveryLane',
    'maintenanceLane', 'costReadLane', 'costRefreshLane'].map(name =>
    [name, { name, pending: 0, nativeSequence: 1, retiredSequence: 0 }]));
  const retired = [];
  const context = {
    process: { parentPort: {} },
    createSessionTranscriptWorkerLanes: () => lanes,
    historySetTimeout: (fire, ms) => ({ fire, ms, unref() { this.unrefed = true; } }),
    historyClearTimeout(timer) { if (timer) timer.canceled = true; },
    runInDetachedAsyncContext: fn => fn(),
    rotateDatabaseWorkers: async lane => { retired.push(lane.name); },
  };
  const arm = runInNewContext(f.script() + '\narmDatabaseWorkerIdleRetirement;', context);
  context[cache] = () => {};
  for (const lane of Object.values(lanes)) {
    arm(lane);
    const fast = ['targetDiscoveryLane', 'maintenanceLane', 'costRefreshLane'].includes(lane.name);
    assert.equal(lane.idleTimer.ms, fast ? 750 : 300_000);
    assert.ok(lane.idleTimer.unrefed);
  }
  const lane = lanes.maintenanceLane;
  const previous = lane.idleTimer;
  lane.pending++;
  arm(lane);
  assert.ok(previous.canceled);
  assert.equal(lane.idleTimer, previous);
  lane.pending--;
  arm(lane);
  lane.idleTimer.fire();
  assert.deepEqual(retired, ['maintenanceLane']);
  lane.retiredSequence = lane.nativeSequence;
  const last = lane.idleTimer;
  arm(lane);
  assert.equal(lane.idleTimer, last);
  delete context[cache];
  arm(lanes.targetDiscoveryLane);
  assert.equal(lanes.targetDiscoveryLane.idleTimer.ms, 300_000);
  context[cache] = () => {};
  context.process.parentPort = undefined;
  arm(lanes.costRefreshLane);
  assert.equal(lanes.costRefreshLane.idleTimer.ms, 300_000);
});

test('only the default speculative search warmup is omitted, custom schedules and other handlers survive', t => {
  const f = fixture(t);
  f.apply();
  const context = { process: { parentPort: {} } };
  const schedule = runInNewContext(f.read(f.handler) + '\nscheduleGatewayHandlerPrewarm;', context);
  const names = () => Array.from(schedule({}), item => item.name);
  const original = names();
  assert.ok(original.includes('memory-search'));
  context[cache] = () => {};
  assert.deepEqual(names(), ['session-history-worker', 'chat.send', 'plugins', 'new-handler']);
  const items = [{ name: 'memory-search' }];
  assert.equal(schedule({ items }), items);
  context.process.parentPort = undefined;
  assert.deepEqual(names(), original);
});

test('worker patch handles renamed chunks, is repeatable and rejects contract drift before writing', t => {
  const f = fixture(t);
  const raw = f.read(f.worker);
  const warm = f.read(f.handler);
  f.write(f.handler, warm.replace('await prewarmMemorySearchWorker();', 'await changed();'));
  assert.throws(f.apply, /worker contract/);
  assert.equal(f.read(f.worker), raw);
  f.write(f.handler, warm);
  f.write(f.worker, raw.replace('lane.pending > 0', 'false'));
  assert.throws(f.apply, /worker contract/);
  assert.equal(f.read(f.handler), warm);
  f.write(f.worker, raw);
  f.apply();
  const once = [f.read(f.worker), f.read(f.handler), f.read(f.runtime)];
  f.apply();
  assert.deepEqual([f.read(f.worker), f.read(f.handler), f.read(f.runtime)], once);
  assert.ok(once.every(source => !/(?<!\r)\n/.test(source)));
});
