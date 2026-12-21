import { app, utilityProcess } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const OPENCLAW_UTILITY_ENTRY_ENV = 'CLAWX_OPENCLAW_ENTRY';
export const OPENCLAW_GATEWAY_CONTROL_ENV = 'CLAWX_OPENCLAW_GATEWAY_CONTROL';
export const OPENCLAW_GATEWAY_SHUTDOWN_REQUEST = 'clawx:gateway:shutdown';
export const OPENCLAW_GATEWAY_SHUTDOWN_RESULT = 'clawx:gateway:shutdown-result';

const OPENCLAW_UTILITY_BOOTSTRAP_FILE = 'openclaw-utility-bootstrap.mjs';
export const OPENCLAW_RUNTIME_COMPAT_FILE = 'openclaw-runtime-compat.mjs';

/**
 * OpenClaw re-executes process.execPath for SQLite readers and migrations.
 * Patching only the utility process is insufficient: spawn-broker starts its
 * own children with captured environments that omit ELECTRON_RUN_AS_NODE.
 * Preload this shim in each runtime child and Worker (even with execArgv: []).
 * Do not set RUN_AS_NODE on utilityProcess.fork itself or use NODE_OPTIONS:
 * the former breaks Electron's utility startup; packaged apps reject the latter.
 */
export const OPENCLAW_RUNTIME_COMPAT_SOURCE = String.raw`
import childProcess from 'node:child_process';
import fs from 'node:fs';
import workerThreads from 'node:worker_threads';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const compatUrl = import.meta.url;
const normalize = (value) => {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};
const isRuntime = (command) => typeof command === 'string' && normalize(command) === normalize(process.execPath);
const withPreload = (args) => args.some((arg, i) =>
  arg === '--import=' + compatUrl || (arg === '--import' && args[i + 1] === compatUrl)
) ? [...args] : ['--import', compatUrl, ...args];
const nodeEnv = (env) => ({ ...(env ?? process.env), ELECTRON_RUN_AS_NODE: '1' });
const startupCacheKey = 'clawx.gateway.startup-cache.v1';
const startupInspections = [
  'dist/state/openclaw-state-ownership.worker.js',
  'dist/infra/sqlite-readonly-location.worker.js',
];

const hidden = (options) => options?.windowsHide === undefined ? { ...options, windowsHide: true } : options;

function withRuntime(args) {
  if (!isRuntime(args[0])) return args;
  const next = [...args];
  if (!Array.isArray(next[1])) {
    if (next[1] == null && next.length > 2) next[1] = [];
    else next.splice(1, 0, []);
  }
  next[1] = withPreload(next[1]);
  const options = next[2];
  if (typeof options === 'function') next.splice(2, 0, { env: nodeEnv() });
  else next[2] = { ...options, env: nodeEnv(options?.env) };
  if (process.platform === 'win32' && workerThreads.getEnvironmentData(startupCacheKey) &&
      startupInspections.some(name =>
        next[1].includes(path.join(path.dirname(process.execPath), 'resources/openclaw', name)))) {
    next[2].env.CLAWX_STARTUP_INSPECTION = '1';
  }
  return next;
}

// Windows gives every console child of a console-less parent (utility process,
// windowsHide-forked node.exe) its own visible console unless it is hidden.
function withHiddenWindow(args, hasArgs) {
  const next = [...args];
  const index = hasArgs && (Array.isArray(next[1]) || (next[1] == null && next.length > 2)) ? 2 : 1;
  const options = next[index];
  if (typeof options === 'function') next.splice(index, 0, hidden());
  else if (options == null || typeof options === 'object') next[index] = hidden(options ?? undefined);
  return next;
}

for (const [method, hasArgs] of [
  ['spawn', true],
  ['spawnSync', true],
  ['execFile', true],
  ['execFileSync', true],
  ['exec', false],
  ['execSync', false],
]) {
  const original = childProcess[method];
  const prepare = (args) => withHiddenWindow(hasArgs ? withRuntime(args) : args, hasArgs);
  const patched = function (...args) {
    return original.apply(this, prepare(args));
  };
  const custom = original[promisify.custom];
  if (typeof custom === 'function') {
    Object.defineProperty(patched, promisify.custom, {
      value: (...args) => custom(...prepare(args)),
    });
  }
  childProcess[method] = patched;
}
const originalFork = childProcess.fork;
childProcess.fork = function (modulePath, args, options) {
  if (!Array.isArray(args)) {
    options = args ?? options;
    args = [];
  }
  if (!options?.execPath || isRuntime(options.execPath)) {
    options = {
      ...options,
      env: nodeEnv(options?.env),
      execArgv: withPreload(options?.execArgv ?? process.execArgv),
    };
    if (process.platform === 'win32' && workerThreads.isMainThread &&
        workerThreads.getEnvironmentData(startupCacheKey + '.gateway') === true &&
        (modulePath instanceof URL ? fileURLToPath(modulePath) : modulePath) ===
          path.join(path.dirname(process.execPath), 'resources/openclaw', 'dist/state/openclaw-agent-schema-inspection.worker.js')) {
      options.env.CLAWX_STARTUP_INSPECTION = '1';
    }
  }
  return originalFork.call(this, modulePath instanceof URL ? fileURLToPath(modulePath) : modulePath, args, hidden(options));
};
// Node 24's native recursive rmSync descends into Windows directory junctions
// and deletes their targets. Plugin captures junction node_modules/openclaw to
// the bundled runtime, so removing a capture emptied the ClawX installation.
if (process.platform === 'win32') {
  const originalRmSync = fs.rmSync;
  const unlinkLink = (target) => {
    try {
      fs.unlinkSync(target);
    } catch (error) {
      if (error?.code === 'ENOENT') return;
      if (error?.code !== 'EPERM' && error?.code !== 'EISDIR') throw error;
      fs.rmdirSync(target);
    }
  };
  const unlinkNestedLinks = (directory) => {
    let entries;
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch (error) {
      if (error?.code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries) {
      if (!entry.isSymbolicLink() && !entry.isDirectory()) continue;
      const target = path.join(directory, entry.name);
      const stat = fs.lstatSync(target, { throwIfNoEntry: false });
      if (stat?.isSymbolicLink()) unlinkLink(target);
      else if (stat?.isDirectory()) unlinkNestedLinks(target);
    }
  };
  fs.rmSync = function (target, options) {
    if (options?.recursive && (typeof target === 'string' || target instanceof URL)) {
      const file = target instanceof URL ? fileURLToPath(target) : target;
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (stat?.isSymbolicLink()) return unlinkLink(file);
      if (stat?.isDirectory()) unlinkNestedLinks(file);
    }
    return originalRmSync.call(this, target, options);
  };
}

const OriginalWorker = workerThreads.Worker;
workerThreads.Worker = class extends OriginalWorker {
  constructor(filename, options) {
    // Node rejects the ACP process's V8 limit when explicitly passed to a Worker.
    const args = options?.execArgv ?? process.execArgv.filter(arg => arg !== '--max-semi-space-size=2');
    super(filename, { ...options, execArgv: withPreload(args) });
  }
};
syncBuiltinESMExports();

// Limit cache loading to managed processes in the installed runtime.
if (process.platform === 'win32') {
  const bin = path.dirname(process.execPath);
  const bundledNode = path.basename(bin).toLowerCase() === 'bin' &&
    path.basename(path.dirname(bin)).toLowerCase() === 'resources' && path.basename(process.execPath).toLowerCase() === 'node.exe';
  const root = bundledNode ? path.join(bin, '..', 'openclaw') : path.join(bin, 'resources', 'openclaw');
  const acp = bundledNode && workerThreads.isMainThread && typeof process.send === 'function' &&
    process.env.OPENCLAW_EMBEDDED_IN === 'ClawX' && process.argv[2] === 'acp' &&
    process.argv[1] === path.join(root, 'openclaw.mjs');
  const gateway = workerThreads.isMainThread && process.env.CLAWX_OPENCLAW_GATEWAY_CONTROL === '1' &&
    process.env.CLAWX_OPENCLAW_ENTRY === path.join(root, 'openclaw.mjs');
  const inspection = workerThreads.isMainThread && process.env.CLAWX_STARTUP_INSPECTION === '1' &&
    (startupInspections.some(name => process.argv[1] === path.join(root, name)) ||
      (typeof process.send === 'function' && process.argv[1] === path.join(root, 'dist/state/openclaw-agent-schema-inspection.worker.js')));
  delete process.env.CLAWX_STARTUP_INSPECTION;
  const worker = !workerThreads.isMainThread && workerThreads.getEnvironmentData(startupCacheKey) && [
    'infra/sqlite-store.worker.js', 'state/openclaw-state-read.worker.js',
    'state/openclaw-state-lease-heartbeat.worker.js', 'config/sessions/session-transcript.worker.js',
    'agents/prepared-model-catalog.worker.js', 'skills/runtime/discovery.worker.js',
    'extensions/memory-core/memory-search.worker.js',
  ].some(name => process.argv[1] === path.join(root, 'dist', name));
  const catalog = !workerThreads.isMainThread && workerThreads.workerData?.clawxModelCatalog === true &&
    process.argv[1] === path.join(root, 'dist', 'agents', 'prepared-model-catalog.worker.js');
  if (gateway || inspection || worker || acp || catalog) {
    try {
      const { pathToFileURL } = await import('node:url');
      const cache = await import(pathToFileURL(path.join(root, 'gateway-cache-runtime.mjs')).href);
      if (acp) await cache.installAcp();
      else cache.install(gateway);
    } catch { /* Original files remain available, including during an update. */ }
  }
}

if (process.env.OPENCLAW_DEBUG === '1') {
  const previousPrepare = Error.prepareStackTrace;
  const MAX_CHAIN_DEPTH = 4;
  const MAX_CHAIN_ERRORS = 8;
  // V8 does not re-enter prepareStackTrace for stacks read while formatting,
  // so nested errors are expanded here rather than by their own stack hook.
  const expanded = new WeakSet();
  const active = new Set();
  const indent = (text) => String(text).split('\n').join('\n    ');
  const header = (error) => {
    try {
      return Error.prototype.toString.call(error);
    } catch {
      return 'Error';
    }
  };
  const describe = (value, depth) => {
    try {
      if (!(value instanceof Error)) {
        return typeof value === 'string' ? value : String(JSON.stringify(value) ?? value);
      }
      if (active.has(value)) return header(value) + ' [circular]';
      const text = String(value.stack || header(value));
      return expanded.has(value) ? text : text + chain(value, depth);
    } catch {
      return Object.prototype.toString.call(value);
    }
  };
  const chain = (error, depth) => {
    if (!error || typeof error !== 'object' || depth >= MAX_CHAIN_DEPTH) return '';
    let errors;
    let cause;
    try {
      errors = Array.isArray(error.errors) ? error.errors : undefined;
      cause = error.cause;
    } catch {
      return '';
    }
    active.add(error);
    try {
      const parts = [];
      for (const [index, entry] of (errors ?? []).slice(0, MAX_CHAIN_ERRORS).entries()) {
        parts.push('\n  [errors[' + index + ']] ' + indent(describe(entry, depth + 1)));
      }
      if (errors && errors.length > MAX_CHAIN_ERRORS) {
        parts.push('\n  [errors] ' + (errors.length - MAX_CHAIN_ERRORS) + ' more');
      }
      if (cause !== undefined && !errors?.includes(cause)) {
        parts.push('\n  [cause] ' + indent(describe(cause, depth + 1)));
      }
      return parts.join('');
    } finally {
      active.delete(error);
    }
  };
  Error.prepareStackTrace = (error, frames) => {
    const stack = typeof previousPrepare === 'function'
      ? previousPrepare(error, frames)
      : header(error) + frames.map((frame) => '\n    at ' + frame).join('');
    if (typeof stack !== 'string' || active.has(error)) return stack;
    expanded.add(error);
    return stack + chain(error, 0);
  };
}
`;

/** Private to the explicitly opted-in Gateway child; never inherited by runtime children. */
export const OPENCLAW_GATEWAY_CONTROL_SOURCE = `
let releaseGatewayControl = () => {};
const gatewayControlEnabled = process.env.${OPENCLAW_GATEWAY_CONTROL_ENV} === '1';
delete process.env.${OPENCLAW_GATEWAY_CONTROL_ENV};
if (gatewayControlEnabled && process.parentPort) {
  // Workers may ask this Gateway's main thread for its verified Windows boot
  // identity. The hint carries no identity and cannot cross a process boundary.
  if (process.platform === 'win32') setEnvironmentData('clawx.gateway.windowsBootIdentity.v1', true);
  const parentPort = process.parentPort;
  let shutdownRequested = false;
  let shutdownError;
  const onParentMessage = ({ data }) => {
    if (data?.type !== '${OPENCLAW_GATEWAY_SHUTDOWN_REQUEST}' || typeof data.requestId !== 'string') return;
    const reply = (accepted, reason) => {
      try {
        parentPort.postMessage({
          type: '${OPENCLAW_GATEWAY_SHUTDOWN_RESULT}', requestId: data.requestId, accepted, reason,
        });
      } catch {
        // The parent may already be gone. Do not interrupt runtime cleanup
        // because the optional acknowledgement can no longer be delivered.
      }
    };
    if (shutdownRequested) {
      reply(!shutdownError, shutdownError);
      return;
    }
    if (process.listenerCount('SIGTERM') === 0) {
      reply(false, 'SIGTERM handler is not installed');
      return;
    }
    shutdownRequested = true;
    try {
      // Windows process.kill/UtilityProcess.kill terminates without invoking
      // the runtime's JS cleanup. Emit to its installed signal handlers instead.
      process.emit('SIGTERM');
    } catch {
      shutdownError = 'SIGTERM handler failed';
    }
    reply(!shutdownError, shutdownError);
  };
  parentPort.on('message', onParentMessage);
  releaseGatewayControl = () => parentPort.off('message', onParentMessage);
}
`;

export const OPENCLAW_UTILITY_BOOTSTRAP_SOURCE = [
  `import './${OPENCLAW_RUNTIME_COMPAT_FILE}';`,
  "import { pathToFileURL } from 'node:url';",
  "import { setEnvironmentData } from 'node:worker_threads';",
  `const entry = process.env.${OPENCLAW_UTILITY_ENTRY_ENV};`,
  `delete process.env.${OPENCLAW_UTILITY_ENTRY_ENV};`,
  'if (!entry) {',
  `  console.error('[clawx] ${OPENCLAW_UTILITY_ENTRY_ENV} is required to launch OpenClaw');`,
  '  process.exit(1);',
  '}',
  'process.argv[1] = entry;',
  OPENCLAW_GATEWAY_CONTROL_SOURCE,
  'await import(pathToFileURL(entry).href);',
  // 10.10 awaits CLI cleanup, then sets exitCode instead of calling exit().
  // Electron utility processes do not exit when Node's event loop drains,
  // even without a parent-port listener. Finish only after the entry resolved
  // and its stdout/stderr writes drained; a running Gateway has no exitCode.
  'if (process.parentPort && process.exitCode !== undefined) {',
  '  releaseGatewayControl();',
  '  await Promise.all([process.stdout, process.stderr].map((stream) => new Promise((done) => {',
  '    if (!stream || stream.destroyed || !stream.writable) return done();',
  "    stream.write('', () => done());",
  '  })));',
  '  process.exit(process.exitCode);',
  '}',
  '',
].join('\n');

function ensureSource(filePath: string, source: string): void {
  try {
    if (readFileSync(filePath, 'utf8') === source) return;
  } catch {
    // Missing or unreadable generated source must be written before launch.
  }
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, source, 'utf8');
}

/** Write the runtime compat shim for direct `--import` preloads; returns its path. */
export function ensureOpenClawRuntimeCompat(directory: string = app.getPath('userData')): string {
  const compatPath = path.join(directory, OPENCLAW_RUNTIME_COMPAT_FILE);
  ensureSource(compatPath, OPENCLAW_RUNTIME_COMPAT_SOURCE);
  return compatPath;
}

export function ensureOpenClawUtilityBootstrap(directory: string = app.getPath('userData')): string {
  ensureOpenClawRuntimeCompat(directory);
  const bootstrapPath = path.join(directory, OPENCLAW_UTILITY_BOOTSTRAP_FILE);
  ensureSource(bootstrapPath, OPENCLAW_UTILITY_BOOTSTRAP_SOURCE);
  return bootstrapPath;
}

/**
 * Fork OpenClaw with Node-mode compatibility throughout its runtime process tree.
 * OPENCLAW_DEBUG only changes OpenClaw's CLI failure output: without it a
 * startup failure prints "The CLI command failed." with no reason or stack.
 */
export function forkOpenClawUtilityProcess(
  entryScript: string,
  args: string[],
  options: Electron.ForkOptions,
  control: { gatewayShutdownControl?: boolean } = {},
): Electron.UtilityProcess {
  const env: NodeJS.ProcessEnv = {
    ...(options.env ?? process.env),
    OPENCLAW_DEBUG: '1',
    [OPENCLAW_UTILITY_ENTRY_ENV]: entryScript,
  };
  // Only the owned Gateway launcher opts in. Doctor and other commands must
  // not acquire a control listener from an inherited environment variable.
  delete env[OPENCLAW_GATEWAY_CONTROL_ENV];
  if (control.gatewayShutdownControl) env[OPENCLAW_GATEWAY_CONTROL_ENV] = '1';
  // Unlike Node's child_process APIs, Electron's native env conversion rejects
  // undefined values (e.g. an absent cron migration manifest) before spawning.
  // Keep empty strings: they intentionally clear inherited proxy settings.
  for (const key of Object.keys(env)) {
    if (env[key] === undefined) delete env[key];
  }
  return utilityProcess.fork(ensureOpenClawUtilityBootstrap(), args, {
    ...options,
    env,
  });
}
