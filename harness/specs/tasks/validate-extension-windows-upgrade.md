---
id: validate-extension-windows-upgrade
title: Validate Windows upgrades with extensions from 0.6.1 and main
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Exercise packaged Main and Gateway with extensions on two isolated profiles seeded from 0.6.1 and main, then upgrade both to the repaired host.
touchedAreas:
  - harness/specs/tasks/validate-extension-windows-upgrade.md
  - harness/reference/extension-windows-upgrade-validation-20261109.md
  - harness/specs/tasks/optimize-windows-doctor-upgrade.md
  - harness/reference/windows-doctor-performance-20261109.md
expectedUserBehavior:
  - Startup completes migration without disabling authentication extensions, policies or host API contributions.
  - Extension session artifacts, model choices, old histories, new local-model replies, workspaces and configured supported channels survive upgrade and restart.
requiredProfiles:
  - fast
  - comms
requiredRules:
  - openclaw-upgrade-persistence
  - docs-sync
requiredTests:
  - tests/unit/openclaw-auth-sqlite.test.ts
  - tests/unit/gateway-startup-recovery.test.ts
  - tests/unit/gateway-startup-orchestrator.test.ts
acceptance:
  - Record the host revision, package and runtime versions, extension versions and artifact hashes for each test.
  - Seed separate retained profiles from the 0.6.1 package and a build of main with the same extensions.
  - Use only validated isolated launchers, profiles and ports. Never operate the installed ClawX, its configuration or its Gateway. Keep source assembly in exported copies.
  - Exclude live sign-in. Use explicitly labeled local test endpoints where necessary to test encrypted-session retention and startup projection, without E2E runtime stubs.
  - Assert extension setup and host contribution registration on first upgraded launch, including old-schema migration ordering. A successful Gateway alone is insufficient.
  - Check model router projection and policy while running, encrypted session preservation after shutdown, plugin configuration, supported channel settings, old/new histories, workspace markers and offline database integrity.
  - Repeat startup and report unsupported channels, real authentication, remote plugin services, email delivery and installer overwrite according to actual coverage.
docs:
  required: true
references:
  - harness/reference/extension-windows-upgrade-validation-20261109.md
  - harness/reference/windows-sqlite-upgrade-validation-20261109.md
---

Use the SQLite migration repairs in `23778449` as the initial target.
Keep application copies and isolated profiles under ignored test directories.
Measure Doctor performance separately.
