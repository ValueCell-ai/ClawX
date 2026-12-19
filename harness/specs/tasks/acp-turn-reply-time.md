---
id: acp-turn-reply-time
title: Show one local reply timestamp per completed assistant turn
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Carry the end of the existing whole-turn timing through sessions.turnTimings and display it alongside the turn copy action.
touchedAreas:
  - harness/specs/tasks/acp-turn-reply-time.md
  - harness/specs/scenarios/acp-chat-experience.md
  - harness/specs/rules/acp-chat-state-and-history.md
  - harness/reference/acp-chat.md
  - docs/*/features.md
  - electron/services/sessions-api.ts
  - shared/host-api/contract.ts
  - src/lib/acp/turn-timings.ts
  - src/stores/acp-chat-session.ts
  - src/pages/Chat/AcpAssistantTurn.tsx
  - src/pages/Chat/AcpMessageSegment.tsx
  - tests/unit/sessions-api-workspace.test.ts
  - tests/unit/acp-turn-timings.test.ts
  - tests/unit/acp-chat-store.test.ts
  - tests/unit/acp-chat-components.test.tsx
  - tests/e2e/chat-acp-inline-timeline.spec.ts
expectedUserBehavior:
  - Hover or keyboard focus within a completed assistant turn reveals one local date and time alongside its copy action, after files and attachments.
  - Streaming turns and turns without a reliable timestamp omit the timestamp. Elapsed time stays in the header.
requiredProfiles:
  - fast
  - comms
  - e2e
requiredRules:
  - renderer-main-boundary
  - backend-communication-boundary
  - api-client-transport-policy
  - host-api-fallback-policy
  - acp-chat-state-and-history
  - ui-i18n-design-tokens
  - gateway-heartbeat-safety
  - comms-regression
  - docs-sync
requiredTests:
  - pnpm exec vitest run tests/unit/sessions-api-workspace.test.ts tests/unit/acp-turn-timings.test.ts tests/unit/acp-chat-store.test.ts tests/unit/acp-chat-components.test.tsx
  - pnpm run typecheck
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm run build:vite
  - pnpm exec playwright test tests/e2e/chat-acp-inline-timeline.spec.ts --project=parallel --no-deps --grep "folds completed activity under the duration"
  - pnpm harness validate --spec harness/specs/tasks/acp-turn-reply-time.md
acceptance:
  - Live completion records one end time at prompt settlement. Matched transcript timing reconciles it across navigation.
  - Main reuses the same visible turn boundaries for timestamp and duration without adding transcript reads or new transport.
  - A timestamp stays outside copied text and appears only once across multiple segments, files, tools and disclosure states.
  - Missing or invalid timestamps do not manufacture dates or change existing duration-only behavior.
docs:
  required: true
---

Use the existing ACP turn grouping and bounded metadata supplement. Keep transcript content and session routing unchanged.
