# Signed Windows lifecycle acceptance

**Windows Build Test** offers two independent modes. Neither publishes a release.

| Mode | Operations |
| --- | --- |
| `build` (default) | Build one Windows x64 installer at the version in `package.json`. Stable builds upload a signed package and verification report. [Alpha and beta](windows-production-signing.md#choose-a-workflow) skip signing and cannot serve as lifecycle candidates. |
| `lifecycle` | Download one reviewed installer, check its SHA-256 and company signature, install it, launch it, uninstall with data retained, then reinstall and launch again. |

To run `lifecycle`, select a successful first attempt of a Windows Build Test
while its `signed-win-exe-<run ID>-1` artifact is still available. Enter that
run ID in `candidate_run`. For `installer_sha256`, use the `sha256` value of the
`installer` entry in the same run's `verification.json`. These inputs apply only
to `lifecycle`. Missing or invalid inputs stop acceptance without a new build.

The lifecycle job runs on a disposable GitHub-hosted Windows runner without
eSigner credentials. It installs under `RUNNER_TEMP` and refuses to use a runner
with existing ClawX processes, registration or profile settings. It verifies
the installed application and uninstaller, product version and rendered UI.
After uninstall, it checks file removal, registration, the CLI PATH entry and
retained data, waits for NSIS cleanup, then checks the saved theme on reinstall.
Only reports and screenshots are uploaded.

## Historical installation and update checks

The one-time update test used an isolated loopback feed and the packaged updater's
own verifier. To repeat this check manually, use a disposable Windows machine,
a legacy release and two reviewed signed packages with increasing versions.
Keep the original publisher settings, verify both automatic restarts and confirm
the signed client rejects an installer from a different publisher even when its
download hash matches. The [original test implementation](https://github.com/ValueCell-ai/ClawX/blob/f540d7ee04ad77dfd36025bcb13347a7a095a22d/scripts/windows-signing-acceptance.mjs)
documents the procedure. Windows Build Test no longer runs this test.

### Accepted results — 2026-12-10 (Asia/Hong_Kong)

Both acceptance jobs passed on disposable Windows Server 2025 Datacenter
10.0.26100 runners. The original signed candidates were reused without changing
their contents. No tag, Release, OSS upload or production feed change was made.

| Check | Result and evidence |
| --- | --- |
| A install, rendered UI, uninstall, retained-data reinstall and rendered UI | [Run 48380104667](https://github.com/ValueCell-ai/ClawX/actions/runs/48380104667), artifact `windows-lifecycle-acceptance-48380104667-1` |
| Official 0.6.2 → A 0.7.1 → B 0.7.2 | [Run 48379829509](https://github.com/ValueCell-ai/ClawX/actions/runs/48379829509), artifact `windows-two-hop-acceptance-48379829509-1` |
| B build and original signature gate | [Successful build job](https://github.com/ValueCell-ai/ClawX/actions/runs/48374549723/job/148555656120); the obsolete acceptance portion of that run was subsequently cancelled |

All installed application and uninstaller checks after install, reinstall and
both updates returned default Windows Authenticode `Valid`, the expected
VALUECELL LIMITED certificate fingerprint and a timestamp. Each update completed
the real NSIS Next/Finish wizard and produced a new application PID, visible
native window and matching executable version. The final client's own updater
IPC returned 0.7.2, and saved theme plus all three synthetic data markers survived.
The native restart screenshots were also inspected.

The 0.6.2 updater had no publisher configured and made zero verification callback
calls. Its missing old blockmap caused a successful full-download fallback. The
signed A client retained `publisherName: [VALUECELL LIMITED]`. It rejected an
unchanged, Authenticode-Valid OpenJS Foundation `node.exe`, served with matching
transport size/SHA-512, with `ERR_UPDATER_INVALID_SIGNATURE`. It then accepted
the real B installer through the default verifier (one call, result `null`).
That download used 18 successful HTTP 206 range requests and completed the
second installation and automatic restart.

Uninstall removed every installed file, its uninstall registration and CLI PATH
entry while preserving the synthetic roaming/local data and `.openclaw` markers.
It left an **empty installation directory**. An immediate reinstall attempt in
an earlier run reported a file-in-use error; the completed acceptance waited for
the temporary uninstaller and owned delayed cleanup processes to exit before
reinstalling. This residual directory and short-lived cleanup overlap remain
installer observations, separate from the successful signing and update checks.

| Artifact identity | SHA-256 |
| --- | --- |
| A installer, 0.7.1 | `0a50df370571803aeb9f127957f0c581ab7d5740e4293c757d1fc487c8a7a657` |
| B installer, 0.7.2 | `8922125a61c89a8d06ffafafc847d276c58bac64efb3cb5f415e305a3ce382ed` |
| Lifecycle evidence ZIP | `c1c88df6bc295b86aec0d14bb5e7448e74223f13256dac6258cfc6da33c8d8e4` |
| Two-hop evidence ZIP | `db948fa043ce3de389a9206c990b2664b2fca70c16b7ed925297d8bb6d4fdc77` |

The evidence ZIPs were downloaded and their GitHub artifact digests independently
matched locally. Hosted Windows Server acceptance does not replace Windows 11
SmartScreen/SAC, ordinary-user UAC or production feed/CDN acceptance.
