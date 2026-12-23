---
id: gpt-responses-routing
title: Route GPT chat models through the Responses API
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Use Responses for every GPT-prefixed chat model on OpenAI-compatible providers without changing the provider default or inferring reasoning capabilities.
touchedAreas:
  - harness/specs/tasks/gpt-responses-routing.md
  - harness/specs/scenarios/gateway-backend-communication.md
  - harness/specs/rules/provider-model-metadata-preservation.md
  - electron/shared/providers/model-compat.ts
  - electron/utils/openclaw-auth.ts
  - electron/services/providers-api.ts
  - electron/services/providers/provider-validation.ts
  - electron/services/providers/provider-runtime-sync.ts
  - tests/unit/gateway-config-delivery.test.ts
  - tests/unit/openclaw-auth.test.ts
  - tests/unit/session-model-selection.test.ts
  - tests/unit/provider-validation.test.ts
  - tests/unit/host-services.test.ts
  - tests/unit/provider-runtime-sync.test.ts
  - tests/unit/qwen-thinking-runtime.test.ts
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
expectedUserBehavior:
  - Existing and new OpenAI-compatible chat providers route model IDs starting with gpt through Responses regardless of case.
  - Other models on the same provider retain their configured protocol. Subscription and image generation routes continue to work.
requiredProfiles:
  - fast
  - comms
requiredRules:
  - backend-communication-boundary
  - openclaw-config-delivery
  - provider-model-metadata-preservation
  - provider-model-selection-authority
  - docs-sync
requiredTests:
  - tests/unit/gateway-config-delivery.test.ts
  - tests/unit/openclaw-auth.test.ts
  - tests/unit/session-model-selection.test.ts
  - tests/unit/provider-validation.test.ts
  - tests/unit/host-services.test.ts
  - tests/unit/provider-runtime-sync.test.ts
  - tests/unit/qwen-thinking-runtime.test.ts
acceptance:
  - Match the trimmed model ID by prefix, independent of display name, provider key and reasoning support.
  - Upgrade Chat Completions at model level on provider delivery, startup repair, agent sync and model-specific validation probes.
  - Strip only the current provider's runtime prefix from local model references. Drop stale GPT routing overrides when switching between API key and subscription transports.
  - Preserve non-OpenAI protocols, ChatGPT subscription transports, the dedicated image relay and unrelated model metadata.
  - Restrict Astra reasoning defaults to the known exact IDs. Remove obsolete generated Astra effort settings on migrated GPT aliases and retain non-GPT Astra Chat Completions defaults.
  - Verify actual Responses request payloads, idempotent repair and mixed provider catalogs.
docs:
  required: true
references:
  - harness/reference/openclaw-config-delivery.md
---
