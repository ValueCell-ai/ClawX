// @vitest-environment node
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';

const require = createRequire(import.meta.url);
const { verifyWindowsArtifacts } = require('../../scripts/verify-windows-signing.cjs');
const { SIGNING_IDENTITY } = require('../../scripts/windows-signing.cjs');
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'clawx-signing-release-'));
  roots.push(root);
  const name = 'ClawX-1.0.0-win-x64.exe';
  const files = { [name]: 'signed setup', 'win-unpacked/ClawX.exe': 'signed app', 'signing-evidence/uninstaller.exe': 'signed uninstaller' };
  const receipts = [];
  for (const [file, contents] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), contents);
    receipts.push({
      file: file.includes('uninstaller') ? 'ClawX-1.0.0-win-x64.__uninstaller.exe' : path.basename(file),
      signedSha256: createHash('sha256').update(contents).digest('hex'),
      thumbprint: SIGNING_IDENTITY.thumbprint,
    });
  }
  await writeFile(path.join(root, 'signing-evidence/signing-receipt.jsonl'), receipts.map(item => JSON.stringify(item)).join('\n') + '\n');
  await mkdir(path.join(root, 'win-unpacked/resources'), { recursive: true });
  await writeFile(path.join(root, 'win-unpacked/resources/app-update.yml'), stringify({ publisherName: [SIGNING_IDENTITY.publisherName] }));
  const sha512 = createHash('sha512').update(files[name]).digest('base64');
  const manifest = { path: name, sha512, files: [{ url: name, sha512, size: Buffer.byteLength(files[name]) }] };
  await writeFile(path.join(root, 'latest.yml'), stringify(manifest));
  await writeFile(path.join(root, name + '.blockmap'), 'blockmap fixture');
  const readSignature = vi.fn(async () => ({ status: 'Valid', commonName: SIGNING_IDENTITY.publisherName, thumbprint: SIGNING_IDENTITY.thumbprint, timestamped: true }));
  return { root, name, manifest, readSignature, options: { readSignature } };
}

describe('unsigned Windows previews', () => {
  it.each(['alpha', 'beta'])('verifies %s metadata without receipts or company signatures', async (channel) => {
    const root = await mkdtemp(path.join(tmpdir(), 'clawx-preview-'));
    roots.push(root);
    const version = '1.2.3-' + channel + '.1';
    const name = `ClawX-${version}-win-x64.exe`;
    const contents = Buffer.from('unsigned preview');
    const sha512 = createHash('sha512').update(contents).digest('base64');
    const manifest = { version, path: name, sha512, files: [{ url: name, sha512, size: contents.length }] };
    const metadata = path.join(root, channel + '.yml');
    const blockmap = path.join(root, name + '.blockmap');
    await writeFile(path.join(root, name), contents);
    await writeFile(blockmap, 'blockmap');
    await writeFile(metadata, stringify(manifest));
    const options = { previewVersion: version, readSignature: vi.fn() };
    expect(await verifyWindowsArtifacts(root, options)).toMatchObject({ channel, manifests: [channel + '.yml'] });
    expect(options.readSignature).not.toHaveBeenCalled();
    await expect(verifyWindowsArtifacts(root, { previewVersion: '1.2.3' })).rejects.toThrow('Only alpha and beta');
    await expect(verifyWindowsArtifacts(root, { previewVersion: version + '.2' })).rejects.toThrow('installer does not match');
    await writeFile(blockmap, '');
    await expect(verifyWindowsArtifacts(root, options)).rejects.toThrow('blockmap is empty');
    await writeFile(blockmap, 'blockmap');
    await writeFile(metadata, stringify({ ...manifest, version: '1.2.3' }));
    await expect(verifyWindowsArtifacts(root, options)).rejects.toThrow('Wrong preview channel or version');
    await writeFile(metadata, stringify(manifest));
    await writeFile(path.join(root, 'latest.yml'), stringify(manifest));
    await expect(verifyWindowsArtifacts(root, options)).rejects.toThrow('Wrong preview channel or version');
    await rm(path.join(root, 'latest.yml'));
    await writeFile(path.join(root, name), 'stale');
    await expect(verifyWindowsArtifacts(root, options)).rejects.toThrow('hash or size');
  });
});

describe('offline Windows release verification', () => {
  it('verifies the installer, staged app, signed uninstaller reference, receipts and final update hashes', async () => {
    const { root, options, readSignature } = await fixture();
    const report = await verifyWindowsArtifacts(root, options);
    expect(readSignature).toHaveBeenCalledTimes(3);
    expect(report.files.map((file: { kind: string }) => file.kind)).toEqual(['installer', 'packaged-application', 'signed-uninstaller-reference']);
    expect(JSON.parse(await readFile(path.join(root, 'signing-evidence/verification.json'), 'utf8')).installed).toBe(false);
  });

  it('rechecks the upstream signature after extension dependencies are recopied without adding a cloud receipt', async () => {
    const { root, options } = await fixture();
    const file = path.join(root, 'win-unpacked/resources/openclaw/dist/extensions/memory-core',
      'node_modules/@openclaw/fs-safe/dist/windows-security-helper.exe');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, 'upstream helper');
    const report = await verifyWindowsArtifacts(root, {
      readSignature: (input: string) => input === file
        ? { status: 'Valid', commonName: 'OpenClaw Foundation', timestamped: true, thumbprint: 'A'.repeat(40) }
        : options.readSignature(),
    });
    expect(report.files).toContainEqual(expect.objectContaining({
      kind: 'upstream-security-helper', file: path.relative(root, file), commonName: 'OpenClaw Foundation',
    }));
    expect(report.cloudSignaturesRecorded).toBe(3);
    await expect(verifyWindowsArtifacts(root, options)).rejects.toThrow('OpenClaw Foundation');
  });

  it.each(['hash', 'size', 'top-level'])('rejects stale update %s after signing', async (field) => {
    const { root, manifest, options } = await fixture();
    if (field === 'hash') manifest.files[0].sha512 = 'unsigned hash';
    if (field === 'size') manifest.files[0].size++;
    if (field === 'top-level') manifest.sha512 = 'unsigned hash';
    await writeFile(path.join(root, 'latest.yml'), stringify(manifest));
    await expect(verifyWindowsArtifacts(root, options)).rejects.toThrow(/hash or size|Top-level update hash/);
  });

  it('rejects a valid same-name certificate with a different fingerprint', async () => {
    const { root, readSignature, options } = await fixture();
    readSignature.mockResolvedValueOnce({ status: 'Valid', commonName: SIGNING_IDENTITY.publisherName, thumbprint: '0'.repeat(40), timestamped: true });
    await expect(verifyWindowsArtifacts(root, options)).rejects.toThrow('fingerprint');
  });

  it('detects a replaced signed file even if the signature inspector accepts it', async () => {
    const { root, name, options } = await fixture();
    await writeFile(path.join(root, name), 'another valid signed setup');
    await expect(verifyWindowsArtifacts(root, options)).rejects.toThrow('differs from its signing receipt');
  });

  it('requires the updater to contain the expected publisher', async () => {
    const { root, options } = await fixture();
    await writeFile(path.join(root, 'win-unpacked/resources/app-update.yml'), stringify({ publisherName: ['Another Publisher'] }));
    await expect(verifyWindowsArtifacts(root, options)).rejects.toThrow('updater publisher');
  });

  it('checks actual installed app and uninstaller without credentials or cloud access', async () => {
    const { root, options, readSignature } = await fixture();
    await writeFile(path.join(root, 'ClawX.exe'), 'installed app');
    await writeFile(path.join(root, 'Uninstall ClawX.exe'), 'installed uninstaller');
    const report = await verifyWindowsArtifacts(root, { ...options, installed: true });
    expect(report.installed).toBe(true);
    expect(readSignature).toHaveBeenCalledTimes(2);
  });
});
