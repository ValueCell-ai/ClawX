'use strict';

// Offline release gate. Installation acceptance additionally checks the actual
// installed ClawX.exe and uninstaller with --installed <installation directory>.
const fs = require('node:fs/promises');
const path = require('node:path');
const { parse } = require('yaml');
const {
  readSignature, assertExpectedSignature, hashFile, getWindowsSigningIdentity, isNsisUninstaller,
  OPENCLAW_HELPER_PATHS, assertOpenClawHelperSignature,
} = require('./windows-signing.cjs');

async function verifyWindowsArtifacts(directory = 'release', options = {}) {
  const root = path.resolve(directory);
  const inspect = options.readSignature || readSignature;
  const identity = options.identity || getWindowsSigningIdentity();
  const results = [];
  const checkCompanySignature = signature => assertExpectedSignature(signature, identity.publisherName, identity.thumbprint);
  const verify = async (file, kind, check = checkCompanySignature) => {
    const signature = await inspect(file);
    check(signature);
    const result = { file: path.relative(root, file), kind, sha256: await hashFile(file), ...signature };
    results.push(result);
    return result;
  };
  if (options.installed) {
    await verify(path.join(root, 'ClawX.exe'), 'installed-application');
    await verify(path.join(root, 'Uninstall ClawX.exe'), 'installed-uninstaller');
    return { identity, installed: true, files: results };
  }

  const names = await fs.readdir(root);
  const installers = names.filter(name => /^ClawX-.+-win-(x64|arm64)\.exe$/.test(name));
  if (!installers.length) throw new Error('No Windows installer found.');
  if (options.previewVersion !== undefined) {
    const { windowsPreviewChannel } = require('./windows-signing-policy.cjs');
    const version = options.previewVersion;
    const channel = windowsPreviewChannel(version);
    if (!channel) throw new Error('Only alpha and beta builds may skip Windows signing.');
    if (installers.length !== 1 || installers[0] !== `ClawX-${version}-win-x64.exe`) {
      throw new Error('Preview installer does not match package.json.');
    }
    const manifests = await verifyUpdateMetadata(root, names, installers, { channel, version });
    return { channel, version, installers, manifests };
  }
  const receipts = (await fs.readFile(path.join(root, 'signing-evidence/signing-receipt.jsonl'), 'utf8'))
    .trim().split(/\r?\n/).map(line => JSON.parse(line));
  if (!receipts.length) throw new Error('Signing receipt is empty.');
  const checkReceipt = (result, predicate) => {
    if (!receipts.some(item => predicate(item) && item.signedSha256 === result.sha256 && item.thumbprint === identity.thumbprint)) {
      throw new Error(`Final artifact differs from its signing receipt: ${result.file}`);
    }
  };
  for (const name of installers) {
    const installer = await verify(path.join(root, name), 'installer');
    checkReceipt(installer, item => item.file === name);
    const unpacked = name.endsWith('-arm64.exe') ? 'win-arm64-unpacked' : 'win-unpacked';
    const app = await verify(path.join(root, unpacked, 'ClawX.exe'), 'packaged-application');
    checkReceipt(app, item => item.file === 'ClawX.exe');
    // afterPack recopies extension dependencies after the builder's signing hook.
    for (const relative of OPENCLAW_HELPER_PATHS) {
      const file = path.join(root, unpacked, relative);
      try {
        await fs.access(file);
      } catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      await verify(file, 'upstream-security-helper', assertOpenClawHelperSignature);
    }
    const update = parse(await fs.readFile(path.join(root, unpacked, 'resources/app-update.yml'), 'utf8'));
    if (!Array.isArray(update.publisherName) || !update.publisherName.includes(identity.publisherName)) {
      throw new Error('Packaged updater publisher does not match the signing policy.');
    }
  }
  const uninstaller = await verify(path.join(root, 'signing-evidence/uninstaller.exe'), 'signed-uninstaller-reference');
  checkReceipt(uninstaller, item => isNsisUninstaller(item.file));

  const manifests = await verifyUpdateMetadata(root, names, installers);
  const report = { identity, installed: false, files: results, manifests, cloudSignaturesRecorded: receipts.length };
  await fs.writeFile(path.join(root, 'signing-evidence/verification.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}

async function verifyUpdateMetadata(root, names, installers, preview) {
  for (const name of installers) {
    if (!(await fs.stat(path.join(root, name + '.blockmap'))).size) throw new Error('Installer blockmap is empty.');
  }
  const manifests = names.filter(name => name.endsWith('.yml') && !name.startsWith('builder-'));
  const covered = new Set();
  for (const name of manifests) {
    const manifest = parse(await fs.readFile(path.join(root, name), 'utf8'));
    if (preview && (name !== `${preview.channel}.yml` || manifest?.version !== preview.version)) {
      throw new Error(`Wrong preview channel or version: ${name}`);
    }
    if (!Array.isArray(manifest?.files) || !manifest.files.length) throw new Error(`Missing update entries: ${name}`);
    for (const entry of manifest.files) {
      if (!installers.includes(entry.url)) throw new Error(`Unexpected installer in update metadata: ${name}`);
      const file = path.join(root, entry.url);
      const digest = await hashFile(file, 'sha512', 'base64');
      if (entry.sha512 !== digest || entry.size !== (await fs.stat(file)).size) {
        throw new Error(`Update hash or size differs from installer: ${name}`);
      }
      covered.add(entry.url);
    }
    const main = manifest.files.find(entry => entry.url === manifest.path);
    if (!main || manifest.sha512 !== main.sha512) throw new Error(`Top-level update hash differs: ${name}`);
  }
  if (installers.some(name => !covered.has(name))) throw new Error('An installer has no update metadata.');
  return manifests;
}

module.exports = { verifyWindowsArtifacts };
if (require.main === module) {
  const args = process.argv.slice(2);
  const installed = args[0] === '--installed';
  const preview = args[0] === '--preview';
  const directory = installed ? args[1] : preview ? 'release' : (args[0] || 'release');
  if ((installed && args.length !== 2) || (!installed && args.length > 1)) {
    console.error('Usage: node scripts/verify-windows-signing.cjs [release-directory | --preview | --installed installation-directory]');
    process.exitCode = 1;
  } else {
    const previewVersion = preview ? require('../package.json').version : undefined;
    verifyWindowsArtifacts(directory, { installed, previewVersion }).then(report => console.log(JSON.stringify(report, null, 2)), error => {
      console.error(error.message);
      process.exitCode = 1;
    });
  }
}
