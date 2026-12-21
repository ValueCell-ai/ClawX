import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { EventEmitter, once } from 'node:events';
import { test } from 'node:test';
import { applyGatewayBootOverlap } from '../scripts/gateway-boot-overlap.mjs';

test('Gateway boot keeps the original admission result and only overlaps code loading', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gateway-boot-'));
  try {
    mkdirSync(join(root, 'dist'));
    const manifest = join(root, 'package.json');
    writeFileSync(manifest, '{"version":"2027.1.1","type":"module"}');
    const entry = join(root, 'dist', 'run-Changed1.mjs');
    writeFileSync(join(root, 'dist', 'run-Other222.mjs'), 'export const unrelated = true;');
    const marker = 'const boot = await beginGatewayBootLifecycle(process.env, startedAtMs);';
    writeFileSync(entry, marker + marker);
    assert.throws(() => applyGatewayBootOverlap(root), /Unexpected/);
    const lines = [
      'export async function run(process, opts, beginGatewayBootLifecycle, startedAtMs) {',
      '  ' + marker,
      '  return boot;',
      '}',
    ];
    writeFileSync(entry, lines.join('\r\n'));
    applyGatewayBootOverlap(root);
    const src = readFileSync(entry, 'utf8');
    assert.doesNotMatch(src, /(?<!\r)\n/);
    applyGatewayBootOverlap(root);
    assert.equal(readFileSync(entry, 'utf8'), src);
    const { run } = await import(pathToFileURL(entry).href);
    const host = Object.assign(new EventEmitter(), { platform: 'win32', env: {} });
    const result = { decision: { tripped: true }, id: 'test' };
    const reuse = async () => result;
    assert.equal(await run(host, {}, reuse, 1), result);
    assert.equal(host.listenerCount('worker'), 0);
    await assert.rejects(run(host, {}, async () => { throw new Error('boot error'); }), /boot error/);
    assert.equal(host.listenerCount('worker'), 0);
    const noPreload = async () => assert.equal(host.listenerCount('worker'), 0);
    await run(host, { updateCanary: true }, noPreload);
    host.platform = 'darwin';
    await run(host, {}, noPreload);
    host.platform = 'win32';

    const renderer = join(root, 'dist', 'gateway-prewarm.js');
    writeFileSync(renderer, 'process.emit("test:gateway-code-loaded");');
    const loaded = once(process, 'test:gateway-code-loaded', { signal: AbortSignal.timeout(3000) });
    const boot = await run(host, {}, async (env, ms) => {
      assert.equal(env, host.env);
      assert.equal(ms, 42);
      assert.equal(host.emit('worker', {}), true);
      assert.equal(host.emit('worker', {}), false);
      await loaded;
      return result;
    }, 42);
    assert.equal(boot, result);
    assert.equal(host.listenerCount('worker'), 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
