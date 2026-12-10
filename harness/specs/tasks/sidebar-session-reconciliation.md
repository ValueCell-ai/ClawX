---
id: sidebar-session-reconciliation
title: Recover sidebar run status when completion notifications remain active
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Reconcile active catalog sessions every ten seconds through the existing canonical Gateway list and record the observed WeChat notification inconsistency.
touchedAreas:
  - src/hooks/use-session-status-reconciliation.ts
  - src/components/layout/MainLayout.tsx
  - tests/unit/session-status-reconciliation.test.tsx
  - tests/unit/main-layout.test.tsx
  - tests/e2e/chat-sidebar-session-attention.spec.ts
  - harness/specs/tasks/sidebar-session-reconciliation.md
  - harness/specs/rules/sidebar-session-attention-authority.md
  - harness/specs/scenarios/gateway-backend-communication.md
  - harness/reference/sidebar-session-attention.md
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
expectedUserBehavior:
  - A session whose completion notification is stale stops showing busy after a canonical list confirms completion.
  - Reconciliation runs across page navigation only while the Gateway is ready and the catalog contains busy sessions.
  - Query failures and still-active responses never fabricate completion or unread state.
requiredProfiles:
  - fast
  - comms
  - e2e
requiredRules:
  - renderer-main-boundary
  - backend-communication-boundary
  - host-events-fallback-policy
  - gateway-readiness-policy
  - sidebar-session-attention-authority
  - comms-regression
  - docs-sync
requiredTests:
  - pnpm exec vitest run tests/unit/session-status-reconciliation.test.tsx tests/unit/main-layout.test.tsx tests/unit/session-status.test.ts tests/unit/session-attention.test.ts tests/unit/session-catalog.test.ts tests/unit/gateway-events.test.ts
  - pnpm run typecheck
  - pnpm run lint:check
  - pnpm run build:vite
  - pnpm exec playwright test tests/e2e/chat-sidebar-session-attention.spec.ts
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm harness validate --spec harness/specs/tasks/sidebar-session-reconciliation.md
  - pnpm harness run --spec harness/specs/tasks/sidebar-session-reconciliation.md --dry-run
acceptance:
  - Keep sessions.changed as the low-latency path and existing loadSessions as the only reconciliation path; preserve generation and timestamp fences.
  - Wait ten seconds before a recovery request and between completed recovery requests, with one shared request in flight and no timer resets from ordinary catalog events.
  - Stop timers while idle, before initial epoch hydration finishes, while Gateway is unavailable, and on app-shell cleanup; retry failures at the same interval without fabricating terminal state.
  - Match the sidebar busy projection including observed-busy fallback for unknown rows, excluding run-scoped cron rows.
  - Record sanitized evidence and limits of the WeChat observation without claiming endedAt values, upstream internal ordering, or a confirmed upstream root cause.
docs:
  required: true
---

The recovery coordinator belongs to the mounted app shell, not an individual
sidebar row or chat page. It uses the existing Main-owned transport through
`useChatStore.loadSessions`, preserving canonical list/event ordering, attention
transitions and restart fencing. No OpenClaw patch or persistent data migration
is part of this task.

See `harness/reference/sidebar-session-attention.md` for the observation,
workaround rationale, performance limits and conditions for revisiting it.
