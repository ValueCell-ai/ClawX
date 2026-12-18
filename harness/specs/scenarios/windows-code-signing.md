---
id: windows-code-signing
title: Windows release code signing
type: release-tooling
ownedPaths:
  - scripts/windows-signing.cjs
  - scripts/windows-signing-policy.cjs
  - scripts/assert-tag-matches-package.mjs
  - scripts/verify-windows-signing.cjs
  - scripts/windows-signing-acceptance.mjs
  - scripts/windows-builder-config.cjs
  - scripts/setup-windows-signing.ps1
  - scripts/run-electron-builder.mjs
  - .github/workflows/release.yml
  - .github/workflows/win-build-test.yml
  - .github/workflows/package-win-manual.yml
  - tests/unit/windows-signing.test.ts
  - tests/unit/windows-signing-artifacts.test.ts
  - tests/unit/windows-signing-acceptance.test.ts
  - tests/unit/windows-signing-workflows.test.ts
  - harness/reference/windows-production-signing.md
  - harness/reference/windows-signing-lifecycle-acceptance.md
  - electron-builder.yml
  - package.json
requiredProfiles:
  - fast
requiredRules:
  - windows-signing-release-policy
  - docs-sync
---

ClawX and ClawX Biz share the community edition's build-time Windows signing
implementation. Release, Windows Build Test and Package Windows (Manual)
use SSL.com OV and eSigner except for unsigned alpha and beta packages.
Check final update metadata for both signed and unsigned packages.
Local development builds can run without signing credentials.
The enterprise release must select an upstream ref that
contains the shared signing implementation.

Validate configuration selection, signing failures, credential secrecy,
publisher identity, timestamp verification and upstream helper preservation.
Exercise the seven-request x64 layout, reject an eighth request and verify
the staged OpenClaw helpers after extension dependencies are copied again.
Offline checks do not establish CA issuance, paid cloud signing, SmartScreen
reputation or successful installation and update on a clean Windows machine.
Test signed Windows Build Test dispatches on the default branch and reject
other refs, including lookalike tags. Cover unsigned previews on development
branches and keep the separate Release tag path working.
Windows Build Test either builds one package or verifies an existing signed
installer through install, uninstall and reinstall. Keep two-hop updates outside
the workflow. See `harness/reference/windows-production-signing.md` for the signing
policy and `harness/reference/windows-signing-lifecycle-acceptance.md` for the
lifecycle inputs and historical update results.
