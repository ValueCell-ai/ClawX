---
id: sidebar-conversation-titles
title: Keep sidebar conversation titles readable after store recreation
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Resolve readable titles from the existing catalog and Main-owned summaries, including after Renderer hot updates.
touchedAreas:
  - DESIGN.md
  - README*.md
  - harness/specs/**
  - shared/chat/**
  - shared/i18n/locales/**
  - src/components/layout/**
  - src/components/settings/IssueReportExport.tsx
  - src/pages/Chat/index.tsx
  - src/stores/chat.ts
  - src/stores/chat/**
  - tests/unit/**
  - tests/e2e/**
expectedUserBehavior:
  - Existing conversations keep readable titles across store recreation and catalog refresh.
  - Use a localized fallback while a title is missing. Keep mixed heartbeat conversations visible under their real user title.
  - Scheduled sessions show a clock and the task name. Manual renames are preserved.
requiredProfiles:
  - fast
  - comms
  - e2e
requiredRules:
  - renderer-main-boundary
  - backend-communication-boundary
  - api-client-transport-policy
  - session-workspace-authority
  - ui-i18n-design-tokens
  - comms-regression
  - docs-sync
requiredTests:
  - tests/unit/session-title.test.ts
  - tests/unit/session-label-hydration.test.ts
  - tests/unit/chat-store-session-label-fetch.test.ts
  - tests/e2e/chat-startup-acp-placeholder.spec.ts
  - tests/e2e/chat-sidebar-channel-icons.spec.ts
  - tests/e2e/task-sidebar-search-and-pins.spec.ts
acceptance:
  - A new chat store independently requests missing titles while repeated loads in the same store deduplicate and reject stale results.
  - Internal placeholders never become display titles or automatic renames.
  - Preserve existing session keys, stored labels, workspace associations, and summary transport.
docs:
  required: true
---
