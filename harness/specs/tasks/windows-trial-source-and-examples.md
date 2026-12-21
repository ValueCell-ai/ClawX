---
id: windows-trial-source-and-examples
title: Restrict Windows signing trials and keep extension examples portable
scenario: gateway-backend-communication
scenarios:
  - windows-code-signing
taskType: runtime-bridge
intent: Require a reviewed ref for signed Windows trials and document optional extension probes without assuming a particular checkout layout.
touchedAreas:
  - .github/workflows/win-build-test.yml
  - .gitignore
  - AGENTS.md
  - README*.md
  - docs/*/features.md
  - docs/*/architecture.md
  - docs/*/development.md
  - electron/main/index.ts
  - electron/shared/providers/model-compat.ts
  - harness/reference/*.md
  - harness/specs/**/*.md
  - scripts/generate-ext-bridge.mjs
  - scripts/test-cron-upgrade.mjs
  - scripts/windows-signing-policy.cjs
  - tests/e2e/fixtures/renderer-extension.tsx
  - tests/unit/*.test.ts
expectedUserBehavior:
  - A signed trial requires the default branch. Development branches can still build unsigned alpha and beta packages.
  - The scheduled-task probe runs without an extension checkout. An optional local module can supply continuity evidence.
requiredProfiles:
  - fast
  - comms
requiredRules:
  - windows-signing-release-policy
  - docs-sync
  - backend-communication-boundary
requiredTests:
  - tests/unit/windows-signing-workflows.test.ts
  - tests/unit/cron-inference-continuity.test.ts
  - tests/unit/openclaw-cron-migration.test.ts
  - tests/unit/gateway-process-diagnostics.test.ts
  - tests/unit/json-bom-recovery.test.ts
  - tests/unit/qwen-thinking-runtime.test.ts
acceptance:
  - Verify the full ref and checkout SHA before signing. Keep release tags and lifecycle acceptance separate.
  - Keep upgrade results and validation limits clear. Check renamed document links, task IDs and test references.
  - Reject missing module paths and incomplete continuity arguments before fixture creation. Exercise default and explicit capture names with synthetic data.
  - Preserve provider compatibility, persisted identifiers and runtime behavior.
docs:
  required: true
---
