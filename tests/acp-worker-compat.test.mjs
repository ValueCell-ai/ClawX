import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

test('ACP keeps its V8 limit while default Workers inherit only supported flags and the preload', t => {
  const clawxDir = mkdtempSync(join(tmpdir(), 'clawx-acp-worker-'));
  t.after(() => rmSync(clawxDir, { recursive: true, force: true }));
  const source = readFileSync(new URL('../electron/utils/openclaw-utility-process.ts', import.meta.url), 'utf8');
  const shim = source.split('export const OPENCLAW_RUNTIME_COMPAT_SOURCE = String.raw`')[1].split('`;')[0];
  const preload = join(clawxDir, 'compat.mjs');
  const probe = join(clawxDir, 'probe.mjs');
  writeFileSync(preload, shim);
  writeFileSync(join(clawxDir, 'worker.mjs'), `
    import { parentPort } from 'node:worker_threads';
    parentPort.postMessage(process.execArgv);
  `);
  writeFileSync(probe, `
    import assert from 'node:assert/strict';
    import { once } from 'node:events';
    import { Worker } from 'node:worker_threads';
    const url = new URL('./worker.mjs', import.meta.url);
    const preload = ['--import', new URL('./compat.mjs', import.meta.url).href];
    async function argv(options) {
      const [args] = await once(new Worker(url, options), 'message');
      return args;
    }
    const flag = '--max-semi-space-size=2';
    assert.deepEqual(await argv(), [...preload, '--trace-warnings']);
    assert.deepEqual(await argv({ execArgv: [] }), preload);
    assert.deepEqual(await argv({ execArgv: ['--no-warnings'] }), [...preload, '--no-warnings']);
    assert.throws(() => new Worker(url, { execArgv: [flag] }), { code: 'ERR_WORKER_INVALID_EXEC_ARGV' });
    assert.deepEqual(process.execArgv, [...preload, '--trace-warnings', flag]);
  `);
  execFileSync(process.execPath, ['--import', pathToFileURL(preload).href,
    '--trace-warnings', '--max-semi-space-size=2', probe, 'acp'], { windowsHide: true, timeout: 15_000 });
});
