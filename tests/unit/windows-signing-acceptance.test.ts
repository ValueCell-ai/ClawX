// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import { assertOwnedPath, normalizeWindowsProductVersion, parseByteRange, registryEntryMatchesInstallation, startAcceptanceFeed } from '../../scripts/windows-signing-acceptance.mjs';

const roots: string[] = [];
const servers: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});

async function candidate() {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'clawx-acceptance-feed-'));
  roots.push(root);
  const installer = 'ClawX-0.7.2-win-x64.exe';
  const bytes = Buffer.from('signed candidate fixture for range requests');
  const sha512 = createHash('sha512').update(bytes).digest('base64');
  const manifest = { version: '0.7.2', path: installer, sha512, files: [{ url: installer, sha512, size: bytes.length }] };
  await fs.writeFile(path.join(root, installer), bytes);
  await fs.writeFile(path.join(root, installer + '.blockmap'), 'blockmap fixture');
  await fs.writeFile(path.join(root, 'latest.yml'), stringify(manifest));
  return { root, installer, bytes, manifest };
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

  it('implements bounded single HTTP ranges used by differential updates', () => {
    expect(parseByteRange('bytes=3-6', 10)).toEqual({ start: 3, end: 6 });
    expect(parseByteRange('bytes=3-', 10)).toEqual({ start: 3, end: 9 });
    expect(parseByteRange('bytes=3-100', 10)).toEqual({ start: 3, end: 9 });
    expect(parseByteRange('bytes=10-', 10)).toBe(false);
    expect(parseByteRange('bytes=6-3', 10)).toBe(false);
    expect(parseByteRange('bytes=0-2,5-7', 10)).toBe(false);
  });

  it('serves final metadata and exact range bytes only on loopback', async () => {
    const fixture = await candidate();
    const server = await startAcceptanceFeed({ b: fixture.root }); servers.push(server);
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    server.select('b');
    const metadata = await fetch(server.url + 'latest.yml?noCache=1');
    expect(parse(await metadata.text())).toEqual(fixture.manifest);
    const partial = await fetch(server.url + fixture.installer, { headers: { Range: 'bytes=2-8' } });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe(`bytes 2-8/${fixture.bytes.length}`);
    expect(Buffer.from(await partial.arrayBuffer())).toEqual(fixture.bytes.subarray(2, 9));
    expect((await fetch(server.url + 'unlisted.exe')).status).toBe(404);
  });

  it('makes the negative publisher fixture pass download hashes without modifying the valid candidate', async () => {
    const fixture = await candidate();
    const vendor = path.join(fixture.root, 'vendor.exe');
    const bytes = Buffer.from('independently signed vendor executable fixture');
    await fs.writeFile(vendor, bytes);
    const server = await startAcceptanceFeed({ b: fixture.root }); servers.push(server);
    await server.wrongPublisher('b', vendor);
    const negative = parse(await (await fetch(server.url + 'latest.yml')).text());
    expect(negative.sha512).toBe(createHash('sha512').update(bytes).digest('base64'));
    expect(negative.files[0].size).toBe(bytes.length);
    expect(Buffer.from(await (await fetch(server.url + fixture.installer)).arrayBuffer())).toEqual(bytes);
    expect((await fetch(server.url + fixture.installer + '.blockmap')).status).toBe(404);
    server.select('b');
    expect(Buffer.from(await (await fetch(server.url + fixture.installer)).arrayBuffer())).toEqual(fixture.bytes);
  });

  it('rejects stale unsigned metadata before starting a feed', async () => {
    const fixture = await candidate();
    fixture.manifest.files[0].size++;
    await fs.writeFile(path.join(fixture.root, 'latest.yml'), stringify(fixture.manifest));
    await expect(startAcceptanceFeed({ b: fixture.root })).rejects.toThrow();
  });

  it('keeps acceptance jobs free of signing credentials and publication steps', async () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const text = await fs.readFile(path.join(root, '.github/workflows/win-build-test.yml'), 'utf8');
    const workflow = parse(text);
    expect(workflow.on.workflow_dispatch.inputs.acceptance_mode.options).toEqual(['build', 'lifecycle', 'two-hop', 'all']);
    for (const name of ['lifecycle-acceptance', 'two-hop-acceptance']) {
      const job = workflow.jobs[name];
      expect(job['runs-on']).toBe('windows-latest');
      expect(JSON.stringify(job)).not.toMatch(/secrets\.(ES_|CREDENTIAL_ID)|--publish always|softprops\/action-gh-release/);
      expect(job.steps.some((step: { uses?: string }) => step.uses === 'actions/download-artifact@v4')).toBe(true);
    }
    expect(workflow.jobs['windows-build-sign'].if).toContain("inputs.candidate_b_run == ''");
    const script = await fs.readFile(path.join(root, 'scripts/windows-signing-acceptance.mjs'), 'utf8');
    expect(script).toContain('RUNNER_ENVIRONMENT');
    expect(script).not.toContain('forceDevUpdateConfig');
  });
});
