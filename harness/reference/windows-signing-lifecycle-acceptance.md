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

Execution results will be recorded here after the corresponding runs complete.
