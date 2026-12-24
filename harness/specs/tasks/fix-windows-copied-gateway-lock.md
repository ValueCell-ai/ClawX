---
id: fix-windows-copied-gateway-lock
title: Recover stale Windows Gateway records and verified v27 agent schema markers
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Correct the Windows Gateway ownership check and let Doctor repair verified v27 agent metadata during its existing maintenance step.
touchedAreas:
  - patches/openclaw@2026.10.10.patch
  - pnpm-lock.yaml
  - tests/unit/openclaw-windows-lock-startup-port.test.ts
  - tests/unit/openclaw-auth-readiness.test.ts
  - harness/specs/tasks/fix-windows-copied-gateway-lock.md
  - harness/specs/rules/gateway-readiness-policy.md
expectedUserBehavior:
  - Ordinary Gateway startup and Doctor can take ownership of a local Windows copy whose stale records predate the files on disk.
  - An agent registered at v27 with both markers overwritten to v1 can pass the existing Doctor repair and read-only startup recheck.
requiredProfiles:
  - fast
  - comms
requiredRules:
  - gateway-readiness-policy
  - openclaw-upgrade-persistence
  - backend-communication-boundary
  - docs-sync
requiredTests:
  - tests/unit/openclaw-windows-lock-startup-port.test.ts
  - tests/unit/openclaw-auth-readiness.test.ts
acceptance:
  - Check the historical lock files and the expired gateway-owner lease with the original native admission and replacement logic.
  - Preserve live or unverifiable owners, conflicting hosts, the physical owner lock, and unrelated leases. Heartbeat age alone is insufficient.
  - Preserve local PID and boot checks, including records without a process start time.
  - Under native maintenance ownership, verify the registration, producer, complete v27 structure, outbox sequence and integrity before restoring the two version markers transactionally with a recoverable backup.
  - Leave genuine old databases, ambiguous ownership, incomplete or future schemas, auth data and secondary metadata untouched by the marker repair.
docs:
  required: false
---
