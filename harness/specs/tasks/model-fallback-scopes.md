---
id: model-fallback-scopes
title: Restore provider fallback controls and remove assistant fallback editors
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Restore the main-branch provider fallback configuration flow while preserving existing provider and native OpenClaw fallback data.
touchedAreas:
  - electron/**
  - shared/**
  - src/**
  - tests/**
  - harness/specs/tasks/model-fallback-scopes.md
  - harness/specs/rules/models-configuration-experience.md
  - README*.md
expectedUserBehavior:
  - Edit same-provider fallback model IDs and cross-provider fallback choices in the service advanced configuration.
  - Assistants expose their default model without global or individual fallback editors.
  - Preserve existing global chains, explicit assistant chains, empty chains and unknown references until explicitly edited.
  - Explicit task model selections remain strict under OpenClaw rules.
  - Existing saved configurations remain unchanged until explicitly edited.
requiredProfiles:
  - fast
  - comms
  - e2e
requiredRules:
  - models-configuration-experience
  - renderer-main-boundary
  - backend-communication-boundary
  - ui-i18n-design-tokens
  - docs-sync
requiredTests:
  - tests/unit/agent-config.test.ts
  - tests/unit/provider-runtime-sync.test.ts
  - tests/unit/host-services.test.ts
  - tests/unit/openclaw-auth.test.ts
  - tests/e2e/model-fallbacks.spec.ts
acceptance:
  - Provider fallback settings use the existing account fields and runtime synchronization path.
  - Browsing or cancelling configuration does not write model or fallback settings.
  - Saving unrelated provider fields preserves the existing native fallback chain.
  - Existing model overrides and explicit empty chains remain intact.
docs:
  required: true
---
