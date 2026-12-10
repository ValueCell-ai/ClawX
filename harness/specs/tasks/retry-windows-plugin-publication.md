---
id: retry-windows-plugin-publication
title: Retry Windows plugin directory moves under temporary file locks
scenario: plugin-lifecycle-management
taskType: plugin-lifecycle
intent: Allow a prepared WeCom mirror to finish installation after Windows temporarily denies the final directory rename.
touchedAreas:
  - .github/workflows/check.yml
  - electron/utils/plugin-install.ts
  - tests/unit/plugin-mirror-replace.test.ts
  - harness/specs/tasks/retry-windows-plugin-publication.md
  - harness/specs/rules/channel-plugin-migration-guards.md
expectedUserBehavior:
  - A channel save can finish after a brief Windows file lock clears.
  - A failed install remains retryable and preserves any previous working plugin.
requiredProfiles:
  - fast
  - comms
requiredRules:
  - channel-plugin-migration-guards
requiredTests:
  - tests/unit/plugin-mirror-replace.test.ts
  - tests/unit/plugin-install.test.ts
acceptance:
  - A transient Windows rename failure retries the same complete staged directory with bounded asynchronous backoff.
  - Concurrent requests for the same mirror cannot publish or undo each other's install while waiting for a lock or metadata commit.
  - An exhausted publication restores the previous mirror or retains it for recovery if restoration is blocked. Metadata is only written for a successful publication.
references:
  - harness/specs/scenarios/gateway-backend-communication.md
docs:
  required: false
---

The Windows WeCom save failed moving the prepared
mirror into the extensions directory. Each immediate whole-install retry
created a new staging directory. Cover that boundary using synthetic
credentials-free plugin fixtures.
