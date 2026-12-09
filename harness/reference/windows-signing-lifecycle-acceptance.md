# Signed Windows lifecycle acceptance

The Windows Build Test workflow has non-publishing acceptance modes:

| Mode | Operations |
| --- | --- |
| `build` | Existing signed package build |
| `lifecycle` | Download reviewed A, install it, verify installed signatures, start it, uninstall with data retained, then reinstall and start again |
| `two-hop` | Build or reuse higher-version B, then run official 0.6.2 → A → B and the wrong-publisher negative case |
| `all` | Run lifecycle and two-hop acceptance |

Candidate A is the reviewed 0.7.1 artifact from run 48363445314. Its installer
SHA-256 is pinned by the harness. A new B uses `candidate_b_version`, default
0.7.2, only on the disposable runner. No package-version edit is committed and
no tag, Release or OSS update is created. Creating B uses the configured eSigner
credential and quota. If only the acceptance harness needs correction, provide
`candidate_b_run` to reuse its existing first-attempt signed artifact instead of
repeating a paid signing job.

The installer controller refuses to run outside disposable GitHub-hosted Windows
runners. Targets are owned directories under RUNNER_TEMP, and an existing ClawX
installation/process causes refusal. The lifecycle and update jobs use separate
VMs, receive no eSigner Secrets, and upload only reports, screenshots and wizard
events, excluding installation trees and user profiles.

The update harness launches actual packaged clients with Playwright's Electron
Main inspector. It points the original updater singleton at a server bound only
to 127.0.0.1 and invokes the existing `update:*` IPC handlers. It passively wraps
the default signature callback to record its real result. It never replaces
publisher configuration, forces a development updater, fabricates updater events
or overrides signature decisions. The existing gateway-backend-communication
implementation is invoked without changes.

The real NSIS update wizard is driven by a runner-local Win32 controller. It only
clicks approved navigation/install/finish buttons on a process whose executable
matches the expected signed installer SHA-256. The harness observes the newly
restarted client through its real native Windows window and process, records its
executable version, command line and screenshot, and checks its saved theme and
installed signatures. Explorer-mediated restart need not inherit inspector
environment variables. The subsequent Main-inspector connection confirms the
client's own updater version and saved theme through its real IPC handlers and
waits for rendered application text before taking its screenshot. Only after
observing automatic restart does it stop that owned process tree to reconnect
Main instrumentation for the following hop.

The negative case serves an unchanged, validly signed vendor `node.exe` under the
candidate installer URL with correct size/SHA-512. The signed A client must reject
it with ERR_UPDATER_INVALID_SIGNATURE, without installation. This distinguishes
publisher verification from transport hash verification.

Installed markers cover roaming/local application data and `.openclaw`. Silent
uninstallation takes the product's default No choice for deleting user data.
Reports record actual registry/PATH outcomes and retained files. This acceptance
also records whether an empty installation directory remains after all installed
files and owned NSIS cleanup processes have gone; that residue is not hidden or
deleted by the harness before the reinstall check. Reinstall waits for the real
temporary uninstaller and delayed installer cleanup rather than only watching
the two executable paths disappear. This acceptance does not establish
SmartScreen reputation, Windows 11 SAC enforcement, manual UAC
interaction, or AI-provider functionality; the recorded hosted Windows edition
and the actual report outcomes determine coverage.

## Accepted results — 2026-12-10 (Asia/Hong_Kong)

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
an earlier run reported a file-in-use error; the completed acceptance waits for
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
