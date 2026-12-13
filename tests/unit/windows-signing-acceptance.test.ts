// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import { assertOwnedPath, normalizeWindowsProductVersion, readInstaller, registryEntryMatchesInstallation } from '../../scripts/windows-signing-acceptance.mjs';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});

async function candidate() {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'clawx-installer-'));
  roots.push(root);
  const version = '1.2.3';
  const manifest = { version, path: `ClawX-${version}-win-x64.exe` };
  const bytes = Buffer.from('signed candidate fixture');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const installer = path.join(root, manifest.path);
  await fs.writeFile(installer, bytes);
  await fs.writeFile(path.join(root, 'latest.yml'), stringify(manifest));
  return { root, installer, sha256, manifest };
}

async function workflow() {
  const file = new URL('../../.github/workflows/win-build-test.yml', import.meta.url);
  return parse(await fs.readFile(fileURLToPath(file), 'utf8'));
}

describe('Windows installed acceptance boundaries', () => {
  it('compares Windows four-part product versions without dropping a nonzero revision', () => {
    expect(normalizeWindowsProductVersion('0.7.1.0')).toBe('0.7.1');
    expect(normalizeWindowsProductVersion('0.7.0')).toBe('0.7.0');
    expect(normalizeWindowsProductVersion('0.7.1.1')).toBe('0.7.1.1');
  });

  it('verifies the NSIS uninstall registration when InstallLocation is absent', () => {
    const installation = path.resolve(tmpdir(), 'clawx-acceptance-install');
    const entry = { DisplayVersion: '0.7.1', InstallLocation: null, UninstallString: `"${path.join(installation, 'Uninstall ClawX.exe')}" /currentuser` };
    expect(registryEntryMatchesInstallation(entry, installation, '0.7.1')).toBe(true);
    expect(registryEntryMatchesInstallation({ ...entry, DisplayVersion: '0.7.0' }, installation, '0.7.1')).toBe(false);
    expect(registryEntryMatchesInstallation({ ...entry, UninstallString: 'other.exe' }, installation, '0.7.1')).toBe(false);
  });
  it('rejects installation targets outside the owned root', () => {
    const root = path.resolve(tmpdir(), 'clawx-owned');
    expect(assertOwnedPath(root, path.join(root, 'installed'))).toBe(path.join(root, 'installed'));
    expect(() => assertOwnedPath(root, path.join(root, '../other'))).toThrow('escaped');
    expect(() => assertOwnedPath(path.parse(root).root, root)).toThrow('drive root');
  });

  it('selects an existing installer by its reviewed digest', async () => {
    const { root, installer, sha256, manifest } = await candidate();
    await expect(readInstaller(root, sha256.toUpperCase())).resolves.toEqual({
      installer, version: manifest.version, sha256,
    });
  });

  it('rejects a missing digest or a different installer', async () => {
    const { root, installer, sha256 } = await candidate();
    await expect(readInstaller(root, '')).rejects.toThrow('SHA-256');
    await fs.appendFile(installer, 'modified');
    await expect(readInstaller(root, sha256)).rejects.toThrow('differs');
  });

  it('rejects an installer path outside the downloaded artifact', async () => {
    const { root, sha256, manifest } = await candidate();
    manifest.path = '../' + manifest.path;
    await fs.writeFile(path.join(root, 'latest.yml'), stringify(manifest));
    await expect(readInstaller(root, sha256)).rejects.toThrow('installer path');
  });

  it('only signs in build mode and does not rewrite the package version', async () => {
    const { on, jobs } = await workflow();
    const inputs = on.workflow_dispatch.inputs;
    expect(inputs.acceptance_mode).toMatchObject({ options: ['build', 'lifecycle'], default: 'build' });
    expect(Object.keys(inputs).sort()).toEqual(['acceptance_mode', 'candidate_run', 'installer_sha256', 'version']);
    expect(Object.keys(jobs).sort()).toEqual(['lifecycle-acceptance', 'windows-build-sign']);
    expect(jobs['windows-build-sign'].if).toBe("inputs.acceptance_mode == 'build'");
    expect(JSON.stringify(jobs['windows-build-sign'])).not.toMatch(/writeFileSync|npm version/);
  });

  it('checks one existing artifact on a hosted runner without signing or publishing', async () => {
    const { jobs } = await workflow();
    const job = jobs['lifecycle-acceptance'];
    expect(job.if).toBe("inputs.acceptance_mode == 'lifecycle'");
    expect(job['runs-on']).toBe('windows-latest');
    expect(job.needs).toBeUndefined();
    expect(job.env.INSTALLER_SHA256).toBe('${{ inputs.installer_sha256 }}');
    expect(JSON.stringify(job)).not.toMatch(/secrets\.(ES_|CREDENTIAL_ID)|--publish|softprops\/action-gh-release|run-electron-builder/);
    const downloads = job.steps.filter((step: { uses?: string }) => step.uses?.startsWith('actions/download-artifact@'));
    expect(downloads).toHaveLength(1);
    expect(downloads[0].with['run-id']).toBe('${{ inputs.candidate_run }}');
    expect(downloads[0].with.name).toBe('signed-win-exe-${{ inputs.candidate_run }}-1');
  });
});
