---
id: supervise-scheduled-skill-workers
title: Supervise Windows workers started by a scheduled skill entry point
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Give a verified skill launcher time to finish its Windows worker when a saved isolated job invokes the script from the agent workspace.
touchedAreas:
  - .github/workflows/check.yml
  - patches/openclaw@2026.10.10.patch
  - pnpm-lock.yaml
  - tests/unit/openclaw-cron-run-context.test.ts
  - tests/fixtures/openclaw-windows-cron-descendants.mjs
  - scripts/test-windows-cron-worker-scheduler.mjs
  - harness/specs/tasks/supervise-scheduled-skill-workers.md
  - harness/specs/scenarios/gateway-backend-communication.md
  - harness/specs/rules/openclaw-upgrade-persistence.md
  - README*.md
expectedUserBehavior:
  - An isolated Windows job can invoke a single literal installed skill script with no arguments from the default workspace and wait for a worker it starts indirectly.
  - The launcher must exit successfully inside its deadline before a separate bounded worker wait can begin. A short command with no remaining worker finishes immediately.
requiredProfiles:
  - fast
  - comms
requiredRules:
  - backend-communication-boundary
  - openclaw-upgrade-persistence
  - comms-regression
  - docs-sync
requiredTests:
  - tests/unit/openclaw-cron-run-context.test.ts
  - tests/unit/openclaw-windows-cron-descendants.test.ts
  - node scripts/test-windows-cron-worker-scheduler.mjs (Windows)
acceptance:
  - Exercise a no-argument skill entry, a nested launcher, and a worker that writes a local receipt after the saved job deadline. Keep both the saved definition and working directory intact.
  - Verify command identity, bounded deadlines, foreground timeout, cancellation, and normal calls that produce no descendants.
docs:
  required: true
---
