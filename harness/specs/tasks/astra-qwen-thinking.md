---
id: astra-qwen-thinking
title: Enable GPT-6.3 Astra and enterprise Qwen4-Max thinking levels
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Deliver native thinking levels for GPT-6.3 Astra and enterprise Qwen4-Max on new and upgraded accounts.
touchedAreas:
  - tests/unit/gateway-config-delivery.test.ts
  - harness/specs/tasks/astra-qwen-thinking.md
  - tests/unit/enterprise-thinking-runtime.test.ts
  - harness/specs/rules/provider-model-metadata-preservation.md
  - harness/specs/scenarios/gateway-backend-communication.md
  - electron/shared/providers/model-compat.ts
  - electron/utils/openclaw-auth.ts
  - tests/unit/openclaw-auth.test.ts
  - tests/unit/session-model-selection.test.ts
  - tests/e2e/chat-model-picker.spec.ts
  - docs/en-US/architecture.md
  - docs/ja-JP/architecture.md
  - docs/ru-RU/architecture.md
  - docs/zh-CN/architecture.md
expectedUserBehavior:
  - Selecting GPT-6.3 Astra offers the Gateway's Responses thinking levels, including on existing enterprise accounts.
  - Enterprise Qwen4-Max offers off, low, high and xhigh with high as the default.
  - The first message uses the selected thinking level without a legacy Chat Completions default.
requiredProfiles:
  - fast
  - comms
  - e2e
requiredRules:
  - backend-communication-boundary
  - renderer-main-boundary
  - provider-model-metadata-preservation
  - provider-model-selection-authority
  - docs-sync
requiredTests:
  - tests/unit/gateway-config-delivery.test.ts
  - tests/unit/enterprise-thinking-runtime.test.ts
  - tests/unit/openclaw-auth.test.ts
  - tests/unit/session-model-selection.test.ts
  - tests/e2e/chat-model-picker.spec.ts
acceptance:
  - Check actual request payloads on Chat Completions and Responses. Qwen4-Max sends none for off and xhigh for Ultra. Preserve explicit settings and unrelated providers.
  - Only the exact GPT-6.2 and GPT-6.3 Astra IDs receive the Astra Responses profile on compatible transports.
  - Repair removes legacy none and low effort defaults without overwriting explicit effort lists or unrelated settings.
  - The bundled Gateway projects low through max for both models, and the composer persists the selected level on first send.
docs:
  required: true
---
