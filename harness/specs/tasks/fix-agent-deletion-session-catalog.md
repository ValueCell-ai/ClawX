---
id: fix-agent-deletion-session-catalog
title: Delegate assistant lifecycle to OpenClaw and reconcile native changes
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Use a ready OpenClaw Gateway as the only lifecycle writer. Preserve user files and messaging accounts on retirement, including failed and interrupted operations.
touchedAreas:
  - harness/specs/tasks/fix-agent-startup-admission-race.md
  - harness/specs/tasks/use-openclaw-native-config-delivery.md
  - src/pages/Agents/AgentFilesPanel.tsx
  - tests/e2e/agent-creation-upgrade.spec.ts
  - tests/e2e/agents-workspace-experience.spec.ts
  - tests/e2e/management-page-style.spec.ts
  - tests/unit/agents-page.test.tsx
  - tests/unit/agent-gateway-lifecycle.test.ts
  - AGENTS.md
  - harness/specs/rules/assistant-workspace-identity.md
  - harness/specs/rules/openclaw-config-delivery.md
  - harness/reference/openclaw-config-delivery.md
  - harness/specs/tasks/desktop-ui-refinement.md
  - electron/gateway/config-delivery.ts
  - electron/utils/channel-config.ts
  - tests/unit/gateway-config-delivery.test.ts
  - src/pages/Agents/AgentDetails.tsx
  - src/pages/Agents/CreateAgentDialog.tsx
  - tests/unit/channel-config.test.ts
  - docs/zh-CN/features.md
  - docs/en-US/features.md
  - docs/ja-JP/features.md
  - docs/ru-RU/features.md
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - harness/specs/tasks/fix-agent-deletion-session-catalog.md
  - harness/specs/scenarios/gateway-backend-communication.md
  - harness/specs/scenarios/chat-workspace-and-navigation.md
  - harness/specs/rules/acp-chat-state-and-history.md
  - harness/specs/rules/session-workspace-authority.md
  - harness/reference/chat-workspace-and-navigation.md
  - harness/specs/tasks/hard-delete-session-jsonl.md
  - shared/chat/types.ts
  - shared/host-api/contract.ts
  - shared/i18n/locales/en/agents.json
  - shared/i18n/locales/zh/agents.json
  - shared/i18n/locales/ja/agents.json
  - shared/i18n/locales/ru/agents.json
  - electron/services/sessions-api.ts
  - electron/services/agents-api.ts
  - electron/utils/agent-config.ts
  - src/stores/agents.ts
  - src/stores/chat.ts
  - src/stores/settings.ts
  - src/stores/chat/session-label-hydration.ts
  - src/lib/workspace-context.ts
  - src/components/layout/Sidebar.tsx
  - src/components/layout/session-buckets.ts
  - src/pages/Agents/index.tsx
  - src/pages/Chat/index.tsx
  - tests/unit/chat-session-management.test.ts
  - tests/unit/chat-store-session-label-fetch.test.ts
  - tests/unit/workspace-context.test.ts
  - tests/unit/session-buckets.test.ts
  - tests/unit/chat-acp-page.test.tsx
  - tests/unit/chat-load-sessions-startup.test.ts
  - tests/unit/agents-store.test.ts
  - tests/unit/agent-config.test.ts
  - tests/unit/host-services.test.ts
  - tests/unit/settings-store.test.ts
  - tests/unit/i18n-locale-parity.test.ts
  - tests/e2e/agent-deletion.spec.ts
  - tests/e2e/chat-acp-inline-timeline.spec.ts
  - tests/e2e/chat-workspace-context.spec.ts
expectedUserBehavior:
  - Create and retire assistants through native Gateway operations only. No roster writes on offline, rejected or ambiguous requests. Use fresh identities without adopting retained files.
  - Preserve explicit fallback policies and support copying initial instructions without copying credentials, memory or history.
  - Confirm removal of the assistant, conversations, associated schedules and routing. Preserve files, workspace preferences, channel accounts and secrets.
  - Native recovery owns incomplete cleanup. Reconcile the authoritative roster even when an RPC failed after commit. Never retry a destructive command automatically.
  - After Main confirms deletion, every renderer session whose canonical key belongs to that agent disappears immediately without waiting for a Gateway restart or another sessions.list request.
  - If the deleted agent owns the selected conversation, Chat selects a safe surviving conversation, preferring the main agent, or creates a main-agent local placeholder when no safe conversation remains.
  - Renderer-only labels, activity, composer drafts, pending catalog state, label hydration state, and persisted attention for removed sessions are cleared.
  - The deleted Agent ID remains an in-memory session-catalog tombstone so delayed `sessions.changed` events, buffered events, and stale `sessions.list` rows cannot recreate orphan conversations.
  - On Chat startup, unavailable recent workspaces that are no longer referenced by the current selection, an Agent, or a conversation are pruned, so metadata left by deletions from older ClawX versions does not remain in the new-chat menu.
  - Unmanaged workspace paths that still exist, are selected, or remain referenced by an Agent or conversation stay available in the recent-workspace menu.
  - An authoritative Agent snapshot containing a recreated Agent ID clears its tombstone so new conversations for that Agent can appear normally.
  - An Agent-list request that began before a confirmed mutation cannot publish or reconcile afterward, so a stale pre-deletion snapshot cannot clear the deleted Agent tombstone.
  - The first conversation in a newly created non-default Agent uses its first prompt as the sidebar title instead of exposing the synthetic `ACP` transport display name, including after transcript-summary hydration on reload.
  - The canonical default session `agent:main:main` always remains in the default workspace even if stale ACP replay metadata reports a cwd from another Agent workspace.
  - A later attempt to remove an already-absent conversation is idempotent when the agent sessions directory or the session index entry is already gone.
  - Permission, malformed JSON, unsafe paths, and other genuine deletion failures remain failures.
requiredProfiles:
  - fast
  - comms
  - e2e
requiredRules:
  - assistant-workspace-identity
  - openclaw-config-delivery
  - renderer-main-boundary
  - backend-communication-boundary
  - api-client-transport-policy
  - acp-chat-state-and-history
  - ui-i18n-design-tokens
  - e2e-parallel-isolation
  - comms-regression
  - docs-sync
requiredTests:
  - pnpm harness validate --spec harness/specs/tasks/fix-agent-deletion-session-catalog.md
  - CLAWX_TEST_AGENT_GATEWAY=1 pnpm exec vitest run tests/unit/agent-gateway-lifecycle.test.ts
  - pnpm exec vitest run tests/unit/agents-page.test.tsx tests/unit/gateway-config-delivery.test.ts tests/unit/channel-config.test.ts tests/unit/chat-session-management.test.ts tests/unit/chat-store-session-label-fetch.test.ts tests/unit/chat-load-sessions-startup.test.ts tests/unit/workspace-context.test.ts tests/unit/session-buckets.test.ts tests/unit/gateway-events.test.ts tests/unit/agents-store.test.ts tests/unit/agent-config.test.ts tests/unit/host-services.test.ts tests/unit/settings-store.test.ts tests/unit/i18n-locale-parity.test.ts
  - pnpm exec playwright test tests/e2e/agent-creation-upgrade.spec.ts tests/e2e/agents-workspace-experience.spec.ts tests/e2e/management-page-style.spec.ts tests/e2e/agent-deletion.spec.ts tests/e2e/chat-acp-inline-timeline.spec.ts tests/e2e/chat-workspace-context.spec.ts
  - pnpm run typecheck
  - pnpm run build:vite
  - pnpm run comms:replay
  - pnpm run comms:compare
acceptance:
  - OpenClaw is the single source of truth for assistant lifecycle and Renderer calls it only through the typed host API.
  - Forget sessions only after native confirmation or a fresh authoritative roster confirms removal. A rejected deletion keeps the live chat catalog.
  - Session ownership is matched by the exact canonical prefix `agent:<agentId>:` so similarly named agents are not affected.
  - Selection repair never creates a placeholder for the agent that was just deleted.
  - Session rows and events matching a deleted Agent tombstone are rejected across live, buffered, fallback, and list-publication paths until an authoritative Agent snapshot contains that ID again.
  - Chat verifies unreferenced historical recent-workspace entries through the Main-owned workspace resolver and removes only confirmed unavailable paths; current, Agent-owned, session-owned, and canonical default paths are excluded.
  - Confirmed Agent mutations advance the authoritative snapshot generation; list responses and errors from an older generation are ignored without changing Agent state, tombstones, loading, or errors.
  - Non-default `agent:<id>:main` sessions receive the same bounded, sanitized first-prompt title and summary hydration as other conversations, while `agent:main:main` retains its special default-main behavior.
  - Workspace resolution and sidebar grouping pin `agent:main:main` to the canonical default workspace rather than trusting stale ACP cwd metadata from another Agent.
  - Already-absent sessions are treated as successfully deleted only for ENOENT session-index reads or a missing session-index entry; malformed JSON, access failures, and out-of-scope transcript paths are not hidden.
  - User-facing copy is complete in English, Chinese, Japanese, and Russian.
  - The flow does not restore the removed Gateway restart and does not add direct Renderer IPC or Gateway HTTP calls.
docs:
  required: true
---

This task covers `gateway-backend-communication` from the typed Host API through the native Gateway to the Renderer chat catalog. Follow the [assistant lifecycle decisions](../../reference/openclaw-config-delivery.md#assistant-lifecycle) for ownership and recovery. OpenClaw handles assistant retirement. Main's separate hard-delete contract applies when the user deletes an individual conversation. An already absent session is an idempotent success there, while unsafe or unreadable state remains an actionable failure.
