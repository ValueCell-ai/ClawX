---
id: localize-tray-menu
title: Keep the system tray in the application language
scenario: chat-workspace-and-navigation
taskType: ui-presentation
intent: Use the native application menu's resolved locale for the tray on startup and language changes.
touchedAreas:
  - electron/main/menu.ts
  - electron/main/tray.ts
  - shared/i18n/locales/*/menu.json
  - tests/unit/menu.test.ts
  - tests/e2e/main-navigation.spec.ts
  - harness/specs/tasks/localize-tray-menu.md
  - harness/specs/scenarios/chat-workspace-and-navigation.md
  - harness/specs/rules/ui-i18n-design-tokens.md
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
expectedUserBehavior:
  - A new profile on a Chinese system shows Chinese tray labels and a Chinese tooltip.
  - Selecting a language updates the tray and its quick actions immediately.
requiredProfiles:
  - fast
  - e2e
requiredRules:
  - ui-i18n-design-tokens
  - docs-sync
requiredTests:
  - tests/unit/menu.test.ts
  - tests/unit/i18n-locale-parity.test.ts
  - tests/e2e/main-navigation.spec.ts
acceptance:
  - All four supported languages use the existing settings preference and fallback.
  - Rebuilding the menus preserves tray actions without creating another icon or adding listeners.
docs:
  required: true
---

The existing settings delivery and Gateway behavior covered by
`gateway-backend-communication` stay unchanged.
