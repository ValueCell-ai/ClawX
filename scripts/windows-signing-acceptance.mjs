import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parse } from 'yaml';

const require = createRequire(import.meta.url);
const { readSignature, assertExpectedSignature, hashFile, SIGNING_IDENTITY } = require('./windows-signing.cjs');
const execute = promisify(execFile);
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

export async function readInstaller(directory, expectedSha256) {
  assert.match(expectedSha256 || '', /^[a-f0-9]{64}$/i, 'A reviewed installer SHA-256 is required.');
  const manifest = parse(await fs.readFile(path.join(directory, 'latest.yml'), 'utf8'));
  assert.match(manifest.version, /^[0-9A-Za-z.+-]+$/, 'Invalid installer version.');
  assert.equal(manifest.path, `ClawX-${manifest.version}-win-x64.exe`, 'Unexpected Windows installer path.');
  const installer = path.join(directory, manifest.path);
  const sha256 = await hashFile(installer);
  assert.equal(sha256, expectedSha256.toLowerCase(), 'Installer differs from the reviewed artifact.');
  return { installer, version: manifest.version, sha256 };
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
  const [directory] = process.argv.slice(2);
  assert.ok(directory && process.argv.length === 3, 'Expected one signed Windows artifact directory.');
  const root = assertOwnedPath(process.env.RUNNER_TEMP, path.join(process.env.RUNNER_TEMP, 'clawx-signing-acceptance', 'lifecycle'));
  const installation = assertOwnedPath(root, path.join(root, 'installed'));
  await fs.mkdir(root, { recursive: true });
  const report = { mode: 'lifecycle', os: { release: os.release(), version: os.version() }, identity: SIGNING_IDENTITY, status: 'running', results: {} };
  const save = () => fs.writeFile(path.join(root, 'acceptance.json'), JSON.stringify(report, null, 2) + '\n');
  let client;
  try {
    assert.equal((await processRows()).length, 0, 'Existing ClawX processes are outside the acceptance scope.');
    const { installer, version, sha256 } = await readInstaller(directory, process.env.INSTALLER_SHA256);
    assertExpectedSignature(await readSignature(installer, cleanEnvironment()));
    report.candidate = { run: process.env.CANDIDATE_RUN, version, sha256 };
    const markers = await initializeProfile();
    const before = await machineSnapshot();
    assert.equal(before.entries.length, 0, 'Existing ClawX registration is outside the acceptance scope.');
    await save();
    await installSilently(installer, installation);
    report.results.install = await verifyInstalled(installation, version);
    client = await launchInstalled(installation, root, 'installed-application');
    assert.equal(client.version, version);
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
    await installSilently(installer, installation);
    client = await launchInstalled(installation, root, 'reinstalled-application');
    assert.equal(client.version, version);
    assert.equal(await client.page.evaluate(() => window.electron.ipcRenderer.invoke('settings:get', 'theme')), 'dark');
    report.results.reinstall = { ...await verifyInstalled(installation, version), rendered: true, retainedTheme: 'dark' };
    await client.electron.close(); client = null;
    report.status = 'passed';
  } catch (error) {
    report.status = 'failed';
    report.error = { message: error.message, stack: error.stack, code: error.code, signal: error.signal, stdout: error.stdout, stderr: error.stderr };
    report.failureProcesses = await ownedInstallerProcesses(installation).catch(() => []);
    report.remainingInstallationEntries = await fs.readdir(installation).catch(() => []);
    process.exitCode = 1;
  } finally {
    if (client) await client.electron.close().catch(() => {});
    await save();
    console.log(JSON.stringify(report, null, 2));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
