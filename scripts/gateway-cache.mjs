import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import * as zlib from 'node:zlib';
import { chunkName, directoryImports, locateChunk, resolveExport } from './gateway-layout.mjs';
import { catalogWorkerSource, sqliteAgentSource, startupWorkerHeap, startupWorkerSource } from './gateway-worker-memory.mjs';

const loader = 'gateway-cache-runtime.mjs';
const pluginWorker = 'gateway-cache-plugins.mjs';
const profile = 'gateway-cache-profile.json';
const key = 'clawx.gateway.startup-cache.v1';
const digest = buffer => createHash('sha256').update(buffer).digest('hex');

function insertOnce(source, anchor, addition) {
  if (source.includes(addition)) return source;
  if (source.split(anchor).length !== 2) throw new Error('Gateway startup cache anchor changed: ' + anchor);
  return source.replace(anchor, () => anchor + addition);
}

export function isCacheSource(name) {
  return /^(?:openclaw\.mjs|(?:dist|node_modules)\/(?:[\w@.+-]+\/)*[\w@.+-]+\.[cm]?js)$/.test(name) &&
    !name.includes('..') && !name.includes('/extensions/') && name !== 'dist/clawx-telegram-directory.mjs';
}

// Profiled dynamic imports are roots. Follow only static relative OpenClaw
// imports. Third-party JS uses the nearest package.json module type.
function collect(root, { tops, groups }, observed) {
  const sources = new Map();
  function add(name, format) {
    if (sources.has(name) || !isCacheSource(name)) return;
    const file = join(root, name);
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return;
    const data = readFileSync(file);
    sources.set(name, { format, data });
    if (name.startsWith('node_modules/')) return;
    const deps = /(?:\bfrom\s*|\bimport\s*)["'](\.\.?\/[\w./-]+\.m?js)["']/g;
    for (const [, specifier] of data.toString().matchAll(deps)) {
      add(posix.join(posix.dirname(name), specifier), 'module');
    }
  }
  function scan(folder, type) {
    const dir = join(root, folder);
    if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return;
    const pkg = join(dir, 'package.json');
    if (existsSync(pkg)) type = JSON.parse(readFileSync(pkg, 'utf8')).type ?? 'commonjs';
    for (const f of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
      const name = folder + '/' + f.name;
      if (f.isDirectory() && f.name !== 'node_modules') scan(name, type);
      if (f.isFile() && /\.[cm]?js$/.test(name)) {
        add(name, name.endsWith('.mjs') ? 'module' : name.endsWith('.cjs') ? 'commonjs' : type);
      }
    }
  }
  // Keep hints for paths not exercised by the blank packaging profile.
  const families = new Map();
  for (const name of tops) {
    if (!name.endsWith('-*.mjs')) {
      add(name, 'module');
      continue;
    }
    const dir = posix.dirname(name);
    if (!families.has(dir)) {
      const base = join(root, dir);
      const entries = lstatSync(base, { throwIfNoEntry: false })?.isDirectory() ? readdirSync(base).sort() : [];
      families.set(dir, entries);
    }
    for (const file of families.get(dir)) {
      if (chunkName(file) === posix.basename(name)) add(dir + '/' + file, 'module');
    }
  }
  for (const pkg of groups) scan('node_modules/' + pkg, 'commonjs');
  for (const [name, format] of observed) {
    if (!['module', 'commonjs'].includes(format) || !isCacheSource(name)) continue;
    if (!sources.has(name)) add(name, format);
    if (sources.has(name)) sources.get(name).format = format;
  }
  return sources;
}

// Only consider files that ship with this build. Keep discovery metadata
// first, then the files hashed for the default set of bundled plugins.
function pluginFiles(root) {
  const base = join(root, 'dist/extensions');
  if (!existsSync(base)) return [];
  const names = new Set();
  const add = name => {
    if (names.size < 512 && /^[\w./-]+$/.test(name) && !name.includes('..')) {
      names.add('dist/extensions/' + name);
    }
  };
  const dirs = readdirSync(base, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
  for (const id of dirs) {
    for (const file of ['package.json', 'index.js', 'setup-entry.js', 'openclaw.plugin.json', 'doctor-contract-api.js']) {
      if (lstatSync(join(base, id, file), { throwIfNoEntry: false })?.isFile()) add(id + '/' + file);
    }
  }
  function visit(folder) {
    for (const item of readdirSync(join(base, folder), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      if (names.size >= 512) break;
      if (item.isFile()) add(folder + '/' + item.name);
      if (item.isDirectory() && !['node_modules', '.git', '.hg', '.svn'].includes(item.name)) {
        visit(folder + '/' + item.name);
      }
    }
  }
  for (const id of ['openai', 'xai', 'anthropic', 'browser', 'memory-core', 'telegram', 'lmstudio',
    'canvas', 'cua-computer', 'device-pair', 'file-transfer', 'geolocation', 'github', 'linux-node', 'ollama', 'talk-voice']) {
    if (dirs.includes(id)) visit(id);
  }
  return [...names];
}

// The two callers of resolveNodeCompileCacheEnv in this build launch the
// SQLite store and inspection workers. On a fresh install these workers flush
// thousands of tiny V8 files synchronously, even with the source cache active.
// Preserve explicit cache settings and normal behavior outside startup.
const cacheGuard = '\n\tif (globalThis[Symbol.for("' + key + '")]) return env;';
const warmKind = 'clawx-preload-session-topology';
const startTopology = (resources, lane, readers) => [
  '',
  '\t\t// Code only. Keep all session reads at the original admission point.',
  '\t\tif (!opts.updateCanary && !minimalTestGateway && globalThis[Symbol.for("' + key + '")]) {',
  '\t\t\tvoid import("' + resources + '").then(({ ' + lane + ': lane, ' + readers + ': withReaders }) => {',
  '\t\t\t\tif (lane.pending || lane.rotation || lane.nativeSequence > lane.retiredSequence) return;',
  '\t\t\t\treturn withReaders([], owner => owner.preloadTopology(), lane);',
  '\t\t\t}).catch(() => {});',
  '\t\t}',
].join('\n');
const preloadTask = topology => [
  '',
  '\tif (request.kind === "' + warmKind + '") {',
  '\t\tawait import("../../' + topology + '");',
  '\t\treturn { ok: true, value: true };',
  '\t}',
].join('\n');

function patchStartupTasks(dist) {
  const guard = 'if (env.NODE_COMPILE_CACHE !== void 0) return env;';
  const compile = locateChunk(dist, 'node-compile-cache-env', s => s.includes(guard));
  const resources = locateChunk(dist, 'session-transcript-worker-resources',
    s => s.includes('return await operation({') && s.includes('withSessionHistoryWorkerReadCandidates'));
  const topology = locateChunk(dist, 'combined-store-topology.worker', s => s.includes('readCombinedSessionStoreTopology'));
  const owner = readFileSync(join(dist, resources), 'utf8');
  const lane = resolveExport(owner, 'targetDiscoveryLane');
  const readers = resolveExport(owner, 'withSessionHistoryWorkerReadCandidates');
  // Use the existing discovery pool's retirement, database custody and
  // cancellation logic. A normal request still imports and runs the reader.
  const changes = [
    [compile, guard, cacheGuard],
    ['gateway-prewarm.js', 'publishSystemEventStoreConfig(cfgAtStart);', startTopology('./' + resources, lane, readers)],
    [resources, 'return await operation({',
      '\n\t\t\t\tpreloadTopology: () => runRead({ kind: "' + warmKind + '" }, 128),'],
    ['config/sessions/session-transcript.worker.js', 'const request = input;', preloadTask(topology)],
  ].map(([relative, anchor, addition]) => {
    const file = join(dist, relative);
    const before = readFileSync(file, 'utf8');
    const newline = before.includes('\r\n') ? '\r\n' : '\n';
    return { file, before, after: insertOnce(before, anchor, addition.replaceAll('\n', newline)) };
  });
  for (const { file, before, after } of changes) {
    if (before !== after) writeFileSync(file, after);
  }
}

// Bundle only the three functions the desktop target picker imports. Reuse
// the exact bindings from Telegram's API, without bundling the plugin itself.
export function buildTelegramDirectory(root) {
  const dist = join(root, 'dist');
  const entry = join(dist, 'extensions', 'telegram', 'api.js');
  if (!existsSync(entry)) return;
  const api = readFileSync(entry, 'utf8');
  const contents = directoryImports(api);
  if (!contents) {
    console.warn('[after-pack] Keeping the original Telegram directory API');
    return;
  }
  const { buildSync } = createRequire(import.meta.url)('esbuild');
  const { outputFiles } = buildSync({
    stdin: { contents, resolveDir: dist },
    absWorkingDir: dist, platform: 'node', format: 'esm', target: 'node24',
    bundle: true, treeShaking: true, minifySyntax: true, keepNames: true, write: false,
    banner: { js: "import { createRequire as __deskRequire } from 'node:module'; const require = __deskRequire(import.meta.url);" },
  });
  writeFileSync(join(dist, 'clawx-telegram-directory.mjs'), outputFiles[0].contents);
}

// Cron recovery also handles successes and already-classified failures. Keep the
// original classifier synchronous, but load the provider graph only on fallback.
// Only the archive gets an alternate source. Never change the on-disk module.
export function sqliteCronSource(source) {
  const header = /^import \{ ([a-zA-Z_$][\w$]*) as resolveFailoverReasonFromError \} from "(\.\/failover-error-[\w-]+\.mjs)";$/m;
  const match = header.exec(source);
  const call = 'return resolveFailoverReasonFromError(error, provider) ?? void 0;';
  if (!match || source.split('resolveFailoverReasonFromError').length !== 3 ||
      !source.includes('function resolveCronRunErrorReason(error, provider, classification) {') ||
      !source.replaceAll('\r\n', '\n').includes('if (!provider?.trim()) return;\n\t' + call) ||
      source.includes('clawxRequire')) {
    throw new Error('Unexpected SQLite cron error classifier contract');
  }
  const [, binding, path] = match;
  return source.replace(header, 'import { createRequire as clawxRequire } from "node:module";')
    .replace(call, () => 'return clawxRequire(import.meta.url)("' + path + '").' + binding + '(error, provider) ?? void 0;');
}

export function buildGatewayCache(root, observed = new Map()) {
  if (!zlib.zstdCompressSync) throw new Error('Gateway startup cache requires Node 24 with Zstandard');
  const dist = join(root, 'dist');
  const signal = 'params.startupTrace?.mark("sidecars.ready");';
  const catalog = 'dist/' + locateChunk(dist, 'prepared-model-catalog-worker',
    s => s.includes('var CatalogWorkerTaskPool = class extends WorkerTaskPool {'));
  const catalogData = Buffer.from(catalogWorkerSource(readFileSync(join(root, catalog), 'utf8')));
  const readyPath = join(dist, locateChunk(dist, 'system-ca-warmup', s => s.includes(signal)));
  const ready = readFileSync(readyPath, 'utf8');
  const newline = ready.includes('\r\n') ? '\r\n' : '\n';
  const patched = insertOnce(ready, signal, (
    '\n\tif (globalThis[Symbol.for("' + key + '")]) {' +
    '\n\t\ttry { process.parentPort?.postMessage({ type: "clawx:gateway:probe" }); } catch {}' +
    '\n\t\tglobalThis[Symbol.for("' + key + '")]("ready");' +
    '\n\t}').replaceAll('\n', newline));
  patchStartupTasks(dist);
  buildTelegramDirectory(root);
  if (ready !== patched) writeFileSync(readyPath, patched);

  const inputs = JSON.parse(readFileSync(new URL(profile, import.meta.url), 'utf8'));
  const files = Object.create(null);
  const blocks = [], chunks = [], parts = [];
  let size = 0, offset = 0;
  function flush() {
    if (!size) return;
    const raw = Buffer.concat(parts.splice(0));
    const compressed = zlib.zstdCompressSync(raw);
    blocks.push([offset, compressed.length, size, digest(compressed)]);
    chunks.push(compressed);
    offset += compressed.length;
    size = 0;
  }
  function append(data, format) {
    // Startup imports revisit distant blocks. Smaller blocks reduce wasted
    // decompression when only a few source files from a block are requested.
    if (size + data.length > 40 * 1024) flush();
    const location = [blocks.length, size, data.length, format];
    parts.push(data);
    size += data.length;
    return location;
  }
  for (const [name, { data, format }] of collect(root, inputs, observed)) {
    const source = startupWorkerHeap(name, name === catalog ? catalogData : data);
    const entry = append(startupWorkerSource(name, source), format);
    files[name] = entry;
    if (format === 'module' && /^dist\/run-error-reason-[\w-]+\.mjs$/.test(name) &&
        data.includes('function resolveCronRunErrorReason(')) {
      entry.push(append(Buffer.from(sqliteCronSource(data.toString('utf8'))), format));
    } else if (name === 'dist/state/openclaw-agent-execution.worker.js' && format === 'module') {
      const source = sqliteAgentSource(data.toString('utf8'), file => readFileSync(join(dist, file), 'utf8'));
      entry.push(append(Buffer.from(source), format));
    }
  }
  if (files[catalog]?.[3] !== 'module') throw new Error('Gateway model catalog missing from startup cache');
  flush();
  const index = Buffer.from(JSON.stringify({ files, blocks }));
  const plugins = pluginFiles(root);
  const meta = { sha256: digest(index), indexSize: index.length, size: index.length + offset, pluginCount: plugins.length };
  if (plugins.length >= 6) {
    const worker = readFileSync(new URL(pluginWorker, import.meta.url), 'utf8');
    writeFileSync(join(root, pluginWorker), worker.replace('/* CLAWX_PLUGIN_FILES */ []', JSON.stringify(plugins)));
  }
  const source = readFileSync(new URL(loader, import.meta.url), 'utf8');
  const marker = '/* CLAWX_ARCHIVE */ null';
  if (source.split(marker).length !== 2) throw new Error('Missing Gateway cache metadata slot');
  writeFileSync(join(root, 'clawx-startup.blocks'), Buffer.concat([index, ...chunks]));
  writeFileSync(join(root, loader), source.replace(marker, JSON.stringify(meta)));
  console.log('[after-pack] Gateway startup cache', Object.keys(files).length, 'modules,', meta.size, 'bytes');
  return { files, ...meta };
}
