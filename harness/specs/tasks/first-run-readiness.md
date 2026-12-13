---
id: first-run-readiness
title: Show real runtime and provider state on first launch
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Replace simulated skill installation with one nonblocking welcome screen and a single Main-owned Python preparation path.
touchedAreas:
  - DESIGN.md
  - README*.md
  - harness/specs/**
  - src/App.tsx
  - src/pages/Setup/**
  - src/pages/Models/index.tsx
  - src/components/layout/BrandWordmark.tsx
  - src/components/layout/Sidebar.tsx
  - src/components/settings/ProvidersSettings.tsx
  - src/stores/settings.ts
  - src/lib/host-api.ts
  - shared/host-api/contract.ts
  - shared/i18n/locales/**
  - electron/utils/uv-setup.ts
  - electron/gateway/supervisor.ts
  - electron/services/uv-api.ts
  - tests/e2e/**
  - tests/unit/**
expectedUserBehavior:
  - Choose the interface language and enter ClawX or open existing model configuration from one screen.
  - See actual local service readiness and optional Python preparation without waiting for downloads.
  - Recover stopped or failed checks and inspect logs without losing the option to continue.
requiredProfiles:
  - fast
  - comms
  - e2e
requiredRules:
  - renderer-main-boundary
  - backend-communication-boundary
  - api-client-transport-policy
  - ui-i18n-design-tokens
  - comms-regression
  - docs-sync
requiredTests:
  - tests/unit/uv-setup.test.ts
  - tests/unit/gateway-supervisor.test.ts
  - tests/unit/settings-store.test.ts
  - tests/unit/i18n-locale-parity.test.ts
  - tests/unit/host-api-facade.test.ts
  - tests/e2e/app-smoke.spec.ts
  - tests/e2e/language-russian.spec.ts
  - tests/e2e/models-layout.spec.ts
  - tests/e2e/provider-lifecycle.spec.ts
acceptance:
  - Opening the page never starts an extra install. Concurrent requests share the active preparation and a failed attempt can be retried.
  - No synthetic installation list, artificial progress, or claim that a provider or pending gateway is ready.
  - Language choice and first-run completion survive relaunch. Skipping does not change automatic service startup.
  - The renderer only consumes the typed host API and existing stores.
docs:
  required: true
---
