import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { getEnvironmentData, Worker } from 'node:worker_threads';
import { buildGatewayCache, sqliteCronSource } from '../scripts/gateway-cache.mjs';
import { directoryImports } from '../scripts/gateway-layout.mjs';
import { catalogWorkerSource } from '../scripts/gateway-worker-memory.mjs';
import { compareRuns, instrumentation, pluginInventory, readLoads, readRuntimeShim, verifySqliteCron } from '../scripts/gateway-verify.mjs';

const key = 'clawx.gateway.startup-cache.v1';
const readyFile = 'dist/system-ca-warmup-CAYp6HWI.mjs';
const catalogFile = 'dist/prepared-model-catalog-worker-NewHash9.mjs';
const catalogSource = `const process = { parentPort: {} };
class WorkerTaskPool {
  constructor(options) { this.options = options; }
}
var CatalogWorkerTaskPool = class extends WorkerTaskPool {
  constructor(env, validateResult, assertCurrent, onClose) {
    super({
      workerClass: "singleton",
      idleTimeoutMs: 0,
      restartOnError: false,
      prepareWorker: () => {
        assertCurrent?.();
        const capture = env.capture();
        return { releaseResources: capture.release, options: {
          workerData: { sourceCaptureDirectory: capture.directory, }
        } };
      },
      validateResult
    });
    this.onClose = onClose;
  }
};
export function shared(input, signal) {
  return { pool: new CatalogWorkerTaskPool(input.input.env, (result) => {
    input.receive(result);
  }, () => signal.throwIfAborted(), (error) => {
    input.close(error);
  }) };
}
export function standalone(workerInput, receiveResult) {
  return new CatalogWorkerTaskPool(workerInput.input.env, (result) => receiveResult(result));
}`.replaceAll('\n', '\r\n');
function fixture(t, packaged = false) {
  const home = mkdtempSync(join(tmpdir(), 'gateway-cache-'));
  const root = packaged ? join(home, 'resources', 'openclaw') : home;
  t.after(() => {
    globalThis[Symbol.for(key)]?.();
    rmSync(home, { recursive: true, force: true });
  });
  const file = name => join(root, name);
  const url = name => pathToFileURL(file(name)).href;
  const write = (name, value) => writeFileSync(file(name), value);
  for (const dir of ['dist/extensions/demo', 'dist/config/sessions', 'node_modules/semver']) {
    mkdirSync(file(dir), { recursive: true });
  }
  write('package.json', '{"type":"module","version":"2026.10.10"}');
  write('node_modules/semver/package.json', '{"type":"commonjs"}');
  write('node_modules/semver/index.js', 'module.exports = 17');
  write('dist/extensions/demo/plugin.js', 'export default 12');
  write('dist/entry.js', 'export { default } from "./dep.mjs"; import "./extensions/demo/plugin.js";');
  write('dist/dep.mjs', 'export default import.meta.url');
  write(readyFile, 'export function ready(params){params.startupTrace?.mark("sidecars.ready");}');
  write(catalogFile, catalogSource);
  write('dist/node-compile-cache-env-BKjFxzRG.mjs', [
    'export function resolve(env) {',
    '  if (env.NODE_COMPILE_CACHE !== void 0) return env;',
    '  return { ...env, NODE_COMPILE_CACHE: "automatic" };',
    '}',
  ].join('\n'));
  write('dist/gateway-prewarm.js', [
    'export function boot(opts, minimalTestGateway, publishSystemEventStoreConfig) {',
    '  const cfgAtStart = {};',
    '  publishSystemEventStoreConfig(cfgAtStart);',
    '}',
  ].join('\n'));
  write('dist/session-transcript-worker-resources-BMyxCX4S.mjs', [
    'export const g = { pending: 0, nativeSequence: 0, retiredSequence: 0 };',
    'export const requests = [];',
    'export async function v(paths, operation, lane) {',
    '  function runRead(input) { requests.push({paths, input, lane}); }',
    '  return await operation({',
    '  });',
    '}',
    'const targetDiscoveryLane = g, withSessionHistoryWorkerReadCandidates = v;',
    'export { targetDiscoveryLane as newLane, withSessionHistoryWorkerReadCandidates as newReaders };',
  ].join('\n'));
  write('dist/config/sessions/session-transcript.worker.js', [
    'export async function dispatch(input) {',
    '  const request = input;',
    '  return request;',
    '}',
  ].join('\n'));
  write('dist/combined-store-topology.worker-CuRVeAwi.mjs',
    'export function readCombinedSessionStoreTopology(){throw new Error("unexpected database read");}');
  return { root, write, file, url };
}

const cronSource = `import { x2 as resolveFailoverReasonFromError } from "./failover-error-NewHash1.mjs";
function resolveCronRunErrorReason(error, provider, classification) {
\tif (classification?.kind === "permanent" || classification?.kind === "aborted") return;
\tif (classification?.kind === "reason") return classification.reason;
\tif (!provider?.trim()) return;
\treturn resolveFailoverReasonFromError(error, provider) ?? void 0;
}
export { resolveCronRunErrorReason as classify };`;

test('only the managed shared catalog pool retires idle workers and preserves capture ownership', async t => {
  const { root, file, write, url } = fixture(t);
  const cli = catalogFile.replace('NewHash9', 'NewHash8');
  write(cli, 'export * from "./prepared-model-catalog-worker-NewHash9.mjs";');
  buildGatewayCache(root);
  assert.equal(readFileSync(file(catalogFile), 'utf8'), catalogSource);
  const raw = await import(url(catalogFile) + '?uncached');
  const events = [];
  const input = { input: { env: { capture: () => ({ release: () => events.push('released') }) } },
    receive: value => events.push(value), close: error => events.push(error) };
  const signal = { throwIfAborted: () => events.push('checked') };
  assert.equal(raw.shared(input, signal).pool.options.idleTimeoutMs, 0);
  (await import(url('gateway-cache-runtime.mjs'))).install(true);
  const cached = await import(url(cli));
  globalThis[Symbol.for(key)]();
  const standalone = cached.standalone(input).options;
  assert.equal(standalone.idleTimeoutMs, 0);
  assert.equal(standalone.prepareWorker().options.workerData.clawxModelCatalog, false);
  const { pool } = cached.shared(input, signal);
  assert.equal(pool.options.idleTimeoutMs, 1800);
  assert.equal(pool.options.restartOnError, false);
  const first = pool.options.prepareWorker();
  assert.equal(first.options.workerData.clawxModelCatalog, true);
  first.releaseResources();
  pool.options.prepareWorker().releaseResources();
  pool.options.validateResult('accepted');
  pool.onClose('closed');
  assert.deepEqual(events, ['checked', 'released', 'checked', 'released', 'accepted', 'closed']);
});

test('catalog transform preserves CRLF, rejects changed ownership and incomplete patches', t => {
  const { root, file, write } = fixture(t);
  const patched = catalogWorkerSource(catalogSource);
  assert.equal(catalogWorkerSource(patched), patched);
  assert.doesNotMatch(patched, /(?<!\r)\n/);
  assert.throws(() => catalogWorkerSource(patched.replace('1800', '1')), /catalog marker/);
  const original = readFileSync(file(readyFile), 'utf8');
  for (const field of ['releaseResources', 'restartOnError', 'signal.throwIfAborted', 'idleTimeoutMs']) {
    write(catalogFile, catalogSource.replace(field, 'changed'));
    assert.throws(() => buildGatewayCache(root), /Unexpected Gateway worker/);
    assert.equal(readFileSync(file(readyFile), 'utf8'), original);
  }
});

test('only managed Gateway SQLite workers delay cron fallback, including after cache release', async t => {
  const { root, file, write, url } = fixture(t);
  mkdirSync(file('dist/infra'));
  const classifier = 'dist/run-error-reason-NewHash2.mjs';
  const original = cronSource.replaceAll('\n', '\r\n');
  write(classifier, original);
  write('dist/failover-error-NewHash1.mjs', `
    globalThis.loads = (globalThis.loads ?? 0) + 1;
    export function x2(error, provider) { return provider + '/' + error; }
  `);
  const program = `
    import { parentPort } from 'node:worker_threads';
    import { install } from '../../gateway-cache-runtime.mjs';
    install(false);
    const { classify } = await import('../run-error-reason-NewHash2.mjs');
    const before = globalThis.loads ?? 0;
    globalThis[Symbol.for('${key}')]?.();
    const fast = [classify('x'), classify('x', 'p', {kind:'permanent'}), classify('x', 'p', {kind:'aborted'}),
      classify('x', 'p', {kind:'reason', reason:'timeout'})];
    const after = globalThis.loads ?? 0;
    const slow = [classify('one', 'a'), classify('two', 'b')];
    parentPort.postMessage({ before, fast, after, slow, loads: globalThis.loads });
  `;
  const sqlite = 'dist/infra/sqlite-store.worker.js';
  const other = 'dist/infra/other.worker.js';
  for (const path of [sqlite, other]) write(path, program);
  const build = () => buildGatewayCache(root, new Map([[classifier, 'module']]));
  const first = build();
  assert.equal(first.files[classifier][4][3], 'module');
  assert.equal(build().sha256, first.sha256);
  assert.equal(readFileSync(file(classifier), 'utf8'), original);
  const { install } = await import(url('gateway-cache-runtime.mjs'));
  async function check(path, eager) {
    const worker = new Worker(file(path));
    const [msg] = await once(worker, 'message', { signal: AbortSignal.timeout(5000) });
    assert.deepEqual(msg, { before: eager, fast: [undefined, undefined, undefined, 'timeout'],
      after: eager, slow: ['a/one', 'b/two'], loads: 1 });
  }
  install(true);
  await check(sqlite, 0);
  await check(other, 1);
  globalThis[Symbol.for(key)]();
  assert.equal(getEnvironmentData(key + '.gateway'), undefined);
  install(true, true);
  await check(sqlite, 1);
  globalThis[Symbol.for(key)]();
  await check(sqlite, 1);
});

test('a changed cron fallback import or call must not silently replace another binding', () => {
  for (const changed of [
    cronSource.replace('failover-error-', 'other-'),
    cronSource.replace('error, provider) ??', 'error, provider, extra) ??'),
    cronSource.replace('provider?.trim()', 'false'),
    cronSource + '\nresolveFailoverReasonFromError();',
  ]) assert.throws(() => sqliteCronSource(changed), /classifier contract/);
});

test('packaging rejects asynchronous provider graphs before the fallback can be needed', t => {
  const { root, write } = fixture(t);
  const name = 'dist/run-error-reason-NewHash2.mjs';
  const dep = 'dist/failover-error-NewHash1.mjs';
  write(name, cronSource);
  write(dep, 'export const x2 = () => "rate_limit";');
  const { files } = buildGatewayCache(root, new Map([[name, 'module']]));
  const env = { SystemRoot: process.env.SystemRoot, HOME: root, TEMP: root, TMP: root };
  assert.throws(() => verifySqliteCron(root, {}, root, env), /Expected one/);
  verifySqliteCron(root, files, root, env);
  write(dep, 'await Promise.resolve(); export const x2 = () => "rate_limit";');
  assert.throws(() => verifySqliteCron(root, files, root, env), /not synchronous/);
});

const host = join(import.meta.dirname, '..');
const agentInspector = 'dist/state/openclaw-agent-schema-inspection.worker.js';

// The desktop shim patches Node builtins. Run it in a separate process so
// worker state and platform overrides never leak into the test runner.
function checkInspectionShim({ root, write }, checks) {
  write('shim.mjs', readRuntimeShim(host));
  write('check.mjs', `
    import assert from 'node:assert/strict';
    import childProcess from 'node:child_process';
    import workerThreads from 'node:worker_threads';
    import { join } from 'node:path';
    import { pathToFileURL } from 'node:url';
    const file = name => join(import.meta.dirname, name);
    const entry = file('resources/openclaw/${agentInspector}');
    Object.defineProperty(process, 'platform', { value: 'win32', writable: true });
    process.execPath = file('ClawX.exe');
    ${checks}
  `);
  const child = spawnSync(process.execPath, ['check.mjs'], {
    cwd: root, windowsHide: true, encoding: 'utf8', timeout: 10_000,
    env: { SystemRoot: process.env.SystemRoot, HOME: root, TEMP: root, TMP: root },
  });
  assert.equal(child.status, 0, child.stderr);
}

test('only the managed Windows Gateway marks its own forked Agent inspector during startup', t => {
  checkInspectionShim(fixture(t), `
    childProcess.fork = (path, args, options) => options.env;
    workerThreads.setEnvironmentData('${key}.gateway', true);
    await import('./shim.mjs');
    const { fork } = childProcess;
    const env = Object.freeze({ keep: 'yes' });
    const nodeEnv = { ...env, ELECTRON_RUN_AS_NODE: '1' };
    const marked = { ...nodeEnv, CLAWX_STARTUP_INSPECTION: '1' };
    assert.deepEqual(fork(pathToFileURL(entry), { env }), marked);
    assert.deepEqual(fork(entry, { env }), marked);
    assert.deepEqual(fork(file('${agentInspector}'), { env }), nodeEnv);
    assert.deepEqual(fork(entry, { env, execPath: 'external' }), env);
    process.platform = 'linux';
    assert.deepEqual(fork(entry, { env }), nodeEnv);
    process.platform = 'win32';
    workerThreads.isMainThread = false;
    assert.deepEqual(fork(entry, { env }), nodeEnv);
    workerThreads.isMainThread = true;
    workerThreads.setEnvironmentData('${key}.gateway', undefined);
    assert.deepEqual(fork(entry, { env }), nodeEnv);
  `);
});

test('the Agent inspector consumes the flag and requires both the bundled entry and IPC', t => {
  const files = fixture(t);
  mkdirSync(files.file('resources/openclaw'), { recursive: true });
  files.write('resources/openclaw/gateway-cache-runtime.mjs',
    'export const calls = []; export function install(main) { calls.push(main); }');
  checkInspectionShim(files, `
    const { calls } = await import('./resources/openclaw/gateway-cache-runtime.mjs');
    let runId = 0;
    async function run(path, ipc, mark) {
      process.argv[1] = path;
      process.send = ipc ? () => {} : undefined;
      if (mark) process.env.CLAWX_STARTUP_INSPECTION = '1';
      await import('./shim.mjs?' + ++runId);
      assert.equal(process.env.CLAWX_STARTUP_INSPECTION, undefined);
    }
    await run(file('${agentInspector}'), true, true);
    await run(entry, false, true);
    await run(entry, true, false);
    assert.deepEqual(calls, []);
    await run(entry, true, true);
    assert.deepEqual(calls, [false]);
  `);
});

test('Windows packaging awaits one Gateway verification and follows compatible releases', t => {
  const { root, write, file } = fixture(t);
  const after = readFileSync(join(host, 'scripts/after-pack.cjs'), 'utf8');
  assert.equal(after.match(/await buildGatewayCacheVerified\(openclawRoot\)/g)?.length, 1);
  assert.match(after, /if \(platform === 'win32'\) \{\s*const \{ buildGatewayCacheVerified \} = await import\('\.\/gateway-verify\.mjs'\);\s*await buildGatewayCacheVerified\(openclawRoot\);/);
  const shim = readRuntimeShim(host);
  assert.match(shim, /openclaw-state-read\.worker\.js/);
  assert.match(shim, /sqlite-readonly-location\.worker\.js/);
  assert.match(shim, /openclaw-state-ownership\.worker\.js/);
  assert.match(shim, /openclaw-agent-schema-inspection\.worker\.js/);
  write('package.json', '{"version":"2027.1.1"}');
  mkdirSync(file('dist/state'));
  write(agentInspector, 'import "../inspection-NewHash1.mjs";');
  write('dist/inspection-NewHash1.mjs', 'export default 1;');
  const archive = buildGatewayCache(root).files;
  assert.ok(archive['dist/entry.js']);
  assert.ok(archive[agentInspector]);
  assert.ok(archive['dist/inspection-NewHash1.mjs']);
});

test('handles changed chunk names, re-export facades, CRLF, aliases and new dynamic modules', t => {
  const { root, file, write } = fixture(t);
  const names = [readyFile, 'dist/session-transcript-worker-resources-BMyxCX4S.mjs',
    'dist/node-compile-cache-env-BKjFxzRG.mjs', 'dist/combined-store-topology.worker-CuRVeAwi.mjs'];
  for (const old of names) {
    const next = old.replace(/-[\w-]{8}\.mjs$/, '-Next_987.mjs');
    renameSync(file(old), file(next));
    write(next, readFileSync(file(next), 'utf8').replaceAll('\n', '\r\n'));
  }
  write('dist/session-transcript-worker-resources-Other123.mjs', 'export { targetDiscoveryLane } from "./dep.mjs";');
  write('dist/collector-Future12.mjs', 'export default 1;');
  write('dist/chat-send-external-entry-Future13.mjs', 'export default 3;');
  write('dist/introduced-in-next-release.mjs', 'export default 2;');
  const trace = new Map([['dist/introduced-in-next-release.mjs', 'module'],
    ['dist/extensions/demo/plugin.js', 'module'], ['../outside.mjs', 'module']]);
  const cache = buildGatewayCache(root, trace);
  assert.equal(cache.files['dist/introduced-in-next-release.mjs'][3], 'module');
  assert.equal(cache.files['dist/collector-Future12.mjs'][3], 'module');
  assert.equal(cache.files['dist/chat-send-external-entry-Future13.mjs'][3], 'module');
  assert.equal(cache.files['dist/extensions/demo/plugin.js'], undefined);
  assert.equal(cache.files['../outside.mjs'], undefined);
  assert.match(readFileSync(file('dist/gateway-prewarm.js'), 'utf8'),
    /resources-Next_987\.mjs.*newLane: lane, newReaders: withReaders/);
  assert.match(readFileSync(file('dist/config/sessions/session-transcript.worker.js'), 'utf8'), /topology.worker-Next_987/);
  assert.doesNotMatch(readFileSync(file('dist/session-transcript-worker-resources-Next_987.mjs'), 'utf8'), /(?<!\r)\n/);
  assert.equal(buildGatewayCache(root, trace).sha256, cache.sha256);
});

test('ambiguous or incompatible runtime sources block packaging before any patch', t => {
  const { root, file, write } = fixture(t);
  const ready = readFileSync(file(readyFile), 'utf8');
  write('dist/system-ca-warmup-Copy1234.mjs', ready);
  assert.throws(() => buildGatewayCache(root), /system-ca-warmup.*found 2/);
  write('dist/system-ca-warmup-Copy1234.mjs', 'export {};');
  write('dist/session-transcript-worker-resources-BMyxCX4S.mjs', 'export {};');
  assert.throws(() => buildGatewayCache(root), /session-transcript-worker-resources.*found 0/);
  assert.equal(readFileSync(file(readyFile), 'utf8'), ready);
});

test('directory exports follow renamed imports and fall back on an unknown layout', () => {
  const api = [
    'import { x as groups, o as peers } from "../../directory-New_0123.mjs";',
    'import { y as normalizeTelegramMessagingTarget } from "../../text-Future12.mjs";',
    'export { peers as listTelegramDirectoryPeersFromConfig, groups as listTelegramDirectoryGroupsFromConfig, normalizeTelegramMessagingTarget };',
  ].join('\r\n');
  assert.match(directoryImports(api), /x as listTelegramDirectoryGroupsFromConfig.*directory-New_0123/);
  assert.match(directoryImports(api), /y as normalizeTelegramMessagingTarget.*text-Future12/);
  assert.equal(directoryImports(api.replace('o as peers', 'o as missing')), undefined);
  assert.equal(directoryImports(api.replace('directory-New_0123', '../outside')), undefined);
});

test('the release gate rejects failed services, changed plugins, missing methods and low coverage', () => {
  const log = 'plugins.gateway-load.plugin.demo loadMs=3 loadFailedCount=0.0 registerMs=1 registerFailedCount=0.0\n' +
    'sidecars.plugin-services.summary serviceCount=1.0 startedCount=1.0 failedCount=0.0';
  const inventory = pluginInventory(log);
  assert.throws(() => pluginInventory(log.replace('registerFailedCount=0', 'registerFailedCount=1')));
  assert.throws(() => pluginInventory(log.replace('startedCount=1', 'startedCount=0')));
  const run = { inventory, methods: ['health'], sources: new Map([['dist/lib.js', 'module']]),
    hits: 99, total: 100, release: 'ready', fallbacks: 0 };
  const files = { 'dist/lib.js': [0, 0, 1, 'module'] };
  compareRuns(run, run, files);
  assert.throws(() => compareRuns(run, run, {}), /missing or changed/);
  for (const change of [{ inventory: {} }, { methods: [] }, { hits: 0 }, { total: 0 },
    { release: undefined }, { release: 'timeout' }, { fallbacks: 1 }]) {
    assert.throws(() => compareRuns(run, { ...run, ...change }, files));
  }
});

test('packaging rejects a corrupt block after 50 hits even if the active hit rate exceeds 98%', t => {
  const { root, file, write } = fixture(t, true);
  const imports = Array.from({ length: 47 }, (_, i) => {
    write('dist/hit-' + i + '.mjs', 'export default ' + i);
    return 'import "./dist/hit-' + i + '.mjs";';
  });
  write('dist/entry.js', 'export default 1');
  write('dist/last.mjs', 'export default 2; //' + 'x'.repeat(42_000));
  write('dist/late.mjs', 'export default 3');
  write('openclaw.mjs', [
    'import "./dist/entry.js";',
    'import { ready } from "./' + readyFile + '";',
    ...imports,
    'if ((await import("./dist/last.mjs")).default !== 2) throw Error("fallback failed");',
    'ready({});',
    'await import("./dist/late.mjs");',
  ].join('\n'));
  const { files, indexSize } = buildGatewayCache(root, new Map([['dist/last.mjs', 'module']]));
  const reference = { sources: new Map([['dist/entry.js', 'module']]) };
  function run(name) {
    const home = file(name);
    mkdirSync(home);
    const probe = instrumentation(host, root, home);
    const setup = join(home, 'setup.mjs');
    writeFileSync(setup, "Object.defineProperty(process, 'platform', { value: 'win32' });");
    const entry = file('openclaw.mjs');
    const child = spawnSync(process.execPath, ['--import', pathToFileURL(setup).href, '--import', probe, entry], {
      cwd: home, windowsHide: true, encoding: 'utf8', timeout: 10_000,
      env: { SystemRoot: process.env.SystemRoot, HOME: home, TEMP: home, TMP: home,
        CLAWX_OPENCLAW_GATEWAY_CONTROL: '1', CLAWX_OPENCLAW_ENTRY: entry },
    });
    assert.equal(child.status, 0, child.stderr);
    // Expired inspection processes and worker threads have independent windows.
    const expired = JSON.stringify(['dist/late.mjs', 'module', false, false]);
    writeFileSync(join(home, child.pid + '-1.loads'), expired);
    writeFileSync(join(home, (child.pid + 1) + '-0.loads'), expired);
    return readLoads(home, child.pid);
  }
  const good = run('good');
  assert.equal(good.total, 51);
  assert.equal(good.hits, 51);
  assert(good.sources.has('dist/late.mjs'));
  compareRuns(reference, good, files);

  const archive = readFileSync(file('clawx-startup.blocks'));
  const { blocks } = JSON.parse(archive.subarray(0, indexSize));
  archive[indexSize + blocks[files['dist/last.mjs'][0]][0]] ^= 1;
  write('clawx-startup.blocks', archive);
  const bad = run('bad');
  assert.equal(bad.hits, 50);
  assert.equal(bad.total, 52);
  assert.equal(bad.release, 'fallback');
  assert.equal(bad.fallbacks, 2);
  assert.throws(() => compareRuns(reference, bad, files), /lost before readiness/);
});

test('keeps ESM URLs, CommonJS exports and live plugin files, and releases at readiness', async t => {
  const { root, write, url, file } = fixture(t);
  const { files, sha256 } = buildGatewayCache(root);
  assert.equal(buildGatewayCache(root).sha256, sha256);
  assert.equal(files['dist/extensions/demo/plugin.js'], undefined);
  const { install } = await import(url('gateway-cache-runtime.mjs'));
  install(true);
  const status = getEnvironmentData(key);
  assert.equal(Atomics.load(status, 0), 0);
  write('dist/dep.mjs', 'throw new Error("read outside cache")');
  write('node_modules/semver/index.js', 'module.exports = 100');
  write('dist/extensions/demo/plugin.js', 'export default 13');
  assert.equal((await import(url('dist/entry.js'))).default, url('dist/dep.mjs'));
  assert.equal(createRequire(file('openclaw.mjs'))('semver'), 17);
  assert.equal((await import(url('dist/extensions/demo/plugin.js'))).default, 13);
  (await import(url(readyFile))).ready({});
  assert.equal(getEnvironmentData(key), undefined);
  assert.equal(Atomics.load(status, 0), 1);
  assert.equal(globalThis[Symbol.for(key)], undefined);
});

for (const part of ['index', 'block']) {
  test('falls back to the original files on a corrupt ' + part, async t => {
    const { root, file, write, url } = fixture(t);
    const { indexSize } = buildGatewayCache(root);
    const archive = readFileSync(file('clawx-startup.blocks'));
    archive[part === 'index' ? 0 : indexSize] ^= 1;
    write('clawx-startup.blocks', archive);
    write('dist/entry.js', 'export default 14');
    (await import(url('gateway-cache-runtime.mjs'))).install(true);
    assert.equal((await import(url('dist/entry.js'))).default, 14);
    assert.equal(getEnvironmentData(key), undefined);
  });
}

test('a nested worker inherits the cache only before readiness', async t => {
  const { root, file, url, write } = fixture(t);
  buildGatewayCache(root);
  write('nested.mjs', [
    "import { parentPort } from 'node:worker_threads';",
    "import { install } from './gateway-cache-runtime.mjs';",
    'install(false);',
    'parentPort.postMessage(Boolean(globalThis[Symbol.for(' + JSON.stringify(key) + ')]));',
  ].join('\n'));
  write('parent.mjs', [
    "import { parentPort, Worker } from 'node:worker_threads';",
    "parentPort.on('message', () => {",
    "  const child = new Worker(new URL('./nested.mjs', import.meta.url));",
    "  child.on('message', value => parentPort.postMessage(value));",
    '});',
  ].join('\n'));
  (await import(url('gateway-cache-runtime.mjs'))).install(true);
  const worker = new Worker(file('parent.mjs'));
  t.after(() => worker.terminate());
  const query = async () => {
    const result = once(worker, 'message', { signal: AbortSignal.timeout(5000) });
    worker.postMessage('spawn');
    return (await result)[0];
  };
  assert.equal(await query(), true);
  (await import(url(readyFile))).ready({});
  assert.equal(await query(), false);
  await worker.terminate();
});

test('a replacement catalog worker gets a local five-second window with file fallback', async t => {
  const { root, file, write } = fixture(t);
  const entry = 'dist/agents/prepared-model-catalog.worker.js';
  mkdirSync(file('dist/agents'));
  const probe = [
    "import { parentPort, getEnvironmentData } from 'node:worker_threads';",
    "import { install } from '../../gateway-cache-runtime.mjs';",
    'const key = ' + JSON.stringify(key) + ';',
    'const active = () => Boolean(globalThis[Symbol.for(key)]);',
    'let stop, delay;',
    'const original = globalThis.setTimeout;',
    'globalThis.setTimeout = (fn, ms) => { stop = fn; delay = ms; return { unref() {} }; };',
    'try { install(false); } finally { globalThis.setTimeout = original; }',
    'const state = [active(), delay, getEnvironmentData(key), getEnvironmentData(key + ".gateway")];',
    'const { default: value } = await import("../dep.mjs");',
    'stop?.();',
    'parentPort.postMessage([...state, value, active()]);',
  ].join('\n');
  write(entry, probe);
  write('dist/agents/other.js', probe);
  write('dist/dep.mjs', 'export default "cache";');
  buildGatewayCache(root);
  write('dist/dep.mjs', 'export default "disk";');
  async function run(name, managed) {
    const worker = new Worker(file(name), { workerData: { clawxModelCatalog: managed } });
    try {
      return (await once(worker, 'message', { signal: AbortSignal.timeout(5000) }))[0];
    } finally { await worker.terminate(); }
  }
  const fallback = [false, undefined, undefined, undefined, 'disk', false];
  assert.deepEqual(await run(entry, false), fallback);
  assert.deepEqual(await run('dist/agents/other.js', true), fallback);
  assert.deepEqual(await run(entry, true), [true, 5000, undefined, undefined, 'cache', false]);
  write('clawx-startup.blocks', 'corrupt');
  assert.deepEqual(await run(entry, true), fallback);
});

test('a standalone inspection releases its cache without waiting for the Gateway broadcast', async t => {
  const { root, url } = fixture(t);
  buildGatewayCache(root);
  const { install } = await import(url('gateway-cache-runtime.mjs'));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  install(false);
  assert.equal(getEnvironmentData(key), undefined);
  t.mock.timers.tick(4999);
  assert.equal(typeof globalThis[Symbol.for(key)], 'function');
  t.mock.timers.tick(1);
  assert.equal(globalThis[Symbol.for(key)], undefined);
});

test('an ACP client shares a short cache window with its threads without a readiness message', async t => {
  const { root, url } = fixture(t);
  buildGatewayCache(root);
  const { installAcp } = await import(url('gateway-cache-runtime.mjs'));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // No boot identity helper in this fixture. The original OS reader stays available.
  await installAcp();
  const state = getEnvironmentData(key);
  assert.equal(Atomics.load(state, 0), 0);
  t.mock.timers.tick(5000);
  assert.equal(Atomics.load(state, 0), 1);
  assert.equal(getEnvironmentData(key), undefined);
  assert.equal(globalThis[Symbol.for(key)], undefined);
});

test('desktop sidecars notify the parent immediately and keep the archive for early RPC workers', async t => {
  const { root, url } = fixture(t);
  buildGatewayCache(root);
  const messages = [];
  const original = Object.getOwnPropertyDescriptor(process, 'parentPort');
  Object.defineProperty(process, 'parentPort', {
    configurable: true, value: { postMessage: message => messages.push(message) },
  });
  t.after(() => {
    if (original) Object.defineProperty(process, 'parentPort', original);
    else delete process.parentPort;
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  (await import(url('gateway-cache-runtime.mjs'))).install(true);
  const status = getEnvironmentData(key);
  (await import(url(readyFile))).ready({});
  assert.deepEqual(messages, [{ type: 'clawx:gateway:probe' }]);
  t.mock.timers.tick(6999);
  assert.equal(Atomics.load(status, 0), 0);
  t.mock.timers.tick(1);
  assert.equal(Atomics.load(status, 0), 1);
  assert.equal(getEnvironmentData(key), undefined);
  assert.equal(globalThis[Symbol.for(key)], undefined);
});

test('the desktop can release its schema import hook before running a database check', async t => {
  const { root, url, file } = fixture(t);
  buildGatewayCache(root);
  const { install } = await import(url('gateway-cache-runtime.mjs'));
  const release = install(false);
  assert.equal(typeof release, 'function');
  try {
    assert.equal(install(false), undefined);
    assert.equal(createRequire(file('openclaw.mjs'))('semver'), 17);
  } finally {
    release();
  }
  assert.equal(globalThis[Symbol.for(key)], undefined);
  assert.equal(getEnvironmentData(key), undefined);
});

test('only suppress automatic SQLite cache writes while the Gateway source cache is active', async t => {
  const { root, url } = fixture(t);
  buildGatewayCache(root);
  const { resolve } = await import(url('dist/node-compile-cache-env-BKjFxzRG.mjs'));
  assert.equal(resolve({}).NODE_COMPILE_CACHE, 'automatic');
  (await import(url('gateway-cache-runtime.mjs'))).install(true);
  const env = { OTHER: 'test' };
  assert.equal(resolve(env), env);
  assert.equal(resolve({ NODE_COMPILE_CACHE: 'custom' }).NODE_COMPILE_CACHE, 'custom');
  (await import(url(readyFile))).ready({});
  assert.equal(resolve({}).NODE_COMPILE_CACHE, 'automatic');
});

test('topology hint imports code through the idle discovery lane without a store or query', async t => {
  const { root, url } = fixture(t);
  buildGatewayCache(root);
  (await import(url('gateway-cache-runtime.mjs'))).install(true);
  const { boot } = await import(url('dist/gateway-prewarm.js'));
  const { g: lane, requests } = await import(url('dist/session-transcript-worker-resources-BMyxCX4S.mjs'));
  const run = async (opts = {}, minimal = false) => {
    boot(opts, minimal, () => {});
    await new Promise(resolve => setImmediate(resolve));
  };
  await run({ updateCanary: true });
  await run({}, true);
  lane.pending++;
  await run();
  lane.pending--;
  lane.rotation = Promise.resolve();
  await run();
  lane.rotation = undefined;
  lane.nativeSequence++;
  await run();
  lane.retiredSequence++;
  assert.equal(requests.length, 0);
  assert.throws(() => boot({}, false, () => { throw new Error('admission failed'); }), /admission failed/);
  await run();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].lane, lane);
  assert.deepEqual(requests[0].paths, []);
  const { dispatch } = await import(url('dist/config/sessions/session-transcript.worker.js'));
  assert.deepEqual(await dispatch(requests[0].input), { ok: true, value: true });
  const ordinary = { kind: 'combined-store-topology' };
  assert.equal(await dispatch(ordinary), ordinary);
  (await import(url(readyFile))).ready({});
  await run();
  assert.equal(requests.length, 1);
});

test('plugin hints are bounded, skip dependencies and never execute plugins', async t => {
  const { root, file, write } = fixture(t);
  mkdirSync(file('dist/extensions/openai/node_modules'), { recursive: true });
  const fail = 'throw new Error("unwanted plugin execution")';
  write('dist/extensions/openai/node_modules/dependency.js', fail);
  for (let i = 0; i < 7; i++) write('dist/extensions/openai/asset' + i + '.js', fail);
  assert.equal(buildGatewayCache(root).pluginCount, 7);
  const worker = new Worker(file('gateway-cache-plugins.mjs'));
  const [status] = await once(worker, 'exit');
  assert.equal(status, 0);
});
