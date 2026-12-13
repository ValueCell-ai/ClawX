# Windows production signing

ClawX uses SSL.com OV/eSigner for Windows release signing. Electron-builder
26 calls `scripts/windows-signing.cjs` while building the NSIS installer. It signs
the application and uninstaller before the outer installer, then generates
blockmaps and update manifests from the signed installer. ClawX uses CodeSignTool
directly inside the builder hook.

## Repository configuration

Configure these Actions Secrets independently in `ValueCell-ai/ClawX` (and in
`intellispectrum/ClawX-biz` when its shared workflow is enabled):

| Secret | Value |
| --- | --- |
| `ES_USERNAME` | SSL.com account with permission to use the company credential |
| `ES_PASSWORD` | That account's password |
| `CREDENTIAL_ID` | The current production eSigner signing credential |
| `ES_TOTP_SECRET` | That credential's long-lived signing TOTP secret |

GitHub cannot reveal another repository's Secret values. Configure them from
their original secure source or grant access to an organization Secret. Account
login MFA and a current six-digit OTP are not the signing TOTP secret.
`ES_CREDENTIAL_ID` remains a compatibility alias for PR #1334/#51 integrations;
setting both names to different values fails preflight.

The default public identity is `VALUECELL LIMITED`, certificate SHA-1 fingerprint
`7263061433E18E057460BDA1E99AC3C1D2C5C204`, verified by the production signing trial.
The fingerprint identifies the certificate; file signing uses SHA-256. Certificate
renewal must update this policy and the signing credential together. The optional
`WINDOWS_PUBLISHER_NAME` and `WINDOWS_CERTIFICATE_THUMBPRINT` environment overrides
allow another explicitly configured shared consumer identity. Current community
workflows use the defaults. No publisher repository variable is required.

## Build and verification

Release, Windows Build Test and Package Windows (Manual) all sign their Windows
artifacts, including alpha/beta. Release and Package Windows (Manual) require
source from the default branch's history before dependency installation.
Windows Build Test permits the selected workflow branch for a first candidate
before merging, and pins checkout to that workflow run's commit. It has no separate
source-ref input. Select the reviewed integration branch when dispatching it;
the repository's workflow operators are trusted to authorize that code and its
chargeable signing requests. This is not an independent approval boundary.
Preparing runtimes, frontend and bundled dependencies does not receive eSigner
Secrets. Only the builder step receives them. Java 17 and the SHA-256-pinned
CodeSignTool 1.3.3 archive are used with production endpoints and malware blocking.

Start with **Windows Build Test**, which uploads candidates without publishing.
The package version comes from `package.json`; its legacy `version` input does
not override the application version. **Package Windows (Manual)** is another
non-publishing entry point. Tag-triggered **Release** retains its existing public
release behavior and should be used after candidate acceptance.

The current x64 layout calls for seven eSigner requests. The company signs
`agent-browser.exe`, the subsystem-patched `cua-driver.exe`, `uv.exe`, `ClawX.exe`,
`elevate.exe`, the NSIS uninstaller and the installer. The hook preserves valid
timestamped vendor signatures on `node.exe`, `uv.exe` and `agent-browser.exe` in
`resources/bin`. Currently only Node ships with such a signature.

The hook also preserves the timestamped **OpenClaw Foundation** signature on
`resources/openclaw/dist/windows-security-helper.exe` and the four copies under
`dist/extensions/<extension>/node_modules/@openclaw/fs-safe/dist` in OpenClaw.
The allowed extensions are `cua-computer`, `file-transfer`, `memory-core` and
`migrate-claude`. An invalid signature, missing timestamp or different publisher
stops the build. The upload gate rechecks these paths in the staged package
because `afterPack` copies extension dependencies again. The report lists these
OpenClaw signatures separately from cloud signing receipts.

The hook blocks an eighth request per builder process and stops after a failed
request. Review changes to bundled dependencies if a build hits this limit.
A successful request may be billed even if later packaging fails.
Check eSigner Signing Logs before rerunning a failed build. Workflows using the
same credential share its quota; neither this limit nor receipts report remaining balance.

The upload gate checks Windows trust `Valid`, publisher, certificate fingerprint
and timestamp for the final installer, staged `ClawX.exe` and a saved signed
uninstaller reference. It checks their full SHA-256 against the signing receipts,
the embedded updater publisher, a nonempty blockmap, and both SHA-512 entries and
file sizes in the final update manifests. The separate `windows-signing-evidence-*`
Actions artifact contains the uninstaller reference, JSONL receipts and verification
report. Failed builds retain completed receipts when available. This evidence is
not published with the installer.

The staged app and uninstaller reference do not prove actual installed files.
Install the same candidate on an acceptance machine, then run this offline check
from a checkout with dependencies installed:

```powershell
node scripts/verify-windows-signing.cjs --installed 'D:\Software\clawx'
```

Check installer SHA-256 against its candidate report, then test application
startup, installation and uninstallation. For auto-update, use an isolated feed
and exercise an existing official version to signed A, then signed A to signed B.
The second hop tests the new publisher check. Reject an unexpected publisher in
an isolated negative case. Preserve the same final signed EXE, blockmap and
manifest across GitHub and OSS; do not sign again after generating metadata.
Default Windows trust, SmartScreen/SAC behavior and lifecycle tests are separate
acceptance results. Local unit tests do not count as production signing.

Unsigned local `pnpm run package:win` remains available without signing Secrets.
Set `CLAWX_WINDOWS_SIGNING=1` to use the signing hook; `--check` only checks local
configuration and tool availability, without testing cloud authentication.
The Windows wrapper refuses an unsigned `--publish always` invocation.

Vendor references: [CodeSignTool](https://www.ssl.com/guide/esigner-codesigntool-command-guide/)
and [the official eSigner Action](https://github.com/SSLcom/esigner-codesign/tree/b7f8ff36fc0de8690fbbab8e5b4421d29802f747).

Use the `lifecycle` mode to test an existing signed installer without additional
signing requests. See [signed Windows lifecycle acceptance](windows-signing-lifecycle-acceptance.md)
for workflow inputs and the results of the one-time two-hop update check.
