---
id: unify-windows-esigner
title: Connect production SSL.com eSigner signing to ClawX Windows builds
scenario: windows-code-signing
taskType: release-tooling
intent: Integrate the reviewed PR 1334 signing hooks into current ClawX builds using the validated production certificate, with offline artifact checks and non-publishing candidate workflows.
touchedAreas:
  - scripts/windows-signing.cjs
  - scripts/windows-signing-policy.cjs
  - scripts/assert-tag-matches-package.mjs
  - scripts/verify-windows-signing.cjs
  - scripts/windows-builder-config.cjs
  - scripts/setup-windows-signing.ps1
  - scripts/run-electron-builder.mjs
  - electron-builder.yml
  - package.json
  - .github/workflows/release.yml
  - .github/workflows/win-build-test.yml
  - .github/workflows/package-win-manual.yml
  - tests/unit/windows-signing.test.ts
  - tests/unit/windows-signing-artifacts.test.ts
  - tests/unit/windows-signing-workflows.test.ts
  - harness/specs/scenarios/windows-code-signing.md
  - harness/specs/rules/windows-signing-release-policy.md
  - harness/specs/tasks/unify-windows-esigner.md
  - harness/reference/windows-production-signing.md
  - harness/reference/windows-signing-lifecycle-acceptance.md
  - harness/specs/tasks/windows-signing-lifecycle-acceptance.md
  - AGENTS.md
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - README.ru-RU.md
expectedUserBehavior:
  - Stable Windows releases carry the verified company publisher signature.
  - Alpha and beta packages skip eSigner and still have verified update metadata.
  - Community and enterprise editions use the same signing implementation.
  - Local unsigned development builds do not require cloud credentials.
requiredProfiles:
  - fast
requiredRules:
  - windows-signing-release-policy
  - docs-sync
requiredTests:
  - tests/unit/windows-signing.test.ts
  - tests/unit/windows-signing-artifacts.test.ts
  - tests/unit/windows-signing-workflows.test.ts
acceptance:
  - All Windows distribution workflows select the same build-time signing policy, with no SignPath calls or post-sign manifest repair.
  - Check the tag or manual release version against package.json before building. Only alpha and beta versions may skip signing in CI.
  - Missing credentials, a failed signer, a wrong publisher or fingerprint, an invalid signature or missing timestamp stops signing.
  - Preparation has no signing credentials; releases check default-branch ancestry and non-publishing trials pin the selected workflow commit before installing dependencies.
  - Verify final installer hashes, sizes and blockmaps before upload. Signed builds also require matching signing receipts.
  - PowerShell 7 module paths do not break Windows PowerShell Authenticode inspection.
  - Signed builds enable updater signature verification and publish metadata produced after signing.
  - Existing valid signatures on explicitly allowed helper executables are preserved, while application and installer publishers are verified.
  - The current x64 layout requires seven eSigner requests. Only the five expected security helper paths retain a valid timestamped OpenClaw Foundation signature. Recheck staged copies and block an eighth request.
  - Document the version PR and tag procedure, preview policy, signing quota, retries and validation limits without exposing credentials.
  - Offline tests and schema checks report their limits; production issuance and paid signing require the user's service account.
docs:
  required: true
---

This task changes the community workspace. Enterprise consumers select a ref
containing this integration and configure credentials in their own repository.
No runtime communication path changes. Installation, uninstallation and two-hop
auto-update remain explicit production acceptance checks.
