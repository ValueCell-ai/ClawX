import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { locateChunk } from './gateway-layout.mjs';

// The desktop removes the archive hook shortly after ready.
const archive = 'globalThis[Symbol.for("clawx.gateway.startup-cache.v1")]';
const startup = 'process.parentPort && ' + archive;

// The packaged ACP bridge reads plugin metadata and config health at startup.
// Keep the ordinary read admission and retirement paths, including OpenClaw's
// warm window on reuse. The separate device-auth and replay writer is untouched.
const acpReader = `const clawxAcpStateReader = Boolean(${archive} &&
	typeof process.send === "function" && process.env.OPENCLAW_EMBEDDED_IN === "ClawX" &&
	process.argv.length === 3 && process.argv[2] === "acp");`;

const timer = '}, 3e5));';
const startupTimer = `}, ${startup} &&
		(lane === targetDiscoveryLane || lane === maintenanceLane || lane === costRefreshLane) ? 750 : 3e5));`;
const items = 'const items = params.items ?? gatewayPrewarmItems(params.getConfig);';
const startupItems = `const items = params.items ?? (${startup}
		? gatewayPrewarmItems(params.getConfig).filter((item) => item.name !== "memory-search")
		: gatewayPrewarmItems(params.getConfig));`;

// These lanes use the same read-only worker and database custody protocol.
// Borrow the whole lane, never just its pool. Discovery has no reference yet.
// A batch can retain several readers before it dispatches even its first task.
const selector = `const clawxManagedReaders = Boolean(${startup});
let clawxDiscoveryReserved = false;
export function clawxSelectSessionReader(lane, held) {
	if (!clawxManagedReaders) return lane;
	const starting = Boolean(${archive});
	if (starting && !(lane === maintenanceLane && held === 1 && lane.pending === 1)) return lane;
	if (lane !== targetDiscoveryLane && lane !== maintenanceLane) return lane;
	if (lane.rotation || lane.nativeSequence > lane.retiredSequence) return lane;
	if (lane.pending !== held) {
		if (!held || lane.pending < held) return lane;
		const own = lane.pool.getSnapshot();
		if (own.workers !== 0 || own.activeTasks !== 0 || own.pendingTasks !== 0) return lane;
	}
	// Recovery follows discovery. Prefer that idle reader before borrowing
	// projection or allocating a fourth worker for a single maintenance read.
	if (starting && !targetDiscoveryLane.rotation && targetDiscoveryLane.pending === 0 &&
		targetDiscoveryLane.nativeSequence > targetDiscoveryLane.retiredSequence &&
		targetDiscoveryLane.pool.canCloseNativeResources()) {
		const idle = targetDiscoveryLane.pool.getSnapshot();
		if (idle.workers === 1 && idle.activeTasks === 0 && idle.pendingTasks === 0) return targetDiscoveryLane;
	}
	if (projectionLane.rotation || projectionLane.nativeSequence <= projectionLane.retiredSequence) return lane;
	const reservation = held === 1 && lane === targetDiscoveryLane && clawxDiscoveryReserved;
	if (!projectionLane.pool.canCloseNativeResources()) return lane;
	const snapshot = projectionLane.pool.getSnapshot();
	if (projectionLane.pending === (reservation ? 1 : 0) &&
		snapshot.workers === 1 && snapshot.activeTasks === 0 && snapshot.pendingTasks === 0) return projectionLane;
	// Retained reads only. Concurrent chats may already have started a second
	// history worker. Leave capacity for the UI and never expand this pool here.
	if (held !== 1 || lane !== targetDiscoveryLane || clawxDiscoveryReserved ||
		historyLane.rotation || historyLane.nativeSequence <= historyLane.retiredSequence ||
		!historyLane.pool.canCloseNativeResources()) return lane;
	const spare = historyLane.pool.getSnapshot();
	return spare.workers === 2 && spare.activeTasks === 0 && spare.pendingTasks === 0 ? historyLane : lane;
}`;

// Discovery keeps a reference while it calls back into the host. Retained
// readers from this same singleton pool can still use its idle worker. The
// reservation carries no database state, request data or authorization.
const discovery = `if (lane === targetDiscoveryLane && !clawxDiscoveryReserved && clawxSelectSessionReader(lane, 0) === projectionLane) {
		clawxDiscoveryReserved = true;
		try {
			return await withSessionHistoryWorkerReadCandidates(candidates, operation, projectionLane);
		} finally {
			clawxDiscoveryReserved = false;
		}
	}`;

function chunk(dist, stem, header) {
  const name = locateChunk(dist, stem, s => s.includes(header));
  const file = join(dist, name);
  const before = readFileSync(file, 'utf8');
  return {
    name, stem, source: before.replaceAll('\r\n', '\n'),
    save() {
      const after = before.includes('\r\n') ? this.source.replaceAll('\n', '\r\n') : this.source;
      if (before !== after) writeFileSync(file, after);
    },
  };
}

function edit(target, header, checks, original, patched) {
  const { stem, source: normalized } = target;
  const parts = normalized.split(header);
  if (parts.length !== 2) throw new Error('Unexpected Gateway worker function: ' + header);
  const end = parts[1].indexOf('\n}');
  const body = parts[1].slice(0, end);
  if (end < 0 || !checks.every(check => check(normalized, body))) {
    throw new Error('Unexpected Gateway worker contract: ' + stem);
  }
  if (body.split(patched).length === 2 && !body.replace(patched, '').includes(original)) return;
  if (body.split(original).length !== 2 || body.includes(patched)) {
    throw new Error('Unexpected Gateway worker anchor: ' + stem);
  }
  target.source = parts[0] + header + body.replace(original, () => patched) + parts[1].slice(end);
}

function reuseReaders(dist, resources) {
  const pools = chunk(dist, 'session-transcript-read-pools', 'function createSessionTranscriptWorkerLanes() {');
  const bindings = ['projectionLane', 'maintenanceLane', 'targetDiscoveryLane'];
  const factory = pools.source.match(/function createSessionTranscriptHistoryPool\([^\n]*\) \{[\s\S]*?\n\}/)?.[0];
  const lanes = pools.source.match(/function createSessionTranscriptWorkerLanes\(\) \{[\s\S]*?\n\}/)?.[0];
  if (!lanes || !bindings.every(name => new RegExp(name + ': createDatabaseWorkerLane\\("[^"]+", createSessionTranscriptHistoryPool\\(\\)\\)').test(lanes)) ||
      !/historyLane: createDatabaseWorkerLane\("[^"]+", createSessionTranscriptHistoryPool\(SESSION_TRANSCRIPT_FOREGROUND_WORKERS\)\)/.test(lanes) ||
      !factory?.includes('const pool = createOwnedWorkerTaskPool({') ||
      !factory.includes('}, { databaseAccess: "read-only" });') ||
      !factory.includes('canCloseNativeResources: () => canCloseNativeResources === true')) {
    throw new Error('Unexpected Gateway read-only session pools');
  }
  const admission = 'async function withSessionHistoryReadAdmission({ lane: requestedLane, ...options }, request, run) {';
  const runtime = chunk(dist, 'session-transcript-worker-runtime', admission);
  const dependency = 'from "./' + resources.name + '";';
  const use = 'import { clawxSelectSessionReader } ' + dependency;
  const managed = resources.source.includes('clawxSelectSessionReader');
  if (managed !== runtime.source.includes('clawxSelectSessionReader') ||
      (managed && (!resources.source.includes(selector) || !resources.source.includes(discovery) ||
        !runtime.source.includes(use))) || !runtime.source.includes(dependency) ||
      !bindings.every(name => resources.source.includes(name))) {
    throw new Error('Unexpected Gateway session reader bindings');
  }
  // Select before claiming the lane, so candidate aliases, close and revocation
  // use the same owner as the read. No new queue or database handle is created.
  const claim = 'const capturedCandidates = candidates.map(';
  edit(resources, 'async function withSessionHistoryWorkerReadCandidates(candidates, operation, lane = historyLane) {', [
    (_, body) => body.includes('historyClearTimeout(lane.idleTimer);') &&
      body.includes('lane.pending++;') && body.includes('lane.pool.run(') &&
      body.includes('lane.pool.closeResources(') && body.includes('lane.pending--;') &&
      body.includes('armDatabaseWorkerIdleRetirement(lane);'),
  ], claim, discovery + '\n\t' + claim);
  // Leave schema-cold reads on discovery. Reuse upstream additionalLane tracking
  // for the extra reference, including errors, cancellation and retirement.
  edit(runtime, admission, [
    (_, body) => body.includes('!hasSqliteDatabaseSchemaAdmissionForPath(options.path)') &&
      body.includes('if (lane !== requestedLane) {') && body.includes('lane.pending++;') &&
      body.includes('additionalLane = lane;') && body.includes('return await run(admit, lane);') &&
      body.includes('additionalLane.pending--;') && body.includes('armDatabaseWorkerIdleRetirement(additionalLane);'),
  ], 'const lane = cold ? targetDiscoveryLane : requestedLane;',
  'const lane = cold ? targetDiscoveryLane : clawxSelectSessionReader(requestedLane, 1);');
  if (!managed) {
    resources.source += '\n' + selector + '\n';
    runtime.source = use + '\n' + runtime.source;
  }
  return runtime;
}

// This is an alternate cache entry, only for the managed SQLite worker. Keep
// all transaction-time checks. The upstream preparation step only imports
// code, so it can be deferred until a command actually requests a guard.
export function sqliteAgentSource(source, readDist) {
  const normalized = source.replaceAll('\r\n', '\n');
  const actor = normalized.match(/if \(isSessionActorCommand\(command\)\) return import\("\.\.\/(session-actor\.worker-[\w-]+\.mjs)"\)/);
  const preload = normalized.match(/await \(await import\("\.\.\/(session-turn-predicate-[\w-]+\.mjs)"\)\)\.prepareSessionTurnPredicates\(\);/);
  if (!actor || !preload) throw new Error('Unexpected SQLite session worker imports');
  const actorSource = readDist(actor[1]).replaceAll('\r\n', '\n');
  const predicate = actorSource.match(/import \{ [\w$]+ as prepareSessionTurnPredicates \} from "\.\/(session-turn-predicate-[\w-]+\.mjs)";/);
  const actorPrepare = actorSource.match(/async prepare\(command\) \{[\s\S]*?\n\t\t\},/g);
  const expected = `async prepare(command) {
			if (command.type === "session.actor.read") return;
			await prepareSessionTurnPredicates();
			if ("turn" in command.input && command.input.turn?.options.voiceTranscript) await prepareVoiceTranscriptCommit();
		},`;
  if (!predicate || actorPrepare?.length !== 1 || actorPrepare[0] !== expected ||
      !readDist(preload[1]).includes('./' + predicate[1])) {
    throw new Error('Unexpected SQLite session actor preparation');
  }
  const checks = readDist(predicate[1]).replaceAll('\r\n', '\n');
  if (!checks.includes('function prepareSessionTurnRouting(predicate, env) {\n\tif (!predicate) return;') ||
      !checks.includes('const guard = options.acceptedResultGuard;\n\tif (!guard) return;') ||
      !normalized.includes('command.input.options.voiceTranscript') ||
      normalized.split(': loadAgentCompoundOperations').length !== 5 ||
      normalized.includes('clawxPlainTurn')) throw new Error('Unexpected SQLite session turn contract');

  // Projection runs before the first turn. It publishes lifecycle rows and
  // never executes the turn kernel. Resets retain their normal preparation.
  const projection = readDist('config/sessions/session-lifecycle-projection.worker.js');
  if (!projection.includes('function commitSessionLifecycleProjection(') ||
      /session-turn|SessionTurn|routingPredicate|acceptedResultGuard/.test(projection)) {
    throw new Error('Unexpected SQLite lifecycle projection contract');
  }
  // A later guarded turn must still prepare its helpers even if the registry
  // already cached its handlers on a plain turn.
  let script = normalized;
  function replace(from, to) {
    if (script.split(from).length !== 2) throw new Error('Unexpected SQLite session anchor: ' + from);
    script = script.replace(from, () => to);
  }
  replace('async function loadAgentCompoundOperations() {', `function clawxPlainTurn(options) {
	return options && !options.acceptedResultGuard && !options.sessionTurnMutation && !options.voiceTranscript;
}
async function loadAgentCompoundOperations(withPredicates = true) {`);
  replace(preload[0], 'if (withPredicates) ' + preload[0]);
  for (const type of ['session.turn.prepare', 'session.turn.commit', 'session.lifecycle.project']) {
    replace('"' + type + '": loadAgentCompoundOperations', '"' + type + '": () => loadAgentCompoundOperations(false)');
  }
  replace('const preparing = registry.prepare(command.type);', `let preparing = registry.prepare(command.type);
			if ((command.type === "session.turn.prepare" || command.type === "session.turn.commit") &&
				!clawxPlainTurn(command.input?.options)) {
				preparing = Promise.resolve(preparing).then(async () => { ${preload[0]} });
			}`);
  replace('await actor.prepare(command);', `const input = command.input;
				if (input && (
					((command.type === "session.actor.acceptInput" || command.type === "session.actor.adoptRun" ||
					  command.type === "session.actor.completeTurn") && (!input.turn || clawxPlainTurn(input.turn.options))) ||
					((command.type === "session.actor.appendTranscriptEvent" || command.type === "session.actor.deliverySettled") &&
					  !("turn" in input))
				)) return;
				await actor.prepare(command);`);
  return source.includes('\r\n') ? script.replaceAll('\n', '\r\n') : script;
}

// These five factories currently opt in to the same 512/32 MiB V8 limits.
// Some of the option objects live for the whole process. Read the cache flag
// when Node takes the options. Only desktop transcript workers retain the
// smaller young generation for later chat and usage queries.
const heapFactories = new Map([
  ['dist/prepared-model-catalog-worker', 'const CATALOG_WORKER_HEAP_LIMITS = {'],
  ['dist/session-transcript-read-pools', 'const SESSION_TRANSCRIPT_WORKER_LIMITS = {'],
  ['dist/sqlite-worker-store', 'worker: createCpuTrackedWorker(carrierUrl, {'],
  ['dist/state/openclaw-state-read-sqlite-worker-store', 'worker: createCpuTrackedWorker(carrierUrl, {'],
  ['dist/infra/sqlite-readonly-openclaw-agent-db', 'worker: createCpuTrackedWorker(carrierUrl, {'],
]);

export function startupWorkerHeap(name, data) {
  const anchor = heapFactories.get(name.replace(/-[\w-]{8}\.mjs$/, ''));
  if (!anchor || !data.includes(anchor)) return data;
  const source = data.toString('utf8');
  const guard = name.startsWith('dist/session-transcript-read-pools-') ? archive + ' || (' + desktopGateway + ')' : archive;
  const property = 'get maxYoungGenerationSizeMb() { return ' + guard + ' ? 8 : 32; }';
  const original = 'maxYoungGenerationSizeMb: 32';
  const normalized = source.replace(property, original);
  const limits = /maxOldGenerationSizeMb: 512,\r?\n\s*maxYoungGenerationSizeMb: 32(?=\s*[,}])/;
  if (normalized.split(anchor).length !== 2 || normalized.split('maxYoungGenerationSizeMb').length !== 2 ||
      !limits.test(normalized.slice(normalized.indexOf(anchor)))) {
    throw new Error('Unexpected Gateway worker heap limits: ' + name);
  }
  return normalized === source ? Buffer.from(source.replace(original, property)) : data;
}

// Archive-only workers also serve requests after the loader detaches. Keep
// pool sizes, job timeouts, transfer lists and old generation limits intact.
const desktopGateway = 'process.parentPort && process.platform === "win32"';

function auxiliaryReader(entry, workerClass, timeout) {
  const anchor = 'workerUrl: resolveRuntimeProcessEntrypointUrl("' + entry + '"),';
  const options = anchor + `\n\t\t...(${desktopGateway} ? { idleTimeoutMs: ${timeout}, workerOptions: { resourceLimits: { maxYoungGenerationSizeMb: 6 } } } : {}),`;
  return [anchor, target => {
    const original = target.source.replace(options, anchor);
    const pool = original.split(anchor)[1]?.split('})')[0];
    if (original.split(anchor).length !== 2 || !pool?.includes('workerClass: "' + workerClass + '"') ||
        /idleTimeoutMs|workerOptions/.test(pool)) {
      throw new Error('Unexpected Gateway auxiliary pool: ' + target.stem);
    }
    target.source = original.replace(anchor, () => options);
  }];
}

function archiveWorker(header, contract) {
  return [header, target => {
    edit(target, header, [
      (_, body) => body.includes('resolveRuntimeWorkerUrl(runtimeProcessEntrypoints.sessionTranscriptArchive)') &&
        body.includes(contract) && body.split('resourceLimits:').length === 2,
    ], 'resourceLimits: { maxOldGenerationSizeMb: 512 },',
    `resourceLimits: { maxOldGenerationSizeMb: 512, ...(${desktopGateway} ? { maxYoungGenerationSizeMb: 6 } : {}) },`);
  }];
}

// Patch archive sources only. The upstream files are also used by standalone
// tools. Check the exact operation and its ownership contract before editing.
const burst = 'burstIdleTimeoutMs: 3e4,';
const shorterBurst = 'get burstIdleTimeoutMs() { return ' + startup + ' ? 1150 : 3e4; },';
const updates = 'function createDeferredGatewayUpdateCheck(params) {';
const refresh = 'function requestCostUsageCacheRefresh(params) {';
const skills = 'workerUrl: resolveRuntimeWorkerUrl(runtimeProcessEntrypoints.skillsDiscovery),';
const archiveEdits = new Map([
  ['dist/disk-budget', auxiliaryReader('sessionDiskBudget', 'reader', 1500)],
  ['dist/builtin-openclaw', auxiliaryReader('providerPromptState', 'compute', 2200)],
  ['dist/git-worker', ['function poolFor(state, command, contentRead) {', (target, header) => {
    edit(target, header, [
      (_, body) => body.includes('runtimeProcessEntrypoints.gitOperations') &&
        body.includes('owner === "workspace" ? "compute" : "writer"') &&
        body.includes('owner === "reads" || owner === "content" ? "reader"'),
    ], 'idleTimeoutMs: 3e4',
    `idleTimeoutMs: ${desktopGateway} && (owner === "reads" || owner === "content" || owner === "workspace") ? 2100 : 3e4`);
  }]],
  ['dist/session-accessor.sqlite-archive', archiveWorker(
    'function createSqliteTranscriptArchiveWorker(workerData, nativeLocations = []) {', 'transferList: [admission.port]')],
  ['dist/session-accessor.sqlite-canonical-worker-pool', archiveWorker(
    'async function withSqliteCanonicalValidationWorkerPool(env, run) {', 'operation: "canonical-validation-pool"')],
  ['dist/openclaw-state-read-worker', ['function createStateReadPool(workerUrl, nativeSource) {', (target, header) => {
    edit(target, header, [
      (_, body) => body.includes('retainedTransport: true') && body.split('databaseAccess: "read-only"').length === 3,
    ], burst, shorterBurst);
  }]],
  ['dist/session-transcript-read-pools', ['function createSessionTranscriptHistoryPool(', (target, header) => {
    edit(target, header, [
      (_, body) => body.includes('idleTimeoutMs: 0,') && body.includes('databaseAccess: "read-only"'),
    ], burst, shorterBurst);
  }]],
  ['dist/sqlite-readonly-worker', ['function armScopedReadWorkerIdle(slot) {', (target, header) => {
    edit(target, header, [
      (source, body) => source.includes('!selected.leased && !selected.quarantined && selected.queued === 0') &&
        body.includes('retireIdleSlot(slot);') && body.includes('slot.idle.unref();'),
    ], '}, SCOPED_READ_WORKER_IDLE_MS));', '}, ' + startup + ' ? 400 : SCOPED_READ_WORKER_IDLE_MS));');
  }]],
  ['dist/refresh', [skills, target => {
    edit(target, 'function pool() {', [
      (source, body) => source.includes('function startPassiveRefresh() {') && body.includes(skills) &&
        body.includes('workerClass: "singleton"') && body.split('workerOptions:').length === (body.includes('get idleTimeoutMs()') ? 2 : 1),
    ], 'idleTimeoutMs: 0', `workerOptions: ${startup} ? { resourceLimits: { maxYoungGenerationSizeMb: 8 } } : undefined,
		get idleTimeoutMs() { return ${startup} ? 3000 : 0; }`);
  }]],
  ['dist/server-startup-post-attach', [updates, target => {
    edit(target, 'async function runGatewayStartupObservers(params) {', [
      (_, body) => body.includes('await prewarmGatewaySessionHistory(params.config, {') &&
        body.includes('recoverSessionSendDeliveries'),
    ], 'includeMaintenance: true,', 'includeMaintenance: !(' + startup + '),');
    // Initialize notices, the watcher and the owner as usual. Only postpone
    // the automatic package-manager probes. Stop must cancel the wait.
    edit(target, updates, [
      (source, body) => source.includes('setTimeout } from "node:timers/promises"') &&
        body.includes('owner?.start()') && body.includes('runWatcher = startUpdateRunWatcher(') &&
        body.includes('if (!stopped && !params.isClosing?.()) await runWithGatewayIndependentRootWorkAdmission('),
    ], 'let stopPromise;', 'let stopPromise;\n\tconst clawxUpdateWait = new AbortController();');
    edit(target, updates, [], 'stopped = true;', 'stopped = true;\n\t\tclawxUpdateWait.abort();');
    const ready = 'await ownerReady;\n\t\t\tawait setImmediate$1();';
    edit(target, updates, [], ready, ready + `
			if (!stopped && ${startup}) {
				await setTimeout(26000, void 0, { ref: false, signal: clawxUpdateWait.signal });
			}`);
  }]],
  ['dist/session-cost-usage-lifetime', ['function startSessionCostUsageProjectionLifetime(params) {', (target, header) => {
    const request = 'work.run(() => requestCostUsageCacheRefresh({';
    edit(target, header, [
      (_, body) => body.includes('for (const agent of agents) refreshAgent(agent.id);') &&
        body.includes('const refreshAgent = (agentId, storePath, sessionFiles, coalesce = false)'),
    ], request, request + '\n\t\t\tclawxBackfill: Boolean(' + startup + ' && !storePath && !sessionFiles),');
  }]],
  ['dist/session-cost-usage-cache-runtime', [refresh, target => {
    // Reuse OpenClaw's cancellable queue. Foreground reads, rebuilds, and
    // individual session publications wake it immediately, without losing
    // the full backfill request or extending its deadline.
    edit(target, refresh, [
      (_, body) => body.includes('existing.resume?.();') && body.includes('runQueuedUsageCostRefresh(state, refreshes, scopeSignal)'),
    ], 'fullRefreshRequested: false,', `fullRefreshRequested: false,
		clawxBackfillAt: params.clawxBackfill ? performance.now() + 16500 : 0,`);
    const merge = 'state.config = params.config ?? state.config;';
    edit(target, 'function mergeUsageCostRefreshRequest(state, params) {', [],
      merge, merge + '\n\tif (!params.clawxBackfill || params.sessionFiles || params.rebuildRows) state.clawxBackfillAt = 0;');
    const flush = 'const state = refreshes.get(key);\n\t\tif (!state) continue;';
    edit(target, 'async function flushPendingUsageCostRefresh(', [(_, body) => body.includes('state.resume?.();')],
      flush, flush + '\n\t\tstate.clawxBackfillAt = 0;');
    const delay = 'if (file === void 0 && (state.readingSessionFiles.size > 0 || state.fullRefreshRequested)';
    edit(target, 'function usageCostRefreshDelay(state, now, file) {', [], delay,
      'if (file === void 0 && state.clawxBackfillAt > now && state.fullRefreshRequested) return state.clawxBackfillAt - now;\n\t' + delay);
  }]],
]);

export function startupWorkerSource(name, data) {
  const rule = archiveEdits.get(name.replace(/-[\w-]{8}\.mjs$/, ''));
  if (!rule || !data.includes(rule[0])) return data;
  const source = data.toString('utf8');
  const target = { stem: name, source: source.replaceAll('\r\n', '\n') };
  rule[1](target, rule[0]);
  const result = source.includes('\r\n') ? target.source.replaceAll('\n', '\r\n') : target.source;
  return result === source ? data : Buffer.from(result);
}

// The shared Gateway pool owns the published snapshots. Retire only its idle
// execution slot through WorkerTaskPool, which releases the capture directory
// and prepares a fresh one on reuse. Keep standalone pools and CLI unchanged.
export function catalogWorkerSource(source) {
  const header = 'var CatalogWorkerTaskPool = class extends WorkerTaskPool {';
  const flag = 'const clawxCatalogHost = Boolean(' + startup + ');';
  const guard = 'Boolean(clawxCatalogHost && assertCurrent && onClose)';
  const timeout = 'idleTimeoutMs: ' + guard + ' ? 1800 : 0,';
  const directory = 'sourceCaptureDirectory: capture.directory,';
  const marker = 'clawxModelCatalog: ' + guard + ',';
  const target = { stem: 'prepared-model-catalog-worker', source: source.replaceAll('\r\n', '\n') };
  const marked = target.source.includes(flag + '\n' + header);
  if (target.source.split('clawxCatalogHost').length !== (marked ? 4 : 1) ||
      target.source.split('clawxModelCatalog').length !== (marked ? 2 : 1) ||
      marked !== target.source.includes(timeout) || marked !== target.source.includes(marker + ' ' + directory)) {
    throw new Error('Unexpected Gateway model catalog marker');
  }
  edit(target, header, [
    (all, body) => body.includes('constructor(env, validateResult, assertCurrent, onClose) {') &&
      body.includes('workerClass: "singleton",') && body.includes('restartOnError: false,') &&
      body.includes('prepareWorker: () => {') && body.includes('releaseResources: capture.release,') &&
      body.split('idleTimeoutMs:').length === 2 && body.includes('workerData: {') &&
      body.includes(directory) && all.split(directory).length === 2 &&
      all.split('new CatalogWorkerTaskPool(').length === 3 &&
      all.includes('pool: new CatalogWorkerTaskPool(input.input.env, (result) => {') &&
      all.includes('}, () => signal.throwIfAborted(), (error) => {') &&
      all.includes('new CatalogWorkerTaskPool(workerInput.input.env, (result) => receiveResult(result))'),
  ], 'idleTimeoutMs: 0,', timeout);
  // The startup cache can detach before the first pool is constructed.
  if (!marked) {
    target.source = target.source.replace(header, flag + '\n' + header)
      .replace(directory, marker + ' ' + directory);
  }
  return source.includes('\r\n') ? target.source.replaceAll('\n', '\r\n') : target.source;
}

export function applyAcpWorkerMemory(root) {
  const header = 'function createStateReadPool(workerUrl, nativeSource) {';
  const reader = chunk(join(root, 'dist'), 'openclaw-state-read-worker', header);
  const timeout = 'idleTimeoutMs: clawxAcpStateReader ? 1250 : SQLITE_IDLE_HANDLE_TTL_MS,';
  const marker = reader.source.includes(acpReader + '\n' + header);
  if (reader.source.split('clawxAcpStateReader').length !== (marker ? 3 : 1) ||
      marker !== reader.source.includes(timeout)) {
    throw new Error('Unexpected ACP state reader marker');
  }
  edit(reader, header, [
    (_, body) => body.includes('return createOwnedWorkerTaskPool({') &&
      body.includes('maxWorkers: resolveStateReadWorkerCount(),') &&
      body.includes('burstIdleTimeoutMs: 3e4,') &&
      body.includes('retainedTransport: true') &&
      body.split('databaseAccess: "read-only"').length === 3 &&
      body.split('databaseAccess:').length === 3 && body.split('idleTimeoutMs:').length === 2,
  ], 'idleTimeoutMs: SQLITE_IDLE_HANDLE_TTL_MS,', timeout);
  if (!marker) reader.source = reader.source.replace(header, acpReader + '\n' + header);
  reader.save();
}

export function applyGatewayWorkerMemory(root) {
  const dist = join(root, 'dist');
  // Only change the timeout. Keep upstream cancellation, admission, rotation,
  // and database cleanup. chat.history also uses projection, so retain both.
  const resources = chunk(dist, 'session-transcript-worker-resources', 'function armDatabaseWorkerIdleRetirement(lane) {');
  edit(resources,
    'function armDatabaseWorkerIdleRetirement(lane) {', [
      source => /const \{[^{}]*maintenanceLane[^{}]*targetDiscoveryLane[^{}]*costRefreshLane[^{}]*\} = createSessionTranscriptWorkerLanes\(\);/.test(source),
      (_, body) => body.includes('historyClearTimeout(lane.idleTimer);') &&
        body.includes('if (lane.nativeSequence <= lane.retiredSequence || lane.pending > 0) return;') &&
        body.includes('rotateDatabaseWorkers(lane).catch(') && body.includes('lane.idleTimer.unref();'),
    ], timer, startupTimer);
  // Keep explicit schedules and the default plugin catalog refresh. The search
  // API still starts its own worker via the regular pool on the first request.
  const prewarm = chunk(dist, 'server-startup-post-attach', 'function scheduleGatewayHandlerPrewarm(params) {');
  edit(prewarm,
    'function scheduleGatewayHandlerPrewarm(params) {', [
      source => source.includes('function gatewayPrewarmItems(getConfig) {') &&
        source.split('name: "memory-search"').length === 2 && source.includes('await prewarmMemorySearchWorker();'),
      (_, body) => body.includes('const item = items[nextIndex++];'),
    ], items, startupItems);
  const runtime = reuseReaders(dist, resources);
  // Validate every chunk before writing any of them, including on re-application.
  for (const target of [resources, runtime, prewarm]) target.save();
}
