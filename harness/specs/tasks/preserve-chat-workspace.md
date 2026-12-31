---
id: preserve-chat-workspace
title: Preserve the workspace of newly created desktop conversations
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Keep successfully created desktop ACP sessions bound to their original canonical working directory across replay eviction, restarts and catalog churn without migrating historical sessions.
touchedAreas:
  - harness/specs/tasks/preserve-chat-workspace.md
  - harness/specs/scenarios/chat-workspace-and-navigation.md
  - harness/specs/rules/session-workspace-authority.md
  - harness/reference/chat-workspace-and-navigation.md
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - electron/**
  - src/**
  - shared/**
  - tests/**
expectedUserBehavior:
  - A newly created desktop conversation keeps its chosen workspace after OpenClaw trims replay data and after a restart.
  - A temporarily missing conversation keeps the correct group and execution directory when it returns.
  - Existing historical conversations keep their existing fallback behavior without a backfill.
  - Storage faults must not redirect unrelated sessions, and an interrupted first initialization must recover.
  - Case-only renames of the same Windows directory stay usable. Recreating a deleted conversation with the same key must not inherit its old binding.
  - Ordinary activity updates for historical conversations must not rescan transcripts or move conversations down the sidebar.
requiredProfiles:
  - fast
  - comms
requiredRules:
  - session-workspace-authority
  - renderer-main-boundary
  - backend-communication-boundary
  - api-client-transport-policy
  - comms-regression
  - docs-sync
requiredTests:
  - tests/unit/acp-chat-service.test.ts
  - tests/unit/sessions-api-workspace.test.ts
  - tests/unit/chat-store-session-label-fetch.test.ts
  - tests/e2e/chat-workspace-context.spec.ts
  - pnpm run typecheck
  - pnpm run comms:replay
  - pnpm run comms:compare
acceptance:
  - Main retains the verified ACP creation cwd independently of replay capacity and prevents a subsequent load from overwriting it with a fallback.
  - Neither transcript text nor renderer persistence determines the bound cwd. Preserve default main and explicit agent routing.
  - Cover list omission and reinsertion, temporary summary failures, deletion, restart and missing replay rows with isolated tests.
  - Exercise mixed batches during a SQLite lock, interrupted initialization, Windows path equivalence, external deletion and key reuse, and legacy session activity updates.
  - Do not migrate legacy conversations, change OpenClaw database schemas or alter replay limits.
docs:
  required: true
---
