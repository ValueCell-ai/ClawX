---
id: wait-for-upgrade-cron-agent-preparation
title: Restore legacy scheduled tasks after their agent databases become ready
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Preserve the original account of a scheduled task owned by a secondary agent while OpenClaw prepares its native database on first launch after upgrade.
touchedAreas:
  - patches/openclaw@2026.10.10.patch
  - pnpm-lock.yaml
  - tests/unit/openclaw-cron-migration.test.ts
  - harness/reference/cron-inference-upgrade.md
  - harness/specs/tasks/wait-for-upgrade-cron-agent-preparation.md
expectedUserBehavior:
  - Previously saved tasks belonging to healthy secondary agents can run on the first upgraded launch.
  - Ready agents can recover their eligible tasks while another agent is still starting.
  - Account changes and task edits made during startup are respected.
requiredProfiles:
  - fast
  - comms
requiredRules:
  - openclaw-upgrade-persistence
  - backend-communication-boundary
  - comms-regression
  - docs-sync
requiredTests:
  - tests/unit/openclaw-cron-migration.test.ts
  - tests/unit/openclaw-cron-migration-manifest.test.ts
  - node scripts/test-cron-upgrade.mjs
  - pnpm run comms:replay
  - pnpm run comms:compare
acceptance:
  - Consult the current Gateway agent preparation owner from the detached cron startup callback.
  - Resume migration with fresh task and account evidence after the owning agent becomes ready.
  - Retain native authorization and compare-and-swap checks. A terminated or failed preparation affects only that agent's tasks.
  - Verify tasks on both the primary and secondary agents using the synthetic native upgrade and loopback inference probe.
docs:
  required: true
  paths:
    - harness/reference/cron-inference-upgrade.md
---
