---
id: windows-signing-release-policy
title: Shared Windows signing release policy
type: ai-coding-rule
appliesTo:
  - windows-code-signing
requiredProfiles:
  - fast
---

- Sign the application, NSIS uninstaller and installer inside electron-builder,
  before blockmaps and update manifests are generated. Do not patch release
  hashes after replacing executables.
- Require SSL.com eSigner credentials, an exact publisher CN and a validated
  tool installation for signed releases. Missing settings or invalid signatures
  stop the build; never silently publish unsigned artifacts.
- Use SHA256 and timestamps. Check the final signed file's trust status,
  exact publisher identity, certificate fingerprint and timestamp before accepting it.
- Prepare dependencies without eSigner credentials. Release and arbitrary-ref
  manual packages require default-branch source. A non-publishing signing trial
  may use the explicitly selected workflow commit before merging.
- Verify final update SHA-512, sizes and signing receipts before artifact upload.
  Keep staged app/uninstaller reference checks distinct from installed-file checks.
- Cap each builder process at seven eSigner requests, retain completed receipts
  and avoid automatic retries after a signing failure. Shared credentials also
  share quota with other products.
- Preserve existing valid upstream signatures only for explicitly allowed
  bundled helper paths. For the five OpenClaw security helper paths, require a
  valid timestamped OpenClaw Foundation signature in the hook and recheck
  staged copies after packaging. Never sign over a failed check. Do not treat
  an unrelated publisher on the application or installer as successful signing.
- Do not log credentials, OTP material, signing command lines or raw tool error
  output. Pin and verify the signing tool download.
- Keep publication channels signed, including alpha/beta and manual build
  artifacts. Enable updater publisher checks for signed builds.
- Share implementation between community and enterprise releases, but configure
  credentials independently in their GitHub repositories. Never introduce
  enterprise credentials or private issuer documents into source control.
- Separate offline validation from paid signing and installation acceptance.
  Do not promise that an OV, EV or cloud signature suppresses all SmartScreen
  warnings.
- Keep public PR descriptions, commit messages, comments, specs, test names and
  documentation free of references to unrelated private projects, private
  repositories, internal chats and their workspace paths. Describe ClawX and
  public vendor interfaces directly when adapting an internal reference.
- Run installer/update acceptance in disposable Windows runners, with loopback
  feeds and original signature decisions. Retain installed-file and restart
  evidence separately from build-time checks, and reuse signed candidates when
  iterating on the harness. Acceptance must not publish artifacts to release feeds.
