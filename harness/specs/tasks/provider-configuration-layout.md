---
id: provider-configuration-layout
title: Refine provider list and configuration dialogs
scenario: chat-workspace-and-navigation
taskType: ui
intent: Make provider configuration easier to discover and complete without changing model IDs, validation or storage.
touchedAreas:
  - src/components/settings/ProvidersSettings.tsx
  - src/components/settings/ProviderConnectionFields.tsx
  - src/components/settings/ModelConfigurationSummary.tsx
  - src/components/common/ModelChip.tsx
  - src/assets/providers/custom.svg
  - DESIGN.md
  - harness/**
  - tests/unit/asr-settings.test.tsx
  - src/components/settings/AsrSettings.tsx
  - src/components/settings/ImageGenerationSettings.tsx
  - src/pages/Models/index.tsx
  - src/pages/Models/**
  - tests/unit/models-page.test.tsx
  - tests/unit/models-usage-identities.test.ts
  - shared/i18n/locales/*/dashboard.json
  - tests/e2e/models-layout.spec.ts
  - tests/e2e/image-generation-settings.spec.ts
  - shared/i18n/locales/*/settings.json
  - tests/e2e/provider-lifecycle.spec.ts
expectedUserBehavior:
  - Provider rows separate service names, neutral model chips and credential warnings without repeating endpoint URLs.
  - Editing and deletion use directly visible, labeled icon buttons; the service catalog does not expose global-default controls.
  - Provider selection lists regional options adjacently and keeps Custom last.
  - Provider summaries and the complete read-only model inventory share ModelChip and ModelIcon.
  - Voice and image configuration expose a primary Edit action beside their descriptions, matching the text-model toolbar.
  - Voice and image summaries show the service name and icon above a shared ModelChip, with URLs reserved for the editor.
  - Usage chart labels, filter groups and detail rows resolve service IDs to readable names without changing raw grouping or filter keys; assistant names appear in a separate icon badge.
  - Compact forms retain a visible submit action outside the scrolling content.
requiredProfiles:
  - fast
  - e2e
requiredRules:
  - ui-i18n-design-tokens
requiredTests:
  - tests/e2e/models-layout.spec.ts
  - tests/e2e/image-generation-settings.spec.ts
  - tests/e2e/provider-lifecycle.spec.ts
acceptance:
  - All model configuration tabs use consistent icons, controls and card surfaces.
  - Token usage uses a compact accessible table preserving status, pagination and individual cache metrics.
  - Background refresh retains records without displaying the initial loading message.
  - Existing provider availability, credential validation, OAuth and default selection behavior is preserved.
  - English, Chinese, Japanese and Russian labels cover new controls.
  - Narrow-window form submission remains visible without scrolling the footer.
docs:
  required: true
---

Presentation and local filtering only. Existing Host API operations remain unchanged; no backend communication paths are introduced or modified.
