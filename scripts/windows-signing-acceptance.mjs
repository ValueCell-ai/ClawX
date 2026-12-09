import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parse, stringify } from 'yaml';

const require = createRequire(import.meta.url);
const { readSignature, assertExpectedSignature, hashFile, SIGNING_IDENTITY } = require('./windows-signing.cjs');
const execute = promisify(execFile);
const LEGACY_SHA256 = '84dc3809991501c2166bd22223f9b644f222844d49f143258201025ba51323b2';
const CANDIDATE_A_SHA256 = '0a50df370571803aeb9f127957f0c581ab7d5740e4293c757d1fc487c8a7a657';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const cleanEnvironment = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !['psmodulepath', 'electron_run_as_node'].includes(name.toLowerCase())));

export function normalizeWindowsProductVersion(value) {
  return value.trim().replace(/^(\d+\.\d+\.\d+)\.0$/, '$1');
}

export function registryEntryMatchesInstallation(entry, installation, version) {
  if (normalizeWindowsProductVersion(String(entry.DisplayVersion || '')) !== version) return false;
  const expected = path.resolve(installation).toLowerCase();
  if (typeof entry.InstallLocation === 'string' && entry.InstallLocation && path.resolve(entry.InstallLocation).toLowerCase() === expected) return true;
  // NSIS does not require the optional ARP InstallLocation value. Its quoted
  // UninstallString still identifies the actual registered installation.
  const command = String(entry.UninstallString || '');
  const executable = /^"([^"]+)"/.exec(command)?.[1] || /^(.*?\.exe)(?:\s|$)/i.exec(command)?.[1];
  return Boolean(executable && path.resolve(executable).toLowerCase() === path.join(expected, 'Uninstall ClawX.exe').toLowerCase());
}

export function assertOwnedPath(root, target) {
  const base = path.resolve(root);
  const resolved = path.resolve(target);
  assert.notEqual(base, path.parse(base).root, 'An acceptance root cannot be a drive root.');
  assert.ok(resolved.startsWith(base + path.sep), 'Acceptance path escaped its owned root.');
  return resolved;
}

export function parseByteRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d+)-(\d*)$/.exec(header);
  if (!match) return false;
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return false;
  return { start, end: Math.min(end, size - 1) };
}

export async function startAcceptanceFeed(candidates) {
  const requests = [];
  const files = new Map();
  const manifests = new Map();
  for (const [name, directory] of Object.entries(candidates)) {
    const manifest = parse(await fs.readFile(path.join(directory, 'latest.yml'), 'utf8'));
    assert.ok(Array.isArray(manifest.files) && manifest.files.length === 1, 'Expected one x64 update candidate.');
    const entry = manifest.files[0];
    assert.equal(entry.url, path.basename(entry.url), 'Unsafe update filename.');
    const executable = path.join(directory, entry.url);
    assert.equal(entry.sha512, await hashFile(executable, 'sha512', 'base64'));
    assert.equal(entry.size, (await fs.stat(executable)).size);
    assert.equal(manifest.path, entry.url);
    assert.equal(manifest.sha512, entry.sha512);
    manifests.set(name, manifest);
    files.set(entry.url, executable);
    files.set(entry.url + '.blockmap', executable + '.blockmap');
  }
  let current;
  let overrides = new Map();
  const server = http.createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname).slice(1);
      const row = { at: new Date().toISOString(), method: request.method, path: pathname, range: request.headers.range || null };
      requests.push(row);
      if (pathname === 'latest.yml' && current) {
        response.writeHead(200, { 'Content-Type': 'text/yaml', 'Cache-Control': 'no-store' });
        response.end(stringify(current));
        row.status = 200;
        return;
      }
      const file = overrides.has(pathname) ? overrides.get(pathname) : files.get(pathname);
      if (!file) { row.status = 404; response.writeHead(404).end(); return; }
      const stat = await fs.stat(file);
      const range = parseByteRange(request.headers.range, stat.size);
      if (range === false) { row.status = 416; response.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }).end(); return; }
      const headers = { 'Accept-Ranges': 'bytes', 'Content-Length': range ? range.end - range.start + 1 : stat.size };
      if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${stat.size}`;
      row.status = range ? 206 : 200;
      response.writeHead(row.status, headers);
      if (request.method === 'HEAD') response.end();
      else createReadStream(file, range || {}).on('error', () => response.destroy()).pipe(response);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/`, requests,
    select(name) { assert.ok(manifests.has(name)); current = structuredClone(manifests.get(name)); overrides = new Map(); },
    async wrongPublisher(name, executable) {
      this.select(name);
      const entry = current.files[0];
      entry.sha512 = await hashFile(executable, 'sha512', 'base64');
      entry.size = (await fs.stat(executable)).size;
      current.sha512 = entry.sha512;
      overrides.set(entry.url, executable);
      overrides.set(entry.url + '.blockmap', null);
    },
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }),
  };
}

async function powershell(script, extra = {}) {
  const program = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const { stdout } = await execute(program, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from("$ErrorActionPreference='Stop'\n[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)\n" + script, 'utf16le').toString('base64')], {
    env: { ...cleanEnvironment(), ...extra }, windowsHide: true, timeout: 120_000, maxBuffer: 2 * 1024 * 1024,
  });
  return stdout.replace(/^\uFEFF/, '').trim();
}

async function processRows() {
  return JSON.parse(await powershell("ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -Filter \"Name='ClawX.exe'\" | Select-Object ProcessId,ParentProcessId,ExecutablePath)"));
}

async function ownedInstallerProcesses(installation) {
  return JSON.parse(await powershell(`ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process | Where-Object {
    $_.Name -like '*.exe' -and $_.CommandLine -and $_.CommandLine.IndexOf($env:CI_ACCEPTANCE_INSTALL, [StringComparison]::OrdinalIgnoreCase) -ge 0
  } | Select-Object Name,ProcessId,ParentProcessId,ExecutablePath,CommandLine)`, { CI_ACCEPTANCE_INSTALL: installation }));
}

async function machineSnapshot() {
  return JSON.parse(await powershell(`
$entries = @(foreach ($hive in @('HKCU','HKLM')) {
  Get-ItemProperty ($hive + ':\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*') -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -eq 'ClawX' } | Select-Object DisplayName,DisplayVersion,InstallLocation,UninstallString
})
[ordered]@{ entries=$entries; userPath=[Environment]::GetEnvironmentVariable('Path','User') } | ConvertTo-Json -Depth 5 -Compress`));
}

async function waitUntil(action, label, timeout = 180_000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { const value = await action(); if (value) return value; } catch (error) { last = error; }
    await sleep(1000);
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}

async function verifyInstalled(installation, version) {
  const files = [];
  for (const name of ['ClawX.exe', 'Uninstall ClawX.exe']) {
    const file = path.join(installation, name);
    const signature = await readSignature(file, cleanEnvironment());
    assertExpectedSignature(signature);
    files.push({ name, sha256: await hashFile(file), ...signature });
  }
  const installedVersion = await powershell('(Get-Item -LiteralPath $env:CI_ACCEPTANCE_EXE).VersionInfo.ProductVersion', { CI_ACCEPTANCE_EXE: path.join(installation, 'ClawX.exe') });
  assert.equal(normalizeWindowsProductVersion(installedVersion), version);
  const machine = await machineSnapshot();
  assert.ok(machine.entries.some(entry => registryEntryMatchesInstallation(entry, installation, version)), 'Installed registry version/path does not match: ' + JSON.stringify(machine.entries));
  return { version, windowsProductVersion: installedVersion, installation, files, machine };
}

async function launchInstalled(installation, reportDirectory, label) {
  const { _electron } = await import('@playwright/test');
  const electron = await _electron.launch({ executablePath: path.join(installation, 'ClawX.exe'), env: { ...cleanEnvironment(), CLAWX_REMOTE_DEBUGGING_PORT: '9223' }, timeout: 120_000 });
  const page = await electron.firstWindow({ timeout: 120_000 });
  page.setDefaultTimeout(60_000);
  await page.waitForFunction(() => Boolean(window.electron?.ipcRenderer?.invoke));
  await waitUntil(async () => { try { return await page.evaluate(() => window.electron.ipcRenderer.invoke('update:version')); } catch { return false; } }, 'packaged updater IPC registration', 120_000);
  await page.waitForFunction(() => (document.querySelector('#root')?.innerText.trim().length || 0) > 30, undefined, { timeout: 120_000 });
  await page.screenshot({ path: path.join(reportDirectory, label + '.png') });
  return { electron, page, version: await page.evaluate(() => window.electron.ipcRenderer.invoke('update:version')) };
}

async function configureUpdater(client, feed) {
  return client.electron.evaluate(async ({ app }, url) => {
    const builtin = process.getBuiltinModule('module');
    const require = builtin.createRequire(app.getAppPath() + '/package.json');
    const updater = require('electron-updater').autoUpdater;
    if (updater.listenerCount('update-downloaded') < 1) throw new Error('Packaged updater singleton has no product listeners.');
    const config = await updater.configOnDisk.value;
    const audit = { version: app.getVersion(), publisherName: config.publisherName ?? null, verifierCalls: [], errors: [] };
    global.__clawxSigningAcceptanceAudit = audit;
    const original = updater.verifyUpdateCodeSignature;
    updater.verifyUpdateCodeSignature = async (publishers, file) => {
      const result = await original(publishers, file);
      audit.verifierCalls.push({ publishers, file, result });
      return result;
    };
    updater.on('error', error => audit.errors.push({ code: error.code || null, message: error.message }));
    updater.setFeedURL({ provider: 'generic', url, useMultipleRangeRequest: false });
    return { version: audit.version, publisherName: audit.publisherName, autoDownload: updater.autoDownload, autoInstallOnAppQuit: updater.autoInstallOnAppQuit };
  }, feed);
}

async function ipc(client, action) {
  return client.page.evaluate(channel => window.electron.ipcRenderer.invoke(channel), 'update:' + action);
}

async function readAudit(client) { return client.electron.evaluate(() => global.__clawxSigningAcceptanceAudit); }

async function startWizard(installer, directory) {
  const stop = path.join(directory, 'wizard-stop');
  await fs.mkdir(directory, { recursive: true });
  const program = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const child = spawn(program, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', path.join(path.dirname(fileURLToPath(import.meta.url)), 'windows-signing-wizard.ps1'), '-InstallerSha256', await hashFile(installer), '-ReportDirectory', directory, '-StopFile', stop], { env: cleanEnvironment(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const finished = new Promise(resolve => child.once('exit', code => resolve(code)));
  return { async stop() { await fs.writeFile(stop, 'done'); const code = await finished; await fs.writeFile(path.join(directory, 'wizard-output.txt'), output); assert.equal(code, 0, 'NSIS wizard controller failed: ' + output.slice(-1500)); } };
}

async function observeAutomaticRestart(installation, version, directory, previousPid) {
  // ShellExecute may restart the app through Explorer, which does not inherit
  // the inspector environment. Observe the real native window without requiring
  // any debugging flags on the automatically restarted production executable.
  const window = await waitUntil(async () => {
    const rows = JSON.parse(await powershell(`
$rows = @(Get-CimInstance Win32_Process -Filter "Name='ClawX.exe'" | Where-Object {
  $_.ExecutablePath -and $_.ExecutablePath -ieq $env:CI_ACCEPTANCE_EXE -and $_.ProcessId -ne [int]$env:CI_ACCEPTANCE_OLD_PID
} | ForEach-Object {
  $running = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
  if ($running -and $running.MainWindowHandle -ne 0 -and $running.MainWindowTitle -like '*ClawX*') {
    [ordered]@{processId=$_.ProcessId; parentProcessId=$_.ParentProcessId; executablePath=$_.ExecutablePath; commandLine=$_.CommandLine; title=$running.MainWindowTitle; handle=$running.MainWindowHandle.ToInt64(); productVersion=(Get-Item -LiteralPath $_.ExecutablePath).VersionInfo.ProductVersion}
  }
})
ConvertTo-Json -Compress -InputObject $rows`, { CI_ACCEPTANCE_EXE: path.join(installation, 'ClawX.exe'), CI_ACCEPTANCE_OLD_PID: String(previousPid) }));
    return rows.find(row => normalizeWindowsProductVersion(row.productVersion) === version);
  }, 'automatically restarted native application window for ' + version, 420_000);
  await sleep(5000);
  await powershell(`
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class ClawXAcceptanceCapture {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rectangle);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
}
'@
$handle = [IntPtr]([long]$env:CI_ACCEPTANCE_WINDOW)
[void][ClawXAcceptanceCapture]::SetForegroundWindow($handle)
Start-Sleep -Milliseconds 500
$rectangle = New-Object ClawXAcceptanceCapture+Rect
if (-not [ClawXAcceptanceCapture]::GetWindowRect($handle, [ref]$rectangle)) { throw 'Restarted native window disappeared.' }
$bitmap = New-Object Drawing.Bitmap ($rectangle.Right-$rectangle.Left),($rectangle.Bottom-$rectangle.Top)
$graphics = [Drawing.Graphics]::FromImage($bitmap)
try {
  $graphics.CopyFromScreen($rectangle.Left,$rectangle.Top,0,0,$bitmap.Size)
  $bitmap.Save($env:CI_ACCEPTANCE_SCREENSHOT,[Drawing.Imaging.ImageFormat]::Png)
} finally { $graphics.Dispose(); $bitmap.Dispose() }
`, { CI_ACCEPTANCE_WINDOW: String(window.handle), CI_ACCEPTANCE_SCREENSHOT: path.join(directory, 'automatic-restart.png') });
  const processes = (await processRows()).filter(row => row.ExecutablePath && path.resolve(row.ExecutablePath).toLowerCase() === path.join(installation, 'ClawX.exe').toLowerCase());
  assert.ok(processes.length > 0);
  const settings = JSON.parse(await fs.readFile(path.join(process.env.APPDATA, 'clawx/settings.json'), 'utf8'));
  const retention = { theme: settings.theme };
  assert.equal(retention.theme, 'dark');
  // The automatic restart is observed before stopping this owned process tree
  // to reconnect Main instrumentation for the next hop. No installer is rerun.
  const parent = processes.find(row => row.ProcessId === window.processId);
  assert.ok(parent, 'Could not identify the owned restarted application.');
  await execute('taskkill.exe', ['/PID', String(parent.ProcessId), '/T', '/F'], { windowsHide: true });
  await waitUntil(async () => !(await processRows()).length, 'owned restarted app exit');
  return { version, window, previousPid, processes, retention };
}

async function performHop(client, installer, nextVersion, installation, directory, expectedVerifier) {
  console.log('[acceptance] Checking update to ' + nextVersion);
  await fs.mkdir(directory, { recursive: true });
  const checked = await ipc(client, 'check');
  assert.equal(checked.success, true, JSON.stringify(checked));
  assert.equal(checked.status.info.version, nextVersion);
  const downloaded = await ipc(client, 'download');
  assert.equal(downloaded.success, true, JSON.stringify(downloaded));
  const audit = await readAudit(client);
  assert.equal(audit.verifierCalls.length > 0, expectedVerifier);
  for (const call of audit.verifierCalls) { assert.deepEqual(call.publishers, [SIGNING_IDENTITY.publisherName]); assert.equal(call.result, null); }
  await fs.writeFile(path.join(directory, 'download-verification.json'), JSON.stringify({ checked, downloaded, audit }, null, 2) + '\n');
  console.log('[acceptance] Real download and publisher verification completed; installing ' + nextVersion);
  const wizard = await startWizard(installer, directory);
  const closed = new Promise(resolve => client.electron.once('close', resolve));
  const previousPid = client.electron.process().pid;
  let failure;
  try {
    await ipc(client, 'install').catch(() => {});
    await Promise.race([closed, sleep(90_000).then(() => { throw new Error('Old application did not exit after update install.'); })]);
    const restarted = await observeAutomaticRestart(installation, nextVersion, directory, previousPid);
    console.log('[acceptance] Observed automatically restarted ' + nextVersion);
    return { checked, downloaded, audit, restarted, installed: await verifyInstalled(installation, nextVersion) };
  } catch (error) { failure = error; throw error; }
  finally { try { await wizard.stop(); } catch (error) { if (failure) failure.wizardError = error.message; else throw error; } }
}

async function initializeProfile() {
  const roaming = path.join(process.env.APPDATA, 'clawx');
  const local = path.join(process.env.LOCALAPPDATA, 'clawx');
  const runtime = path.join(os.homedir(), '.openclaw');
  for (const file of [path.join(roaming, 'settings.json'), path.join(runtime, 'openclaw.json')]) {
    try { await fs.stat(file); throw new Error('Existing profile is outside the acceptance scope: ' + file); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  for (const directory of [roaming, local, runtime]) {
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'signing-acceptance-marker.txt'), 'clawx signing acceptance marker\n');
  }
  await fs.writeFile(path.join(roaming, 'settings.json'), JSON.stringify({ telemetryEnabled: false, autoCheckUpdate: false, theme: 'dark', language: 'en', launchAtStartup: false }));
  return [roaming, local, runtime].map(directory => path.join(directory, 'signing-acceptance-marker.txt'));
}

async function installSilently(installer, installation) {
  console.log('[acceptance] Installing ' + path.basename(installer));
  await execute(installer, ['/S', '/currentuser', '/D=' + installation], { windowsHide: true, timeout: 600_000 });
  await waitUntil(async () => (await fs.stat(path.join(installation, 'ClawX.exe'))).isFile(), 'installed application');
}

async function main() {
  assert.equal(process.platform, 'win32', 'Acceptance requires Windows.');
  assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Acceptance only runs on disposable GitHub-hosted runners.');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted', 'Self-hosted acceptance is prohibited.');
  const [mode, aDirectory, bDirectory] = process.argv.slice(2);
  assert.ok(['lifecycle', 'two-hop'].includes(mode));
  const root = assertOwnedPath(process.env.RUNNER_TEMP, path.join(process.env.RUNNER_TEMP, 'clawx-signing-acceptance', mode));
  const installation = assertOwnedPath(root, path.join(root, 'installed'));
  await fs.mkdir(root, { recursive: true });
  const report = { mode, os: { release: os.release(), version: os.version() }, identity: SIGNING_IDENTITY, status: 'running', results: {} };
  const save = () => fs.writeFile(path.join(root, 'acceptance.json'), JSON.stringify(report, null, 2) + '\n');
  let feed;
  let client;
  try {
    assert.equal((await processRows()).length, 0, 'Existing ClawX processes are outside the acceptance scope.');
    const aManifest = parse(await fs.readFile(path.join(aDirectory, 'latest.yml'), 'utf8'));
    const aInstaller = path.resolve(aDirectory, aManifest.path);
    assert.equal(await hashFile(aInstaller), CANDIDATE_A_SHA256, 'Candidate A differs from the reviewed signed artifact.');
    assertExpectedSignature(await readSignature(aInstaller, cleanEnvironment()));
    report.candidateA = { version: aManifest.version, sha256: CANDIDATE_A_SHA256 };
    const markers = await initializeProfile();
    const before = await machineSnapshot();
    assert.equal(before.entries.length, 0, 'Existing ClawX registration is outside the acceptance scope.');
    await save();
    if (mode === 'lifecycle') {
      await installSilently(aInstaller, installation);
      report.results.install = await verifyInstalled(installation, aManifest.version);
      client = await launchInstalled(installation, root, 'installed-application');
      assert.equal(client.version, aManifest.version);
      report.results.start = { version: client.version, rendered: true, packaged: await client.electron.evaluate(({ app }) => app.isPackaged) };
      assert.equal(report.results.start.packaged, true);
      await client.electron.close(); client = null;
      console.log('[acceptance] Packaged application started; uninstalling with data retained.');
      await execute(path.join(installation, 'Uninstall ClawX.exe'), ['/S'], { windowsHide: true, timeout: 600_000 });
      await waitUntil(async () => {
        try { if ((await fs.readdir(installation)).length > 0) return false; } catch (error) { if (error.code !== 'ENOENT') throw error; }
        // NSIS can return from the original executable before its temporary
        // uninstaller clone finishes. Do not race that clone with a reinstall.
        return (await machineSnapshot()).entries.length === 0 && (await ownedInstallerProcesses(installation)).length === 0;
      }, 'all installed files removed and owned installer cleanup exited');
      const after = await machineSnapshot();
      const installationDirectoryRemains = await fs.stat(installation).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
      assert.equal(after.entries.length, 0, 'Uninstall registration remained.');
      const cli = path.join(installation, 'resources/cli').toLowerCase();
      assert.ok(!String(after.userPath).split(';').some(entry => entry.toLowerCase() === cli), 'Uninstalled CLI remained on PATH.');
      for (const marker of markers) assert.equal(await fs.readFile(marker, 'utf8'), 'clawx signing acceptance marker\n');
      report.results.uninstall = { applicationRemoved: true, allInstalledFilesRemoved: true, installationDirectoryRemoved: !installationDirectoryRemains, emptyInstallationDirectoryRemains: installationDirectoryRemains, uninstallerExited: true, registrationRemoved: true, cliRemovedFromPath: true, retainedMarkers: markers, machine: after };
      await save();
      await installSilently(aInstaller, installation);
      client = await launchInstalled(installation, root, 'reinstalled-application');
      assert.equal(client.version, aManifest.version);
      assert.equal(await client.page.evaluate(() => window.electron.ipcRenderer.invoke('settings:get', 'theme')), 'dark');
      report.results.reinstall = { ...await verifyInstalled(installation, aManifest.version), rendered: true, retainedTheme: 'dark' };
      await client.electron.close(); client = null;
    } else {
      assert.ok(bDirectory, 'A second signed candidate is required.');
      const bManifest = parse(await fs.readFile(path.join(bDirectory, 'latest.yml'), 'utf8'));
      const bInstaller = path.resolve(bDirectory, bManifest.path);
      assertExpectedSignature(await readSignature(bInstaller, cleanEnvironment()));
      assert.notEqual(bManifest.version, aManifest.version);
      report.candidateB = { version: bManifest.version, sha256: await hashFile(bInstaller) };
      const legacy = path.join(root, 'ClawX-0.6.2-win-x64.exe');
      const response = await fetch('https://github.com/ValueCell-ai/ClawX/releases/download/v0.6.2/ClawX-0.6.2-win-x64.exe');
      assert.equal(response.ok, true);
      const { Readable } = await import('node:stream');
      const { pipeline } = await import('node:stream/promises');
      const { createWriteStream } = await import('node:fs');
      await pipeline(Readable.fromWeb(response.body), createWriteStream(legacy));
      assert.equal(await hashFile(legacy), LEGACY_SHA256);
      report.legacy = { version: '0.6.2', sha256: LEGACY_SHA256, signature: await readSignature(legacy, cleanEnvironment()) };
      assert.equal(report.legacy.signature.status, 'Valid');
      await installSilently(legacy, installation);
      client = await launchInstalled(installation, root, 'legacy-application');
      assert.equal(client.version, '0.6.2');
      feed = await startAcceptanceFeed({ a: aDirectory, b: bDirectory });
      feed.select('a');
      const legacyUpdater = await configureUpdater(client, feed.url);
      assert.equal(legacyUpdater.publisherName, null, 'Legacy updater unexpectedly has publisher verification enabled.');
      report.results.firstHop = await performHop(client, aInstaller, aManifest.version, installation, path.join(root, 'first-hop'), false);
      client = null;
      for (const marker of markers) assert.equal(await fs.readFile(marker, 'utf8'), 'clawx signing acceptance marker\n');
      await save();
      client = await launchInstalled(installation, root, 'signed-a-application');
      assert.equal(client.version, aManifest.version);
      assert.equal(await client.page.evaluate(() => window.electron.ipcRenderer.invoke('settings:get', 'theme')), 'dark');
      const signedUpdater = await configureUpdater(client, feed.url);
      assert.deepEqual(signedUpdater.publisherName, [SIGNING_IDENTITY.publisherName]);
      const vendorExecutable = path.join(installation, 'resources/bin/node.exe');
      const vendorSignature = await readSignature(vendorExecutable, cleanEnvironment());
      assert.equal(vendorSignature.status, 'Valid');
      assert.notEqual(vendorSignature.commonName, SIGNING_IDENTITY.publisherName);
      await feed.wrongPublisher('b', vendorExecutable);
      const negativeCheck = await ipc(client, 'check');
      assert.equal(negativeCheck.success, true);
      const negativeDownload = await ipc(client, 'download');
      assert.equal(negativeDownload.success, false, 'Updater accepted a different publisher.');
      const negativeAudit = await readAudit(client);
      assert.ok(negativeAudit.errors.some(error => error.code === 'ERR_UPDATER_INVALID_SIGNATURE'));
      assert.ok(negativeAudit.verifierCalls.some(call => call.result !== null));
      assert.equal(await ipc(client, 'version'), aManifest.version);
      report.results.wrongPublisher = { rejected: true, vendorSignature, download: negativeDownload, audit: negativeAudit };
      await client.electron.close(); client = null;
      await save();
      feed.select('b');
      client = await launchInstalled(installation, root, 'signed-a-before-second-hop');
      await configureUpdater(client, feed.url);
      report.results.secondHop = await performHop(client, bInstaller, bManifest.version, installation, path.join(root, 'second-hop'), true);
      client = null;
      client = await launchInstalled(installation, root, 'signed-b-application');
      assert.equal(client.version, bManifest.version);
      assert.equal(await client.page.evaluate(() => window.electron.ipcRenderer.invoke('settings:get', 'theme')), 'dark');
      report.results.finalClient = { version: client.version, theme: 'dark' };
      await client.electron.close(); client = null;
      for (const marker of markers) assert.equal(await fs.readFile(marker, 'utf8'), 'clawx signing acceptance marker\n');
      report.results.dataRetainedAcrossBothHops = true;
    }
    report.status = 'passed';
  } catch (error) {
    report.status = 'failed';
    report.error = { message: error.message, stack: error.stack, code: error.code, signal: error.signal, stdout: error.stdout, stderr: error.stderr, wizardError: error.wizardError };
    report.failureProcesses = await ownedInstallerProcesses(installation).catch(() => []);
    report.remainingInstallationEntries = await fs.readdir(installation).catch(() => []);
    process.exitCode = 1;
  } finally {
    if (feed) { report.httpRequests = feed.requests; await feed.close(); }
    if (client) await client.electron.close().catch(() => {});
    await save();
    console.log(JSON.stringify(report, null, 2));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
