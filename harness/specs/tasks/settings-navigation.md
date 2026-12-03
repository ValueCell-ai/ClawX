---
id: settings-navigation
title: Task-oriented navigation and categorized settings
scenario: chat-workspace-and-navigation
taskType: ui-refactor
intent: Keep categorized settings and separate assistant and skill pages consistent with management navigation while preserving existing capabilities and deep links.
touchedAreas:
  - src/App.tsx
  - src/pages/Settings/**
  - DESIGN.md
  - src/components/ui/tabs.tsx
  - src/components/settings/UpdateSettings.tsx
  - src/pages/Models/index.tsx
  - src/pages/Channels/index.tsx
  - src/pages/ComputerUse/index.tsx
  - src/pages/Agents/index.tsx
  - src/pages/Skills/index.tsx
  - src/components/layout/**
  - src/pages/Chat/ChatInput.tsx
  - shared/i18n/locales/**
  - tests/e2e/**
  - harness/specs/**
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
expectedUserBehavior:
  - The sidebar offers new tasks, separate Skills and Assistants entries, AI models, messaging remote control, scheduled tasks, computer operation, conversations, and settings.
  - Skills and Assistants each have a standard title, subtitle and page actions without duplicate in-page navigation.
  - App settings separates general preferences, advanced tools, and help/about; capability configuration is accessed directly in the sidebar.
  - Settings uses the same horizontal page tabs as AI Models under a single page title.
  - Advanced settings groups service/privacy preferences and developer tools into two collections, and About & help shows the version once.
  - Developer mode reveals unboxed proxy, runtime and diagnostic rows within its tools collection; protocol proxy overrides start collapsed and retain their drafts when folded.
  - Legacy model/channel/computer routes and developer section links remain usable, including model tab query parameters.
  - Developer-only controls stay gated; moving a control never grants permissions or enables it.
requiredProfiles:
  - fast
  - e2e
requiredRules:
  - settings-navigation
  - ui-i18n-design-tokens
  - renderer-main-boundary
  - docs-sync
requiredTests:
  - tests/e2e/settings-navigation.spec.ts
  - tests/e2e/main-navigation.spec.ts
  - tests/e2e/developer-mode.spec.ts
  - tests/e2e/settings-proxy.spec.ts
  - tests/e2e/management-page-style.spec.ts
  - tests/unit/i18n-locale-parity.test.ts
acceptance:
  - Only the selected settings category renders its configuration controls, with contained scrolling at desktop and narrow sizes.
  - Switching categories keeps the tab strip in place and starts the newly selected category at the top unless a deep link requests a section.
  - Every category is keyboard-accessible and the selected category is indicated independently of color.
  - All four locales provide the new navigation labels and descriptions; skill names and descriptions are unchanged.
  - Configuration and permission behavior continue through existing host APIs; gateway-backend-communication remains the runtime boundary reference.
docs:
  required: true
---

This is a navigation and presentation change. Existing host API operations are reused;
no transport, credentials, permission semantics, or runtime protocols change. See
`harness/specs/scenarios/gateway-backend-communication.md` for the unchanged runtime contract.
