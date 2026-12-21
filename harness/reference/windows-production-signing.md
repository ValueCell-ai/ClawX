# Windows signing and releases

Merge a version PR into `main`, then push the matching tag on the reviewed
commit to [publish a release](#publish-a-release). Merging alone does not
publish. Once [Actions secrets](#repository-configuration) are configured,
the Release workflow signs stable Windows packages with SSL.com OV/eSigner.
**Windows alpha and beta packages skip signing.** No local certificate is needed.

## Choose a workflow

| Goal | Entry point | Expected eSigner requests (x64) | Destination |
| --- | --- | ---: | --- |
| Local development | `pnpm run package:win` with `CLAWX_WINDOWS_SIGNING` unset | 0 | Local `release/` |
| Test a signed package on the default branch or an unsigned preview on a development branch | [Windows Build Test](../../.github/workflows/win-build-test.yml) → `build` | 7 stable, 0 alpha/beta | Actions artifacts |
| Check a signed install, uninstall and reinstall | Windows Build Test → `lifecycle` | 0 | Actions reports and screenshots |
| Package a commit from the default branch's history | [Package Windows (Manual)](../../.github/workflows/package-win-manual.yml) → `ref` | 7 stable, 0 alpha/beta | Separate Actions artifacts |
| Publish a version | [Release](../../.github/workflows/release.yml) via a `v*` tag | 7 stable, 0 alpha/beta | GitHub Releases and OSS |

All three CI build workflows read the [signing policy](../../scripts/windows-signing-policy.cjs)
from the checked-out `package.json` version. Only `-alpha` and `-beta` prereleases
such as `1.2.3-beta.1` skip eSigner. Stable versions and other suffixes such as
`-rc.1` require signing. A development branch called `beta` with version
`1.2.3` fails Windows Build Test before dependency installation. Never retry
a failed stable build as unsigned.

> **Publication warning.** A manual **Release** run on a branch skips GitHub
> Release creation but can still **clear and replace the live OSS channel**.
> Its required `version` must match `package.json` exactly, without a leading
> `v`. The input does not change the package version. Use **Windows Build Test**
> for a trial. The local `pnpm run release` script requests `--publish always`.

## Test a package without publishing

1. In **Actions → Windows Build Test → Run workflow**, select `build`.
   For a signed candidate, merge first and select the default branch (`main`).
   Development branches can test alpha and beta versions without signing.
   Leave lifecycle fields empty. The legacy `version`
   input is ignored. Check the commit and **Select Windows signing policy**.
2. For a **signed build**, check **Verify Windows signatures and update metadata**.
   Download `signed-win-exe-<run ID>-<attempt>` (7 days) and
   `windows-signing-evidence-<run ID>-<attempt>` (14 days). In
   `verification.json`, check the `installer` entry's publisher, timestamp,
   status and SHA-256. Compare `cloudSignaturesRecorded` with the lines in
   `signing-receipt.jsonl`.
3. For an **alpha or beta build**, download `unsigned-win-exe-<run ID>-<attempt>`.
   The workflow skips Java, CodeSignTool, eSigner credentials and signing
   evidence. It checks the x64 installer name, nonempty blockmap, channel
   manifest name, version, SHA-512 and size. The preview client has no
   publisher pin. Keep it on its own channel. A signed client still requires
   the expected publisher and will reject an unsigned preview update.
4. For a **signed stable** install test, run Windows Build Test in `lifecycle` mode.
   Use the successful first attempt's numeric run ID as `candidate_run` and
   the **installer SHA-256** as `installer_sha256`. The ZIP digest and manifest
   SHA-512 identify different things. This mode reuses the signed package.
   See [lifecycle acceptance](windows-signing-lifecycle-acceptance.md).

[Build 20](https://github.com/ValueCell-ai/ClawX/actions/runs/49074051660)
recorded seven requests for 13 files handled by the hook.
[Lifecycle run 21](https://github.com/ValueCell-ai/ClawX/actions/runs/49076129784)
verified that installer without signing again. Use fresh run IDs and hashes
for new candidates.

## Publish a release

For example, [PR #1360](https://github.com/ValueCell-ai/ClawX/pull/1360)
changed only the root version from `0.7.0` to `0.7.1`. The annotated
`v0.7.1` tag on the merged commit `24115add` started
[Release #276](https://github.com/ValueCell-ai/ClawX/actions/runs/45153327342).
This is the release sequence to follow. Windows signing runs inside Release.
A separate test build is optional.

### Prepare the version

1. Branch from current `main`. Edit only the root [package.json](../../package.json)
   `version` for the version bump. Use the full version without `v`. Run
   `node scripts/assert-release-version.mjs` to check tag availability and
   `git diff --check`. Open a version PR, review the diff and merge it into
   `main`. Identify the reviewed commit to release, including any follow-up
   fixes. If the intended version is already merged, skip the bump.
2. Check macOS signing and notarization secrets and OSS credentials. For
   signed Windows builds also check the [four signing secrets](#repository-configuration)
   and [available signing quota](#signing-quota-and-retries). Release builds
   all three platforms. A Windows test does not exercise macOS, Linux or OSS.
3. Confirm the exact commit, version and tag availability again. Substitute
   the reviewed commit ID for `REVIEWED_SHA` and the full version, including
   any preview suffix, for `X.Y.Z`.

   ```sh
   git fetch origin main --tags
   git merge-base --is-ancestor REVIEWED_SHA origin/main
   git show REVIEWED_SHA:package.json
   git tag --list vX.Y.Z
   git ls-remote --tags origin refs/tags/vX.Y.Z
   ```

   Stop if any command fails, the version differs or either lookup finds an
   existing tag. The [version check](../../scripts/assert-tag-matches-package.mjs)
   runs before the build matrix. The Windows job checks default-branch ancestry.

### Trigger publication

When ready to publish, create and push **only the intended tag** on the
reviewed commit. The push starts Release automatically.

```sh
git tag -a vX.Y.Z REVIEWED_SHA -m "ClawX vX.Y.Z"
git push origin refs/tags/vX.Y.Z
```

**Version command side effects.** The repository also defines
`pnpm run version:patch`, `version:minor`, `version:major` and prerelease
scripts that call `pnpm version`. The [preversion hook](../../scripts/pre-version-fetch-tags.mjs)
fetches tags, the [version hook](../../scripts/assert-release-version.mjs)
checks for duplicates, and [postversion](../../scripts/post-version-push.mjs)
pushes the current branch followed by the new tag. This path can trigger a
release immediately. Do not use it to prepare a version-only PR or combine
it with the manual tag steps above.

### Verify publication

1. In **Actions → Release**, confirm the tag, commit, `validate-release` and
   all three platform builds. Check `release-win` and, for a signed version,
   the **Release run's own** signing evidence.
2. After the builds succeed, `publish` creates a public GitHub prerelease with
   assets. In parallel, `upload-oss` replaces the selected channel and archives
   the files under `releases/vX.Y.Z/`. OSS clients can see the new version
   before GitHub marks it Latest.
3. Check both jobs and `finalize`. On a tag, `finalize` waits for both uploads
   before promoting a stable release. Alpha and beta stay prereleases.

   | Example tag | Windows build | GitHub result | Windows manifest on OSS |
   | --- | --- | --- | --- |
   | `v1.2.3` | Signed | Latest | `latest/latest.yml` |
   | `v1.2.3-alpha.0` | Unsigned | Pre-release | `alpha/alpha.yml` |
   | `v1.2.3-beta.1` | Unsigned | Pre-release | `beta/beta.yml` |

4. Inspect `https://oss.intelli-spectrum.com/<channel>/release-info.json` and
   the [updater's](../../electron/main/updater.ts) channel manifest. Download
   the Windows x64 EXE and blockmap. Compare the installer from GitHub and OSS
   against the manifest's SHA-512 and size and, for signed builds, the release
   evidence SHA-256.

### Signing quota and retries

A successful signed Windows x64 build currently makes **seven requests**.
The hook blocks an eighth request **per builder process**. It cannot cap
total consumption across attempts or repositories sharing the credential.
Release rebuilds the installer even if Windows Build Test already succeeded.
Budget **14 requests** for one signed trial plus one signed release, **zero**
for reusing the trial in `lifecycle`. Check the SSL.com account's remaining
quota and Signing Logs before a paid retry. Local receipts show completed
requests. Use SSL.com to confirm the account balance and actual billing.

Before retrying, check the failed job, its attempt number, the Windows job
status and the available artifacts. A cancelled job may have signed files.

| Failure | Recovery |
| --- | --- |
| macOS or Linux failed after Windows succeeded | If `release-win` is still available, choose **Re-run failed jobs** or retry just the failed job. Avoid **Re-run all jobs**. A new signed Windows build can use another seven requests. |
| Windows failed or was cancelled | Compare the failed step and available `signing-receipt.jsonl` with SSL.com Signing Logs. A request may count even if packaging later fails. Resolve the cause before rebuilding. Keep the publisher checks and quota cap enabled. |
| `publish`, `upload-oss` or `finalize` failed | Inspect both destinations first. OSS may be partially replaced or GitHub may already have public assets. Check that no newer version owns the channel. Retry only the affected job using the original artifacts where available. Keep the EXE, blockmap and manifest from one build together. |
| A code fix is needed | A rerun uses the original commit. Review and merge the fix, then prepare a new release from the corrected commit. Never move a published tag. |
| Build artifacts expired | The release artifacts are retained for seven days. Check what was already published before planning a rebuild. Budget for another signing pass and avoid replacing a published version with different bytes. |

[GitHub reruns dependent jobs too](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs).
A retry can continue into publication. For example,
[Release #275](https://github.com/ValueCell-ai/ClawX/actions/runs/43833557925)
for `v0.7.0` built Windows successfully on all four attempts while macOS
failed on the first three. Four such builds under the current eSigner policy
would use about **28 requests**. That run used the previous signer.

## Repository configuration

Configure these Actions secrets in `ValueCell-ai/ClawX` under **Settings →
Secrets and variables → Actions**. Other repositories using the shared
signing hook need access to the same set of secrets.

| Secret | Value |
| --- | --- |
| `ES_USERNAME` | SSL.com account with permission to use the company credential |
| `ES_PASSWORD` | That account's password |
| `CREDENTIAL_ID` | The current production eSigner signing credential |
| `ES_TOTP_SECRET` | That credential's long-lived signing TOTP secret |

GitHub cannot reveal another repository's Secret values. Configure them from
their original secure source or grant access to an organization Secret. Account
login MFA and a current six-digit OTP are not the signing TOTP secret.
`ES_CREDENTIAL_ID` remains a compatibility alias for older integrations.
Setting both names to different values fails preflight.

The default public identity is `VALUECELL LIMITED`, certificate SHA-1 fingerprint
`7263061433E18E057460BDA1E99AC3C1D2C5C204`, verified by the production signing trial.
The fingerprint identifies the certificate. File signing uses SHA-256. Certificate
renewal must update this policy and the signing credential together. The optional
`WINDOWS_PUBLISHER_NAME` and `WINDOWS_CERTIFICATE_THUMBPRINT` environment overrides
allow another explicitly configured shared consumer identity. Current community
workflows use the defaults. No publisher repository variable is required.

## How Windows signing works

Release and Package Windows (Manual) require a commit in the default branch's
history. Windows Build Test verifies the checkout against the dispatch SHA.
Before signing, it requires the full ref to match the repository's default
branch exactly. A tag or another branch pointing to the same SHA fails this
check. The separate Release workflow still accepts reviewed release tags.

These checks rely on trusted repository writers. They apply to revisions
containing the checks. Avoid dispatching old workflow revisions or rerunning
old signing jobs. Restrict changes to workflows and access to repository
secrets separately.

Only the signed builder step receives eSigner secrets. Electron-builder calls the
[Windows signing hook](../../scripts/windows-signing.cjs) with Java 17 and
the SHA-256-pinned CodeSignTool 1.3.3. It uses the production endpoints with
malware blocking enabled. It signs the application and NSIS
uninstaller before the outer installer, then generates the blockmap and
update manifest from that signed installer. The [verification step](../../scripts/verify-windows-signing.cjs)
checks those outputs before upload. Keep the installer, blockmap and manifest
unchanged across GitHub and OSS. Signing again would invalidate the metadata.

The current signed x64 layout calls for seven eSigner requests. The company signs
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

The hook stops after a failed request. If a build hits the request cap,
check for new bundled dependencies before [retrying](#signing-quota-and-retries).

The signed upload gate checks Windows trust `Valid`, publisher, certificate fingerprint
and timestamp for the final installer, staged `ClawX.exe` and a saved signed
uninstaller reference. It checks their full SHA-256 against the signing receipts,
the embedded updater publisher, a nonempty blockmap, and both SHA-512 entries and
file sizes in the final update manifests. The separate `windows-signing-evidence-*`
Actions artifact contains the uninstaller reference, JSONL receipts and verification
report. Failed builds retain completed receipts when available. This evidence is
not published with the installer.

To check the actual installed application and uninstaller on an acceptance
machine, run this offline check from a checkout with dependencies installed.
Substitute the installation directory on that machine.

```powershell
node scripts/verify-windows-signing.cjs --installed 'D:\Software\clawx'
```

Windows trust, SmartScreen/SAC behavior and lifecycle tests are separate
checks. The [one-time two-hop update test](windows-signing-lifecycle-acceptance.md#historical-installation-and-update-checks)
covered migration and publisher verification outside the current workflow.

Unsigned local `pnpm run package:win` remains available without signing Secrets.
Set `CLAWX_WINDOWS_SIGNING=1` to use the signing hook. `node scripts/windows-signing.cjs --check`
checks local configuration and tool availability without contacting eSigner.
The Windows wrapper refuses an unsigned `--publish always` invocation.

See [CodeSignTool](https://www.ssl.com/guide/esigner-codesigntool-command-guide/)
and [the official eSigner Action](https://github.com/SSLcom/esigner-codesign/tree/b7f8ff36fc0de8690fbbab8e5b4421d29802f747).
