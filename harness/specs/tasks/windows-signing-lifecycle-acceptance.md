---
id: windows-signing-lifecycle-acceptance
title: Validate signed Windows installation and two-hop updates without publishing
scenario: windows-code-signing
taskType: release-tooling
intent: Exercise the real signed NSIS installers and packaged updater in disposable Windows runners using a loopback-only feed.
touchedAreas:
  - .github/workflows/win-build-test.yml
  - scripts/windows-signing-acceptance.mjs
  - scripts/windows-signing-wizard.ps1
  - tests/unit/windows-signing-acceptance.test.ts
  - tests/unit/windows-signing-workflows.test.ts
  - harness/specs/tasks/windows-signing-lifecycle-acceptance.md
  - harness/specs/scenarios/windows-code-signing.md
  - harness/specs/rules/windows-signing-release-policy.md
  - harness/reference/windows-production-signing.md
  - harness/reference/windows-signing-lifecycle-acceptance.md
expectedUserBehavior:
  - The signed application installs, starts, uninstalls and retains user data when deletion is declined.
  - Official 0.6.2 updates to signed A, and A accepts signed B through its enabled publisher verification.
  - A rejects an installer with a valid signature from another publisher.
requiredProfiles:
  - fast
requiredTests:
  - tests/unit/windows-signing-acceptance.test.ts
  - tests/unit/windows-signing-workflows.test.ts
acceptance:
  - Run installers only on disposable GitHub-hosted Windows runners and validate all owned installation paths.
  - Use unmodified packaged applications and the existing updater IPC entry points; only redirect the test feed to loopback and passively observe the original verifier.
  - Complete the real NSIS update wizard and observe the automatically restarted application, its version, signatures and retained settings.
  - Preserve default publisher verification and independently inspect installed application and uninstaller signatures.
  - Use a separately signed higher-version candidate B and permit reusing its artifact when only the acceptance harness changes.
  - Record official baseline identity, source run IDs, hashes, process transitions, HTTP requests, verification calls, installer outcomes and uninstallation state.
  - Do not create tags, publish a Release, update OSS or alter the user's installed application or profile.
docs:
  required: true
---

This release-tooling task invokes existing gateway-backend-communication host
boundaries only as an acceptance client. It does not change renderer/Main/Gateway
communication implementations. Application update checks, downloads and install
requests use the actual packaged IPC handlers, without mocked updater events or
overridden signature results. Review all three README links to the signing guide.
