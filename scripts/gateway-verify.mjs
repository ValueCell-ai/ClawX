import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { applyGatewayBootOverlap } from './gateway-boot-overlap.mjs';
import { applyGatewayStartupReads } from './gateway-startup-reads.mjs';
import { applyAcpWorkerMemory, applyGatewayWorkerMemory } from './gateway-worker-memory.mjs';
import { buildGatewayCache, isCacheSource } from './gateway-cache.mjs';
import { resolveExport } from './gateway-layout.mjs';

// Never follow runtime-created plugin junctions when removing a disposable profile.
function cleanup(dir) {
  for (const item of readdirSync(dir)) {
    const file = join(dir, item);
    const stat = lstatSync(file);
    if (stat.isDirectory() && !stat.isSymbolicLink()) cleanup(file);
    else unlinkSync(file);
  }
  rmdirSync(dir);
}

const text = path => readFileSync(path, 'utf8');

// Use the exact desktop handshake without importing the Electron logger or UI.
// Restrict the extracted source to the protocol constant and the frame builder.
async function desktopClient(host, home) {
  const source = text(join(host, 'electron/gateway/ws-client.ts'));
  const version = source.match(/^const GATEWAY_PROTOCOL_VERSION = \d+;/m)?.[0];
  const builder = source.match(/^export function buildGatewayConnectFrame\([\s\S]*?^}\r?$/m)?.[0];
  assert(version && builder, 'Gateway handshake builder changed in ws-client.ts');
  const identity = pathToFileURL(join(host, 'electron/utils/device-identity.ts')).href;
  const client = join(home, 'client.mjs');
  writeFileSync(client, [
    'import { randomUUID } from "node:crypto";',
    'import { buildDeviceAuthPayload, publicKeyRawBase64UrlFromPem, signDevicePayload } from ' + JSON.stringify(identity) + ';',
    'export { loadOrCreateDeviceIdentity } from ' + JSON.stringify(identity) + ';',
    version, stripTypeScriptTypes(builder),
  ].join('\n'));
  return import(pathToFileURL(client).href);
}

async function requestChecks(host, home, port, token, signal) {
  const client = await desktopClient(host, home);
  const deviceIdentity = await client.loadOrCreateDeviceIdentity(join(home, 'test-device.json'));
  const queue = [['sessions.list', { limit: 1 }], ['chat.history', { sessionKey: 'agent:main:main', limit: 1 }],
    ['agents.list', {}], ['health', {}]];
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws');
  try {
    return await new Promise((done, fail) => {
      let id, methods, method = 'connect';
      const abort = () => fail(new Error('Gateway check aborted at ' + method));
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) return abort();
      ws.onclose = ws.onerror = () => fail(new Error('Gateway connection lost at ' + method));
      ws.onmessage = ({ data }) => {
        try {
          const msg = JSON.parse(data);
          if (msg.event === 'connect.challenge' && !id) {
            const req = client.buildGatewayConnectFrame({
              token, challengeNonce: msg.payload.nonce, deviceIdentity, platform: 'win32',
            });
            id = req.connectId;
            ws.send(JSON.stringify(req.frame));
          } else if (msg.type === 'res' && id && msg.id === id) {
            assert(msg.ok, 'Gateway RPC failed: ' + method + ' ' + (msg.error?.code ?? ''));
            if (method === 'connect') {
              methods = msg.payload?.features?.methods;
              assert(Array.isArray(methods) && methods.length, 'Missing Gateway method inventory');
            }
            if (!queue.length) return done([...methods].sort());
            const next = queue.shift();
            method = next[0];
            id = randomUUID();
            ws.send(JSON.stringify({ type: 'req', id, method, params: next[1] }));
          }
        } catch (error) { fail(error); }
      };
    });
  } finally { ws.close(); }
}

export function readRuntimeShim(host) {
  const source = text(join(host, 'electron/utils/openclaw-utility-process.ts'));
  const raw = source.split('export const OPENCLAW_RUNTIME_COMPAT_SOURCE = String.raw`')[1]?.split('`;')[0];
  assert(raw?.includes('cache.install(gateway)'), 'Gateway compatibility shim missing cache bootstrap');
  return raw;
}

// Exercise the desktop shim's child and worker propagation. The build host
// runs Node outside the packaged executable's directory. Redirect only this
// test copy of the shim and never ship its profiling hooks.
export function instrumentation(host, root, home) {
  const raw = readRuntimeShim(host);
  assert.equal(join(dirname(dirname(root)), 'resources', 'openclaw'), root, 'Unexpected Gateway resource layout');
  const shim = raw.replaceAll('path.dirname(process.execPath)', () => JSON.stringify(dirname(dirname(root))));
  const file = join(home, 'probe.mjs');
  writeFileSync(file, [
    "import { registerHooks } from 'node:module';",
    "import { channel as diagnosticsChannel } from 'node:diagnostics_channel';",
    'const probeBase = ' + JSON.stringify(pathToFileURL(root + '/').href) + ';',
    'const probeHome = ' + JSON.stringify(home) + ';',
    'const physical = new Set();',
    'registerHooks({ load(url, ctx, next) { physical.add(url); return next(url, ctx); } });',
    shim,
    "if (workerThreads.isMainThread) { delete process.env.CLAWX_OPENCLAW_GATEWAY_CONTROL; delete process.env.CLAWX_OPENCLAW_ENTRY; }",
    "const traceFile = path.join(probeHome, process.pid + '-' + workerThreads.threadId + '.loads');",
    'const pending = [];',
    "function flush() { if (pending.length) fs.appendFileSync(traceFile, pending.splice(0).join('\\n') + '\\n'); }",
    "process.once('exit', flush); setInterval(flush, 100).unref();",
    "diagnosticsChannel('clawx.gateway.startup-cache.v1.release').subscribe(reason => {",
    "  pending.push(JSON.stringify(['@release', reason]));",
    '  flush();',
    '});',
    'registerHooks({load(url, ctx, next) {',
    '  if (!url.startsWith(probeBase)) return next(url, ctx);',
    '  physical.delete(url);',
    "  const active = Boolean(globalThis[Symbol.for('clawx.gateway.startup-cache.v1')]);",
    '  const result = next(url, ctx);',
    '  pending.push(JSON.stringify([url.slice(probeBase.length), result.format, active, active && !physical.has(url)]));',
    '  if (pending.length >= 128) flush();',
    '  return result;',
    '}});',
  ].join('\n'));
  return pathToFileURL(file).href;
}

export function readLoads(home, gatewayPid) {
  const sources = new Map();
  let hits = 0, total = 0, fallbacks = 0;
  let release;
  for (const file of readdirSync(home).filter(name => /^\d+-\d+\.loads$/.test(name))) {
    const gateway = file === gatewayPid + '-0.loads';
    for (const row of text(join(home, file)).trim().split('\n')) {
      if (!row) continue;
      const [name, format, active, hit] = JSON.parse(row);
      if (name === '@release') {
        if (gateway) release ??= format;
        if (format === 'fallback') fallbacks++;
        continue;
      }
      if (!isCacheSource(name) || !['module', 'commonjs'].includes(format)) continue;
      // Only the Gateway main thread must stay hooked through sidecars.ready.
      // Keep counting its misses even if the loader silently disappears.
      if (active) total++;
      else if (gateway && release !== 'ready') {
        total++;
        fallbacks++;
      }
      if (hit) hits++;
      if (sources.has(name)) assert.equal(sources.get(name), format, 'Conflicting module formats for ' + name);
      sources.set(name, format);
    }
  }
  assert(sources.has('openclaw.mjs') && sources.has('dist/entry.js'), 'Startup trace missing OpenClaw entry');
  return { sources, hits, total, release, fallbacks };
}

export function pluginInventory(log) {
  const plugins = [...log.matchAll(/plugins\.gateway-load\.plugin\.(\S+) .*?loadFailedCount=([\d.]+).*?registerFailedCount=([\d.]+)/g)];
  assert(plugins.length > 0, 'Missing Gateway plugin inventory');
  for (const [, name, load, register] of plugins) {
    assert(+load === 0 && +register === 0, 'Gateway plugin failure: ' + name);
  }
  const services = log.match(/sidecars\.plugin-services\.summary serviceCount=([\d.]+) startedCount=([\d.]+) failedCount=([\d.]+)/);
  assert(services && +services[1] > 0 && +services[1] === +services[2] && +services[3] === 0,
    'Gateway plugin services incomplete');
  return { names: plugins.map(m => m[1]).sort(), services: +services[1] };
}

// A future provider dependency may add top-level await. Exercise the real
// fallback in a clean process before shipping a synchronous SQLite call site.
export function verifySqliteCron(root, files, home, env) {
  const names = Object.keys(files).filter(name => name.startsWith('dist/run-error-reason-') && files[name][4]);
  assert.equal(names.length, 1, 'Expected one Gateway SQLite cron classifier');
  const file = join(root, names[0]);
  const binding = resolveExport(text(file), 'resolveCronRunErrorReason');
  const probe = [
    'const classify = require(process.argv[1])[process.argv[2]];',
    'const value = classify("429 too many requests", "clawx-offline-check");',
    'if (value !== undefined && typeof value !== "string") throw Error("Expected synchronous classification");',
  ].join('\n');
  const result = spawnSync(process.execPath, ['-e', probe, file, binding], {
    cwd: home, env, windowsHide: true, encoding: 'utf8', timeout: 30000,
  });
  assert.equal(result.status, 0, 'SQLite cron fallback is not synchronous: ' +
    (result.error?.code ?? result.stderr?.match(/ERR_[A-Z_]+/)?.[0] ?? 'check classifier dependencies'));
}

async function runGateway(host, root, home, cached, files) {
  const socket = createServer();
  await new Promise((ok, fail) => socket.once('error', fail).listen(0, '127.0.0.1', ok));
  const port = socket.address().port;
  await new Promise(ok => socket.close(ok));
  const token = randomBytes(32).toString('hex');
  const entry = join(root, 'openclaw.mjs');
  const config = join(home, 'openclaw.json');
  writeFileSync(config, JSON.stringify({
    gateway: { mode: 'local', bind: 'loopback', auth: { mode: 'token' } },
    update: { checkOnStart: false }, discovery: { mdns: { mode: 'off' } }, logging: { file: join(home, 'gateway.log') },
  }));
  // No CI secrets, production credentials, shell snapshot, configured channels or shared profile.
  const env = {};
  for (const key of ['SystemRoot', 'WINDIR', 'ComSpec', 'PATH', 'PATHEXT', 'SystemDrive', 'OS',
    'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'USERNAME']) env[key] = process.env[key];
  for (const key of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'XDG_CACHE_HOME', 'TEMP', 'TMP', 'TMPDIR',
    'OPENCLAW_HOME', 'OPENCLAW_STATE_DIR', 'OPENCLAW_TMP_DIR']) env[key] = home;
  Object.assign(env, {
    OPENCLAW_CONFIG_PATH: config, OPENCLAW_GATEWAY_TOKEN: token, OPENCLAW_GATEWAY_STARTUP_TRACE: '1',
    OPENCLAW_SKIP_CHANNELS: '1', OPENCLAW_NO_RESPAWN: '1', OPENCLAW_EXEC_SHELL_SNAPSHOT: '0',
    OPENCLAW_DISABLE_BONJOUR: '1', NO_COLOR: '1',
  });
  if (cached) {
    assert(files['dist/state/openclaw-agent-execution.worker.js']?.[4], 'Missing Gateway SQLite session worker');
    verifySqliteCron(root, files, home, env);
    Object.assign(env, { CLAWX_OPENCLAW_ENTRY: entry, CLAWX_OPENCLAW_GATEWAY_CONTROL: '1' });
  }
  const preload = instrumentation(host, root, home);
  const start = performance.now();
  const child = spawn(process.execPath, ['--import', preload, entry, 'gateway', '--port', String(port),
    '--bind', 'loopback', '--allow-unconfigured'], { cwd: home, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const stop = new AbortController();
  const closed = new Promise(resolve => {
    child.once('error', error => stop.abort(error));
    child.once('close', code => {
      stop.abort(new Error('Gateway exited early, code ' + code));
      resolve();
    });
  });
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(180_000)]);
  let out = '', err = '';
  child.stdout.on('data', chunk => { out += chunk; });
  child.stderr.on('data', chunk => { err += chunk; });
  try {
    while (!/startup trace: sidecars\.ready [\d.]+ms/.test(err + out)) {
      signal.throwIfAborted();
      await sleep(100);
    }
    const ms = Math.round(performance.now() - start);
    // /readyz may be briefly 503 while the router completes admission.
    for (let attempt = 0; ; attempt++) {
      const response = await fetch('http://127.0.0.1:' + port + '/readyz', { signal, redirect: 'error' });
      await response.body?.cancel();
      if (response.status === 200) break;
      assert(response.status === 503 && attempt < 30, 'Gateway /readyz returned ' + response.status);
      await sleep(250, undefined, { signal });
    }
    const methods = await requestChecks(host, home, port, token, AbortSignal.any([signal, AbortSignal.timeout(30_000)]));
    await sleep(300, undefined, { signal });
    const inventory = pluginInventory(err + '\n' + out);
    const loads = readLoads(home, cached ? child.pid : undefined);
    console.log('[after-pack] Gateway', cached ? 'cached' : 'reference', ms + 'ms,',
      loads.sources.size, 'sources,', inventory.names.length, 'plugins,', inventory.services, 'services,',
      methods.length, 'RPC methods, /readyz and RPC checks passed');
    return { ms, inventory, methods, ...loads };
  } catch (error) {
    const last = [...(err + out).matchAll(/startup trace: ([\w.-]+)/g)].at(-1)?.[1] ?? 'before trace';
    const code = (err + out).match(/\b(?:ERR_[A-Z_]+|EACCES|EPERM|ENOENT|EADDRINUSE|SyntaxError)\b/)?.[0] ?? '';
    throw new Error('Gateway ' + (cached ? 'cache' : 'reference') + ' verification failed at ' + last + ' ' + code, { cause: error });
  } finally {
    if (child.exitCode === null) child.kill();
    await closed;
  }
}

export function compareRuns(reference, cached, files) {
  assert.deepEqual(cached.inventory, reference.inventory, 'Gateway plugin inventory changed');
  assert.deepEqual(cached.methods, reference.methods, 'Gateway RPC inventory changed');
  for (const [name, format] of reference.sources) {
    assert.equal(files[name]?.[3], format, 'Gateway startup module missing or changed: ' + name);
  }
  assert(cached.release === 'ready' && cached.fallbacks === 0,
    'Gateway startup cache lost before readiness or corrupt: release=' + (cached.release ?? 'missing') +
    ', fallbacks=' + cached.fallbacks);
  assert(cached.total > 0 && cached.hits / cached.total >= 0.98,
    'Insufficient Gateway cache hits: ' + cached.hits + '/' + cached.total);
}

export async function buildGatewayCacheVerified(root) {
  assert.equal(process.platform, 'win32', 'Verify Windows packages on a Windows build host');
  const host = resolve(import.meta.dirname, '..');
  const version = JSON.parse(text(join(root, 'package.json'))).version;
  console.log('[after-pack] Profiling packaged OpenClaw', version);
  async function probe(cached, files) {
    const home = mkdtempSync(join(tmpdir(), 'clawx-gateway-'));
    try {
      return await runGateway(host, root, home, cached, files);
    } finally {
      // Windows sometimes retains handles briefly after a child exits.
      for (let attempt = 0; ; attempt++) {
        try { cleanup(home); break; }
        catch (error) {
          if (attempt >= 20 || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(error.code)) throw error;
          await sleep(250);
        }
      }
    }
  }
  const reference = await probe(false);
  applyGatewayBootOverlap(root);
  applyGatewayStartupReads(root);
  applyGatewayWorkerMemory(root);
  applyAcpWorkerMemory(root);
  const result = buildGatewayCache(root, reference.sources);
  const cached = await probe(true, result.files);
  compareRuns(reference, cached, result.files);
  console.log('[after-pack] Verified OpenClaw', version, 'startup cache hits', cached.hits + '/' + cached.total,
    'release=' + cached.release, 'fallbacks=' + cached.fallbacks);
  return result;
}
