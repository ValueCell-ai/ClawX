import { createHash } from 'node:crypto';
import { channel as diagnosticsChannel } from 'node:diagnostics_channel';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import * as modules from 'node:module';
import { fileURLToPath } from 'node:url';
import { BroadcastChannel, getEnvironmentData, isMainThread, setEnvironmentData, Worker, workerData } from 'node:worker_threads';
import * as zlib from 'node:zlib';

// The packager inserts the digest of the archive made from this exact build.
const expected = /* CLAWX_ARCHIVE */ null;
const key = 'clawx.gateway.startup-cache.v1';
const gatewayKey = key + '.gateway';
const release = Symbol.for(key);
const root = new URL('./', import.meta.url).href;

// The embedded ACP client is a separate Node process. Its threads share only
// its own validated OS observation. No lock identity comes from the host env.
export async function installAcp() {
  if (!isMainThread || globalThis[release]) return;
  install(true, true);
  if (!globalThis[release]) return;
  try {
    const helper = await import('./dist/clawx-windows-gateway-boot-identity.mjs');
    if (typeof helper.prepareClawxWindowsBootIdentity !== 'function') return;
    setEnvironmentData('clawx.gateway.windowsBootIdentity.v1', true);
    helper.prepareClawxWindowsBootIdentity();
  } catch {
    // An older host may only support the original synchronous OS lookup.
  }
}

export function install(main, acp = false) {
  if (!expected || !modules.registerHooks || !zlib.zstdDecompressSync || globalThis[release]) return;
  // A long-lived worker can create a nested thread after the ready broadcast.
  const status = main ? new Int32Array(new SharedArrayBuffer(4)) : getEnvironmentData(key);
  // Only a managed catalog replacement gets a fresh, thread-local cache
  // window. Never republish startup state to its children or the Gateway.
  const detached = !isMainThread && (!status || Atomics.load(status, 0));
  if (detached && (workerData?.clawxModelCatalog !== true ||
      process.argv[1] !== fileURLToPath(new URL('dist/agents/prepared-model-catalog.worker.js', import.meta.url)))) return;
  const file = new URL('./clawx-startup.blocks', import.meta.url);
  let installed = false;
  let fd = openSync(file, 'r');
  const read = (pos, length) => {
    const buffer = Buffer.allocUnsafe(length);
    for (let offset = 0; offset < length;) {
      const n = readSync(fd, buffer, offset, length - offset, pos + offset);
      if (!n) throw new Error('Incomplete Gateway cache read');
      offset += n;
    }
    return buffer;
  };
  try {
    if (fstatSync(fd).size !== expected.size) return;
    const index = read(0, expected.indexSize);
    if (digest(index) !== expected.sha256) return;
    enable(main, acp, detached, status, read, JSON.parse(index.toString('utf8')), () => {
      if (fd !== undefined) closeSync(fd);
      fd = undefined;
    });
    installed = true;
    // A desktop schema import is synchronous. Its caller releases the hook
    // in finally, before executing any database check.
    if (!main && isMainThread) return globalThis[release];
  } finally {
    if (!installed && fd !== undefined) closeSync(fd);
  }
}

const digest = data => createHash('sha256').update(data).digest('hex');

function enable(main, acp, detached, status, read, { files, blocks }, dispose) {
  // The Gateway bootstrap removes its control environment flag before spawning
  // workers. Only the managed Gateway can pass this marker to its SQLite pool.
  const sqlite = !isMainThread && getEnvironmentData(gatewayKey) === true &&
    process.features.require_module && process.argv[1] === fileURLToPath(new URL('dist/infra/sqlite-store.worker.js', import.meta.url));
  const cache = new Map();
  let retainedBytes = 0;
  function source([id, start, length]) {
    let block = cache.get(id);
    if (!block) {
      const [offset, bytes, rawSize, hash] = blocks[id];
      const compressed = read(expected.indexSize + offset, bytes);
      if (digest(compressed) !== hash) throw new Error('Invalid Gateway cache block');
      block = zlib.zstdDecompressSync(compressed, { maxOutputLength: rawSize });
      if (block.length !== rawSize) throw new Error('Incomplete Gateway cache block');
      // Bound memory in bytes even for individual modules larger than a block.
      if (block.length <= 3 * 1024 * 1024) {
        while (retainedBytes + block.length > 3 * 1024 * 1024) {
          const oldest = cache.keys().next().value;
          retainedBytes -= cache.get(oldest).length;
          cache.delete(oldest);
        }
        cache.set(id, block);
        retainedBytes += block.length;
      }
    }
    return block.toString('utf8', start, start + length);
  }

  const lookup = url => url.startsWith(root) && Object.hasOwn(files, url.slice(root.length))
    ? files[url.slice(root.length)] : undefined;
  const hooks = modules.registerHooks({
    resolve(specifier, context, next) {
      // Package exports, CJS resolution, import attributes and plugins stay with Node.
      if (context.parentURL?.startsWith(root) && specifier.startsWith('.') &&
          /\.(?:mjs|js)$/.test(specifier) && !context.importAttributes?.type) {
        const url = new URL(specifier, context.parentURL).href;
        if (lookup(url)?.[3] === 'module') return { url, format: 'module', shortCircuit: true };
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      const entry = lookup(url);
      if (entry && (!context.format || context.format === entry[3]) && !context.importAttributes?.type) {
        try {
          return { shortCircuit: true, format: entry[3], source: source(sqlite && entry[4] ? entry[4] : entry) };
        } catch {
          stop('fallback');
        }
      }
      return next(url, context);
    },
  });

  // Inspection children have their own PID and cannot hear the broadcast.
  // Bound their cache lifetime even when a read-only child stays alive.
  let channel, timer;
  function stop(reason) {
    if (globalThis[release] !== stop) return;
    // The desktop starts its first history and model workers just after
    // admission. Let them use the same archive, without delaying readiness.
    if (main && reason === 'ready' && process.parentPort) {
      clearTimeout(timer);
      timer = setTimeout(stop, 7_000, 'grace').unref();
      return;
    }
    if (main) Atomics.store(status, 0, 1);
    delete globalThis[release];
    hooks.deregister();
    cache.clear();
    dispose();
    setEnvironmentData(key, undefined);
    if (main && !acp) setEnvironmentData(gatewayKey, undefined);
    clearTimeout(timer);
    if (main) channel?.postMessage('ready');
    channel?.close();
    // Only the packaging probe subscribes. Short-lived readers can expire
    // normally before the Gateway is ready, unlike a corrupt cache block.
    if ((main && !acp) || reason === 'fallback') {
      diagnosticsChannel(key + '.release').publish(reason ?? 'stopped');
    }
  }
  globalThis[release] = stop;
  try {
    if (!detached && (main || !isMainThread)) {
      setEnvironmentData(key, status);
      if (main && !acp) setEnvironmentData(gatewayKey, true);
      channel = new BroadcastChannel(key + '.' + process.pid);
      if (!main) channel.onmessage = stop;
      channel.unref();
      if (Atomics.load(status, 0)) return stop();
    }
    timer = setTimeout(stop, acp || detached || (!main && isMainThread) ? 5_000 : 120_000, 'timeout').unref();
  } catch (error) {
    stop();
    throw error;
  }
  if (main && !acp && expected.pluginCount >= 6) {
    try {
      const worker = new Worker(new URL('./gateway-cache-plugins.mjs', import.meta.url), { execArgv: [] });
      worker.on('error', () => {});
      worker.unref();
    } catch {
      // This read-ahead hint must never gate startup.
    }
  }
}
