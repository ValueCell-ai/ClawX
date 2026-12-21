import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { refreshCompletions, scheduleCompletions } from '../electron/utils/cli-completion.ts';

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'cli-completions-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, 'completions');
  mkdirSync(dir);
  const inputs = { runtime: home, state: home, userData: home, config: join(home, 'openclaw.json'), env: {} };
  const version = v => writeFileSync(join(home, 'package.json'), JSON.stringify({ version: v }));
  version('one');
  const files = ['bash', 'fish', 'ps1', 'zsh'].map(ext => join(dir, 'openclaw.' + ext));
  const marker = join(home, 'openclaw-completion-v1.json');
  const spawn = ({ code = 0, warn = false, error = false, change = () => {} } = {}) => {
    const child = Object.assign(new EventEmitter(), { stderr: new PassThrough() });
    queueMicrotask(() => {
      if (error) return child.emit('error', new Error('spawn failed'));
      if (warn) {
        child.stderr.write('[complet');
        child.stderr.end('ion] skipping subcommand');
      }
      for (const file of files) writeFileSync(file, 'command');
      change();
      child.emit('close', code);
    });
    return child;
  };
  const run = options => refreshCompletions(inputs, () => spawn(options));
  const reuse = () => refreshCompletions(inputs, () => assert.fail('unexpected completion process'));
  return { home, inputs, files, version, marker, run, reuse };
}

test('reuse after a successful generation checks every shell and rejects same-length edits', async t => {
  const { files, run, reuse } = fixture(t);
  assert.equal(await run(), 'generated');
  assert.equal(await reuse(), 'reused');
  for (const file of files) {
    writeFileSync(file, 'damaged');
    assert.equal(await run(), 'generated');
    rmSync(file);
    assert.equal(await run(), 'generated');
    assert.equal(await reuse(), 'reused');
  }
});

test('refresh for new versions, plugin manifests, settings and CLI mode, ignoring metadata churn', async t => {
  const { inputs, home, version, marker, run, reuse } = fixture(t);
  const config = (v, enabled) => writeFileSync(inputs.config, JSON.stringify({
    meta: { lastTouchedAt: v }, plugins: { enabled }, secret: 'not-in-marker',
  }));
  config(1, true);
  assert.equal(await run(), 'generated');
  assert(!readFileSync(marker, 'utf8').includes('not-in-marker'));
  config(2, true);
  assert.equal(await reuse(), 'reused');
  version('two');
  assert.equal(await run(), 'generated');
  config(2, false);
  assert.equal(await run(), 'generated');
  const plugin = join(home, 'extensions', 'demo');
  mkdirSync(plugin, { recursive: true });
  const manifest = join(plugin, 'openclaw.plugin.json');
  writeFileSync(manifest, '{"id":"a"}');
  assert.equal(await run(), 'generated');
  writeFileSync(manifest, '{"id":"b"}');
  assert.equal(await run(), 'generated');
  inputs.env.OPENCLAW_COMPLETION_SKIP_PLUGIN_COMMANDS = '1';
  assert.equal(await run(), 'generated');
  const saved = JSON.parse(readFileSync(marker, 'utf8'));
  writeFileSync(marker, JSON.stringify({ ...saved, time: Date.now() - 86_400_001 }));
  assert.equal(await run(), 'generated');
  writeFileSync(marker, '{');
  assert.equal(await run(), 'generated');
});

test('never stamp failures, registration warnings, missing outputs or changing inputs', async t => {
  const { run, version, marker, files } = fixture(t);
  for (const options of [{ code: 1 }, { error: true }, { warn: true }, { change: () => version('next') }]) {
    assert.equal(await run(options), 'uncached');
    assert.throws(() => readFileSync(marker), { code: 'ENOENT' });
  }
  await assert.rejects(run({ change: () => rmSync(files[0]) }), { code: 'ENOENT' });
  assert.equal(await run(), 'generated');
});

test('unknown configuration or external plugin paths still invoke the original CLI', async t => {
  const { inputs, run } = fixture(t);
  for (const text of ['{', '{"$include":"external.json"}', '{"plugins":{"load":{"paths":["external"]}}}']) {
    writeFileSync(inputs.config, text);
    assert.equal(await run(), 'uncached');
  }
});

test('defer automatic generation and coalesce duplicate requests without keeping the app alive', async t => {
  const { inputs } = fixture(t);
  let unref = 0, calls = 0, task;
  t.mock.method(globalThis, 'setTimeout', (cb, delay) => {
    assert.equal(delay, 40_000);
    task = cb;
    return { unref() { unref++; } };
  });
  const done = Promise.withResolvers();
  const start = () => { calls++; throw new Error('spawn failed'); };
  scheduleCompletions(inputs, start, done.resolve);
  scheduleCompletions(inputs, start, done.resolve);
  assert.equal(unref, 1);
  assert.equal(calls, 0);
  task();
  await done.promise;
  assert.equal(calls, 1);
});
