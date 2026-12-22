import { join } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { closeElectronApp, expect, getStableWindow, test } from './fixtures/electron';

test('utility CLI completion reports migration refusal and Doctor success after cleanup', async ({ launchElectronApp, homeDir }) => {
  const launcher = join(homeDir, 'utility-launcher.cjs');
  await build({ entryPoints: ['electron/utils/openclaw-utility-process.ts'], outfile: launcher,
    bundle: true, platform: 'node', format: 'cjs', external: ['electron'] });
  const entry = join(homeDir, 'deferred-exit.mjs');
  await writeFile(entry, `import { writeFile } from 'node:fs/promises';
await new Promise(resolve => setTimeout(resolve, 50));
await writeFile(process.argv[3], 'cleanup completed');
process.exitCode = Number(process.argv[2]);
`);
  const app = await launchElectronApp({ skipSetup: true });
  try {
    for (const code of [78, 0]) {
      const cleanupFile = join(homeDir, `cleanup-${code}.txt`);
      const exitCode = await app.evaluate(async (_electron, params) => {
        const { forkOpenClawUtilityProcess } = process.mainModule!.require(params.launcher);
        return await new Promise<number>((resolve, reject) => {
          const child = forkOpenClawUtilityProcess(params.entry, [String(params.code), params.cleanupFile], { stdio: 'ignore' },
            { gatewayShutdownControl: params.code === 78 });
          const timeout = setTimeout(() => { child.kill(); reject(new Error('Deferred CLI exit stalled')); }, 10000);
          child.once('exit', (exitCode: number) => {
            clearTimeout(timeout);
            resolve(exitCode);
          });
        });
      }, { launcher, entry, code, cleanupFile });
      expect(exitCode).toBe(code);
      expect(await readFile(cleanupFile, 'utf8')).toBe('cleanup completed');
    }
  } finally { await closeElectronApp(app); }
});

test('offline assistants are read-only and preserve legacy and external workspace contents', async ({ launchElectronApp, homeDir }) => {
  const stateDir = join(homeDir, '.openclaw');
  const workspace = join(stateDir, 'workspace');
  const external = join(homeDir, '工程 Alpha');
  await mkdir(workspace, { recursive: true });
  await mkdir(external, { recursive: true });
  await writeFile(join(workspace, 'SOUL.md'), 'Existing main personality\n');
  await writeFile(join(external, 'keep.txt'), 'External workspace contents\n');
  await writeFile(join(stateDir, 'openclaw.json'), JSON.stringify({ agents: {
    list: [{ id: 'main', name: 'Main' }, { id: 'coder', name: 'Coder', workspace: external }],
  } }));
  const app = await launchElectronApp({ skipSetup: true });
  try {
    const page = await getStableWindow(app);
    await page.getByTestId('sidebar-nav-agents').click();
    await expect(page.getByTestId('agent-card-coder')).toBeVisible();
    await expect(page.getByTestId('agents-add-button')).toBeDisabled();
    await expect(page.getByTestId('agent-menu-coder')).toBeDisabled();
    await page.getByTestId('agent-manage-coder').click();
    await expect(page.locator('#agent-settings-name')).toBeDisabled();
    const result = await page.evaluate(() => window.clawx.hostInvoke({
      id: 'offline-create', module: 'agents', action: 'create', payload: { name: 'Offline attempt' },
    }));
    expect(result).toMatchObject({ ok: false });
    const config = JSON.parse(await readFile(join(stateDir, 'openclaw.json'), 'utf8'));
    expect(JSON.stringify(config.agents)).not.toContain('Offline attempt');
    expect(await readFile(join(workspace, 'SOUL.md'), 'utf8')).toBe('Existing main personality\n');
    expect(await readFile(join(external, 'keep.txt'), 'utf8')).toBe('External workspace contents\n');
  } finally { await closeElectronApp(app); }
});
