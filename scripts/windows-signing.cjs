'use strict';

// electron-builder 26 custom signing hook. SSL.com only receives the digest;
// credentials are arguments to Java directly, never a shell command or log.
const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createReadStream, existsSync, promises: fs } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const REQUIRED_ENV = Object.freeze([
  'ES_USERNAME', 'ES_PASSWORD', 'ES_TOTP_SECRET', 'ES_CODE_SIGN_TOOL_PATH',
]);
// Production signing identity. Rotate it with the credential.
const SIGNING_IDENTITY = Object.freeze({
  publisherName: 'VALUECELL LIMITED',
  thumbprint: '7263061433E18E057460BDA1E99AC3C1D2C5C204',
});
const MAX_SIGNING_REQUESTS = 7;
const OPENCLAW_HELPER_PATHS = Object.freeze([
  'resources/openclaw/dist/windows-security-helper.exe',
  ...['cua-computer', 'file-transfer', 'memory-core', 'migrate-claude'].map(extension =>
    `resources/openclaw/dist/extensions/${extension}/node_modules/@openclaw/fs-safe/dist/windows-security-helper.exe`),
]);

async function hashFile(file, algorithm = 'sha256', encoding = 'hex') {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest(encoding);
}
const TOOL_JAR = 'code_sign_tool-1.3.3.jar';
const SIGNATURE_SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
try {
  $signature = Get-AuthenticodeSignature -LiteralPath $env:CLAWX_SIGNATURE_FILE
  $commonName = $null
  if ($null -ne $signature.SignerCertificate) {
    $commonName = $signature.SignerCertificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
  }
  [ordered]@{
    status = $signature.Status.ToString()
    commonName = $commonName
    thumbprint = $(if ($null -ne $signature.SignerCertificate) { $signature.SignerCertificate.Thumbprint } else { $null })
    timestamped = ($null -ne $signature.TimeStamperCertificate)
  } | ConvertTo-Json -Compress
} catch { exit 1 }
`;

function isWindowsSigningEnabled(env = process.env) {
  const value = env.CLAWX_WINDOWS_SIGNING;
  if (value === undefined || value === '' || value === '0') return false;
  if (value === '1') return true;
  throw new Error('CLAWX_WINDOWS_SIGNING must be 0 or 1.');
}

function getWindowsSigningIdentity(env = process.env) {
  const publisherName = env.WINDOWS_PUBLISHER_NAME || SIGNING_IDENTITY.publisherName;
  const thumbprint = env.WINDOWS_CERTIFICATE_THUMBPRINT || SIGNING_IDENTITY.thumbprint;
  // The publisher is the certificate CN, not a complete distinguished name.
  if (!publisherName.trim() || /[\r\n\0]/.test(publisherName)) {
    throw new Error('WINDOWS_PUBLISHER_NAME must be a single certificate common name.');
  }
  if (!/^[a-fA-F0-9]{40}$/.test(thumbprint)) throw new Error('WINDOWS_CERTIFICATE_THUMBPRINT must be a certificate SHA-1 fingerprint.');
  return { publisherName, thumbprint: thumbprint.toUpperCase() };
}

function assertWindowsSigningReady(env = process.env, options = {}) {
  if (!isWindowsSigningEnabled(env)) {
    throw new Error('Set CLAWX_WINDOWS_SIGNING=1 to enable Windows signing.');
  }
  if ((options.platform || process.platform) !== 'win32') {
    throw new Error('Windows release signing requires a Windows runner.');
  }
  const missing = REQUIRED_ENV.filter((name) => !env[name] || !env[name].trim());
  const credentialId = env.CREDENTIAL_ID || env.ES_CREDENTIAL_ID;
  if (!credentialId || !credentialId.trim()) missing.push('CREDENTIAL_ID');
  if (missing.length) throw new Error(`Missing Windows signing configuration: ${missing.join(', ')}.`);
  if (env.CREDENTIAL_ID && env.ES_CREDENTIAL_ID && env.CREDENTIAL_ID !== env.ES_CREDENTIAL_ID) {
    throw new Error('CREDENTIAL_ID and ES_CREDENTIAL_ID disagree.');
  }
  const { publisherName, thumbprint } = getWindowsSigningIdentity(env);
  const javaHome = env.JAVA_HOME || env.JAVA_HOME_17_X64;
  if (!javaHome) throw new Error('Windows signing requires Java 17 (JAVA_HOME).');
  const toolDirectory = path.resolve(env.ES_CODE_SIGN_TOOL_PATH);
  const javaPath = path.join(javaHome, 'bin', 'java.exe');
  const jarPath = path.join(toolDirectory, 'jar', TOOL_JAR);
  const hasFile = options.existsSync || existsSync;
  if (!hasFile(javaPath)) throw new Error('Windows signing Java executable is missing.');
  if (!hasFile(jarPath) || !hasFile(path.join(toolDirectory, 'conf', 'code_sign_tool.properties'))) {
    throw new Error('Pinned CodeSignTool installation is missing; run scripts/setup-windows-signing.ps1.');
  }
  return { toolDirectory, javaPath, jarPath, publisherName, thumbprint: thumbprint.toUpperCase(), credentialId };
}

function getWindowsSigningConfig(env = process.env, options = {}) {
  if (!isWindowsSigningEnabled(env)) return null;
  const { publisherName } = assertWindowsSigningReady(env, options);
  return {
    forceCodeSigning: true,
    win: {
      verifyUpdateCodeSignature: true,
      signtoolOptions: {
        sign: __filename,
        publisherName: [publisherName],
        signingHashAlgorithms: ['sha256'],
      },
    },
  };
}

function executeCaptured(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, {
      ...options,
      shell: false,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 120_000,
      maxBuffer: 1024 * 1024,
    }, (error, stdout) => {
      // execFile errors contain the command line, including credentials. Never
      // propagate the original error/cause or the program's stdout/stderr.
      if (error) reject(new Error('Signing subprocess failed (output suppressed).'));
      else resolve(stdout);
    });
  });
}

async function readSignature(file, env = process.env, execute = executeCaptured) {
  try {
    // PowerShell 7's inherited module path breaks Windows PowerShell 5.1's
    // Microsoft.PowerShell.Security module, including Authenticode inspection.
    const inspectionEnv = { ...env, CLAWX_SIGNATURE_FILE: file };
    for (const name of Object.keys(inspectionEnv)) {
      if (name.toLowerCase() === 'psmodulepath') delete inspectionEnv[name];
    }
    const output = await execute('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(SIGNATURE_SCRIPT, 'utf16le').toString('base64'),
    ], { env: inspectionEnv });
    const signature = JSON.parse(output.replace(/^\uFEFF/, '').trim());
    if (typeof signature.status !== 'string' || typeof signature.timestamped !== 'boolean') throw new Error();
    return signature;
  } catch {
    throw new Error('Windows Authenticode inspection failed (output suppressed).');
  }
}

function assertExpectedSignature(signature, publisherName = SIGNING_IDENTITY.publisherName, thumbprint = SIGNING_IDENTITY.thumbprint) {
  if (signature.status !== 'Valid') throw new Error('Windows Authenticode signature is not valid.');
  if (signature.commonName !== publisherName) throw new Error('Windows Authenticode publisher does not match WINDOWS_PUBLISHER_NAME.');
  if (typeof signature.thumbprint !== 'string' || signature.thumbprint.toUpperCase() !== thumbprint.toUpperCase()) {
    throw new Error('Windows Authenticode certificate fingerprint does not match WINDOWS_CERTIFICATE_THUMBPRINT.');
  }
  if (!signature.timestamped) throw new Error('Windows Authenticode signature has no trusted timestamp.');
}

function isOpenClawHelper(file) {
  const normalized = file.replaceAll('\\', '/').toLowerCase();
  return OPENCLAW_HELPER_PATHS.some(relative =>
    normalized.endsWith('/win-unpacked/' + relative) || normalized.endsWith('/win-arm64-unpacked/' + relative));
}

function assertOpenClawHelperSignature(signature) {
  if (signature.status !== 'Valid' || signature.commonName !== 'OpenClaw Foundation' || !signature.timestamped) {
    throw new Error('windows-security-helper.exe requires a valid timestamped OpenClaw Foundation signature.');
  }
}

function isBundledBinHelper(file) {
  // Only unchanged, known bundled helpers may retain their vendor identity.
  // In particular, never skip the app, an installer or an arbitrary signed EXE.
  // cua-driver.exe is intentionally excluded: its PE subsystem is patched.
  return /[\\/]resources[\\/]bin[\\/](?:node|uv|agent-browser)\.exe$/i.test(file);
}

function isNsisUninstaller(file) {
  const name = path.basename(file);
  // NSIS target filenames differ between electron-builder releases.
  return /^__uninstaller-.+\.exe$/i.test(name) || /^ClawX-.+-win-(?:x64|arm64)\.__uninstaller\.exe$/i.test(name);
}

function createWindowsSigner(options = {}) {
  const env = options.env || process.env;
  const execute = options.execute || executeCaptured;
  let requests = 0;
  let failed = false;
  return async function signWindowsFile(configuration) {
    if (failed) throw new Error('A signing request already failed; inspect eSigner Signing Logs before retrying.');
    const ready = assertWindowsSigningReady(env, options);
    if (configuration.hash !== 'sha256' || configuration.isNest) {
      throw new Error('Windows signing requires one SHA-256 signing pass.');
    }
    if (typeof configuration.path !== 'string' || !configuration.path) {
      throw new Error('Windows signing requires an input file.');
    }
    const inputFile = path.resolve(configuration.path);
    try {
      if (!(await fs.stat(inputFile)).isFile()) throw new Error();
    } catch {
      throw new Error('Windows signing input file is missing or unreadable.');
    }

    let outputDirectory;
    try {
      // Never replace an unexpected OpenClaw signature with the company identity.
      if (isOpenClawHelper(inputFile)) {
        assertOpenClawHelperSignature(await readSignature(inputFile, env, execute));
        return;
      }
      if (isBundledBinHelper(inputFile)) {
        const existing = await readSignature(inputFile, env, execute);
        if (existing.status === 'Valid' && existing.timestamped && typeof existing.commonName === 'string' && existing.commonName) return;
      }

      const originalSha256 = await hashFile(inputFile);
      outputDirectory = await fs.mkdtemp(path.join(options.tempRoot || tmpdir(), 'clawx-sign-'));
      const args = [
        '-jar', ready.jarPath, 'sign',
        `-username=${env.ES_USERNAME}`,
        `-password=${env.ES_PASSWORD}`,
        `-credential_id=${ready.credentialId}`,
        `-totp_secret=${env.ES_TOTP_SECRET}`,
        `-input_file_path=${inputFile}`,
        `-output_dir_path=${outputDirectory}`,
        '-malware_block=true',
      ];
      // Reserve synchronously immediately before the call: builder may invoke
      // hooks concurrently, so checking before an awaited hash is insufficient.
      if (requests >= MAX_SIGNING_REQUESTS) throw new Error('Windows signing request limit exceeded; review the signing scope.');
      if (failed) throw new Error('A signing request already failed; inspect eSigner Signing Logs before retrying.');
      const request = ++requests;
      try {
        await execute(ready.javaPath, args, {
          cwd: ready.toolDirectory,
          env: { ...env, CODE_SIGN_TOOL_PATH: ready.toolDirectory },
        });
      } catch {
        throw new Error('CodeSignTool failed; release signing stopped (output suppressed).');
      }
      const signedFile = path.join(outputDirectory, path.basename(inputFile));
      try {
        if (!(await fs.stat(signedFile)).isFile()) throw new Error();
      } catch {
        throw new Error('CodeSignTool did not produce the signed file.');
      }
      assertExpectedSignature(await readSignature(signedFile, env, execute), ready.publisherName, ready.thumbprint);
      // Only replace the original after the returned file has passed verification.
      await fs.copyFile(signedFile, inputFile);
      assertExpectedSignature(await readSignature(inputFile, env, execute), ready.publisherName, ready.thumbprint);
      if (env.CLAWX_SIGNING_EVIDENCE_DIR) {
        const evidenceDirectory = path.resolve(env.CLAWX_SIGNING_EVIDENCE_DIR);
        await fs.mkdir(evidenceDirectory, { recursive: true });
        if (isNsisUninstaller(inputFile)) {
          await fs.copyFile(inputFile, path.join(evidenceDirectory, 'uninstaller.exe'));
        }
        await fs.appendFile(path.join(evidenceDirectory, 'signing-receipt.jsonl'), JSON.stringify({
          file: path.basename(inputFile), originalSha256,
          signedSha256: await hashFile(inputFile),
          thumbprint: ready.thumbprint, publisherName: ready.publisherName, timestamped: true,
          request,
        }) + '\n');
      }
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      if (outputDirectory) await fs.rm(outputDirectory, { recursive: true, force: true });
    }
  };
}

function checkCli(args, env = process.env, options = {}) {
  if (args.length !== 1 || args[0] !== '--check') throw new Error('Usage: node scripts/windows-signing.cjs --check');
  assertWindowsSigningReady(env, options);
  return 'Windows signing configuration is ready; no signing request was sent.';
}

module.exports = createWindowsSigner();
module.exports.createWindowsSigner = createWindowsSigner;
module.exports.getWindowsSigningConfig = getWindowsSigningConfig;
module.exports.assertWindowsSigningReady = assertWindowsSigningReady;
module.exports.isWindowsSigningEnabled = isWindowsSigningEnabled;
module.exports.checkCli = checkCli;
module.exports.readSignature = readSignature;
module.exports.assertExpectedSignature = assertExpectedSignature;
module.exports.OPENCLAW_HELPER_PATHS = OPENCLAW_HELPER_PATHS;
module.exports.assertOpenClawHelperSignature = assertOpenClawHelperSignature;
module.exports.SIGNING_IDENTITY = SIGNING_IDENTITY;
module.exports.getWindowsSigningIdentity = getWindowsSigningIdentity;
module.exports.MAX_SIGNING_REQUESTS = MAX_SIGNING_REQUESTS;
module.exports.hashFile = hashFile;
module.exports.isNsisUninstaller = isNsisUninstaller;

if (require.main === module) {
  try {
    console.log(checkCli(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
