---
id: minimax-m4-regional-catalog
title: Expose MiniMax M4 through both regional gateway catalogs
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Let users select MiniMax-M4 on either built-in MiniMax provider with the correct input and token limits.
touchedAreas:
  - electron/shared/providers/registry.ts
  - tests/unit/providers.test.ts
  - harness/specs/tasks/minimax-m4-regional-catalog.md
  - harness/specs/scenarios/gateway-backend-communication.md
  - harness/specs/rules/provider-model-metadata-preservation.md
expectedUserBehavior:
  - Both MiniMax providers offer M4 as a reasoning model with text and image input.
  - Each provider retains MiniMax-M3 when the account has no model override.
requiredProfiles:
  - fast
  - comms
requiredRules:
  - provider-model-metadata-preservation
requiredTests:
  - tests/unit/providers.test.ts
acceptance:
  - Both catalogs expose MiniMax-M4 over Anthropic Messages with a 1000000-token context and 262144 maximum output tokens.
  - The regional catalog tests pass.
docs:
  required: false
---

The provider registry supplies the metadata that OpenClaw uses for a selected
model. The provider tests check the exact M4 row and the default for each region.
