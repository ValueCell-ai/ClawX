---
id: astra63-prompt-cache
title: Preserve enterprise Astra cache settings and report missing cache usage
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Apply stable prompt cache defaults to enterprise GPT-6.3 Astra on the pinned Responses runtime and keep existing accounts and history compatible.
touchedAreas:
  - electron/shared/providers/model-compat.ts
  - electron/gateway/config-delivery.ts
  - electron/utils/openclaw-auth.ts
  - electron/utils/token-usage-core.ts
  - patches/@openclaw__ai@2026.10.10.patch
  - pnpm-workspace.yaml
  - pnpm-lock.yaml
  - src/pages/Models/**
  - shared/host-api/contract.ts
  - shared/i18n/locales/**
  - tests/unit/astra63-prompt-cache.test.ts
  - tests/unit/gateway-config-delivery.test.ts
  - tests/unit/openclaw-auth.test.ts
  - tests/unit/token-usage.test.ts
  - tests/e2e/token-usage.spec.ts
  - harness/specs/tasks/astra63-prompt-cache.md
  - harness/specs/rules/provider-model-metadata-preservation.md
  - harness/specs/scenarios/gateway-backend-communication.md
  - README*.md
expectedUserBehavior:
  - A new or upgraded enterprise Astra 6.3 account can reuse a session cache key on Responses without re-login or a reset.
  - An explicit opt-out or custom retention stays effective. Other providers and models retain their previous behavior.
  - A missing cache count is distinguishable from a measured zero. Existing transcript totals do not change.
requiredProfiles:
  - fast
  - comms
  - e2e
requiredRules:
  - backend-communication-boundary
  - renderer-main-boundary
  - provider-model-metadata-preservation
  - openclaw-config-delivery
  - ui-i18n-design-tokens
  - docs-sync
requiredTests:
  - tests/unit/astra63-prompt-cache.test.ts
  - tests/unit/gateway-config-delivery.test.ts
  - tests/unit/openclaw-auth.test.ts
  - tests/unit/token-usage.test.ts
  - tests/e2e/token-usage.spec.ts
acceptance:
  - Use the pinned OpenClaw transport offline to inspect key stability, session isolation, 30 minute lifetime, developer input and opt-outs.
  - Cover startup repair, repeated catalog replacement and stale per-agent models.json updates. Never widen model access or change existing selections.
  - Check missing, zero and positive cache counters without reclassifying legacy normalized records or altering token totals.
docs:
  required: true
---
