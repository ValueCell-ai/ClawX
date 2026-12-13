---
id: windows-signing-lifecycle-acceptance
title: Validate a signed Windows installer without publishing
scenario: windows-code-signing
taskType: release-tooling
intent: Keep Windows Build Test limited to building one package under the channel policy or validating an existing signed installer on a disposable Windows runner.
touchedAreas:
  - .github/workflows/win-build-test.yml
  - scripts/windows-signing-acceptance.mjs
  - tests/unit/windows-signing-acceptance.test.ts
  - tests/unit/windows-signing-workflows.test.ts
  - harness/specs/tasks/windows-signing-lifecycle-acceptance.md
  - harness/specs/scenarios/windows-code-signing.md
  - harness/specs/rules/windows-signing-release-policy.md
  - harness/reference/windows-production-signing.md
  - harness/reference/windows-signing-lifecycle-acceptance.md
expectedUserBehavior:
  - The signed application installs, starts, uninstalls and retains user data when deletion is declined.
  - Lifecycle acceptance consumes an existing artifact without creating or signing another package.
requiredProfiles:
  - fast
requiredTests:
  - tests/unit/windows-signing-acceptance.test.ts
  - tests/unit/windows-signing-workflows.test.ts
acceptance:
  - Run installers only on disposable GitHub-hosted Windows runners and validate all owned installation paths.
  - Verify the selected installer's reviewed SHA-256 and company signature before installation.
  - Check installed application and uninstaller signatures, version, rendered UI, uninstall cleanup and retained settings after reinstall.
  - Keep the historical two-hop results in the reference. Do not build another version or run update acceptance in the workflow.
  - Do not create tags, publish a Release, update OSS or alter the user's installed application or profile.
docs:
  required: true
---

This release-tooling task uses existing gateway-backend-communication interfaces
to inspect the packaged version and saved theme. The README translations link
to the signing guide and require no changes to describe the workflow inputs.
