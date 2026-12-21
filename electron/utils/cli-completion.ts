import type { ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

type Inputs = {
  runtime: string;
  state: string;
  config: string;
  userData: string;
  env: NodeJS.ProcessEnv;
};

const names = ['openclaw.bash', 'openclaw.fish', 'openclaw.ps1', 'openclaw.zsh'];
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

async function regularFile(path: string, limit: number) {
  const stat = await lstat(path);
  if (!stat.isFile() || !stat.size || stat.size > limit) throw new Error('Unexpected completion input');
  return readFile(path);
}

async function optional<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return null;
  }
}

// No database access. The CLI also consults installed-plugin state that cannot
// be inferred from the config alone, so bound reuse even for unchanged files.
async function inputKey({ runtime, state, config, env }: Inputs) {
  if (env.OPENCLAW_HOME && !env.OPENCLAW_STATE_DIR?.trim()) return null;
  const { version } = JSON.parse((await regularFile(join(runtime, 'package.json'), 1024 * 1024)).toString());
  if (typeof version !== 'string' || !version) return null;
  const raw = await optional(() => regularFile(config, 4 * 1024 * 1024));
  const settings = raw ? JSON.parse(raw.toString()) : {};
  // ClawX touches this timestamp even when no commands changed.
  delete settings.meta;
  if (raw?.includes('"$include"') || settings.plugins?.load?.paths?.length) return null;
  const dir = join(state, 'extensions');
  const plugins = [];
  for (const name of (await optional(() => readdir(dir)))?.sort() ?? []) {
    const path = join(dir, name);
    const stat = await lstat(path);
    if (stat.isSymbolicLink()) return null;
    plugins.push([name, stat.mtimeMs, stat.size]);
    if (!stat.isDirectory()) continue;
    for (const file of ['package.json', 'openclaw.plugin.json']) {
      const data = await optional(() => regularFile(join(path, file), 1024 * 1024));
      plugins.push(data && digest(data));
    }
  }
  return digest(JSON.stringify([version, state, config, settings, plugins,
    env.OPENCLAW_COMPLETION_SKIP_PLUGIN_COMMANDS === '1', env.OPENCLAW_BUNDLED_PLUGINS_DIR]));
}

async function outputs(state: string) {
  const hashes = [];
  for (const name of names) {
    hashes.push(digest(await regularFile(join(state, 'completions', name), 16 * 1024 * 1024)));
  }
  return digest(hashes.join(':'));
}

function generated(child: ChildProcess): Promise<boolean> {
  return new Promise(resolve => {
    let warning = false;
    let tail = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = tail + chunk.toString();
      // OpenClaw can skip a command group and still exit successfully.
      if (text.includes('[completion]')) warning = true;
      tail = text.slice(-16);
    });
    child.once('error', () => resolve(false));
    child.once('close', code => resolve(code === 0 && !warning));
  });
}

export async function refreshCompletions(inputs: Inputs, start: () => ChildProcess) {
  const marker = join(inputs.userData, 'openclaw-completion-v1.json');
  const key = await inputKey(inputs).catch(() => null);
  if (key) {
    try {
      const saved = JSON.parse((await regularFile(marker, 1024)).toString());
      const age = Date.now() - saved.time;
      if (saved.key === key && age >= 0 && age < 24 * 60 * 60 * 1000 &&
          saved.outputs === await outputs(inputs.state)) return 'reused';
    } catch { /* Missing or unreadable metadata and files require the original CLI. */ }
  }

  if (!await generated(start()) || !key) return 'uncached';
  const temp = marker + '.' + randomUUID() + '.tmp';
  try {
    const files = await outputs(inputs.state);
    if (key !== await inputKey(inputs)) return 'uncached';
    await writeFile(temp, JSON.stringify({ key, outputs: files, time: Date.now() }), { flag: 'wx' });
    await rename(temp, marker);
    return 'generated';
  } finally {
    await unlink(temp).catch(() => {});
  }
}

let scheduled = false;
export function scheduleCompletions(inputs: Inputs, start: () => ChildProcess, warn: () => void) {
  if (scheduled) return;
  scheduled = true;
  // The CLI loads OpenClaw again. Keep it out of the Gateway/ACP startup peak.
  setTimeout(() => {
    void refreshCompletions(inputs, start).catch(warn).finally(() => { scheduled = false; });
  }, 40_000).unref();
}
