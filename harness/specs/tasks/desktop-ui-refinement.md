---
id: desktop-ui-refinement
title: Refine the ClawX desktop interface and preserve OpenClaw behavior
scenario: gateway-backend-communication
scenarios:
  - chat-workspace-and-navigation
  - acp-chat-experience
taskType: runtime-bridge
intent: Make first launch, task execution and management consistent while preserving native configuration, conversation ownership and data access boundaries.
touchedAreas:
  - AGENTS.md
  - DESIGN.md
  - design-*.md
  - README*.md
  - docs/*/architecture.md
  - docs/*/features.md
  - harness/reference/*.md
  - harness/specs/rules/*.md
  - harness/specs/scenarios/*.md
  - harness/specs/tasks/*.md
  - package.json
  - patches/openclaw@2026.10.10.patch
  - pnpm-lock.yaml
  - pnpm-workspace.yaml
  - tailwind.config.js
  - electron/gateway/config-delivery.ts
  - electron/gateway/supervisor.ts
  - electron/main/menu.ts
  - electron/services/**
  - electron/utils/**
  - shared/chat/**
  - shared/host-api/contract.ts
  - shared/i18n/**
  - shared/types/agent.ts
  - shared/types/channel.ts
  - shared/types/cron.ts
  - shared/model-id.ts
  - src/App.tsx
  - src/assets/**
  - src/components/channels/**
  - src/components/common/**
  - src/components/composer/**
  - src/components/file-preview/**
  - src/components/layout/**
  - src/components/settings/**
  - src/components/skills/**
  - src/components/ui/**
  - src/components/voice/**
  - src/components/web-browser/**
  - src/hooks/use-session-status-reconciliation.ts
  - src/i18n/**
  - src/lib/**
  - src/pages/Agents/**
  - src/pages/Channels/**
  - src/pages/Chat/**
  - src/pages/ComputerUse/**
  - src/pages/Cron/**
  - src/pages/Models/**
  - src/pages/Settings/**
  - src/pages/Setup/**
  - src/pages/Skills/**
  - src/stores/**
  - src/styles/globals.css
  - src/types/attachment.ts
  - tests/setup.ts
  - tests/e2e/**
  - tests/unit/**
expectedUserBehavior:
  - Check local readiness, choose a language and explore ClawX or set up a model from one welcome screen.
  - Start a task with the intended assistant, workspace, model, thinking level and skills. Resume existing conversations with their own history and drafts.
  - Find and pin tasks across workspaces, inspect progress and open files without losing reading position.
  - Manage assistants, skills, model services, usage, messaging accounts, schedules, Computer Use and preferences from the sidebar.
requiredProfiles:
  - fast
  - comms
  - e2e
requiredRules:
  - acp-chat-state-and-history
  - acp-compatibility-content-safety
  - api-client-transport-policy
  - assistant-workspace-identity
  - attachment-access-safety
  - backend-communication-boundary
  - clawx-system-automations
  - comms-regression
  - docs-sync
  - e2e-parallel-isolation
  - gateway-readiness-policy
  - host-api-fallback-policy
  - host-events-fallback-policy
  - issue-report-export-safety
  - local-computer-use
  - model-selection-scopes
  - models-configuration-experience
  - office-preview-safety
  - openclaw-config-delivery
  - openclaw-upgrade-persistence
  - provider-model-selection-authority
  - renderer-main-boundary
  - session-workspace-authority
  - settings-navigation
  - shared-file-reader
  - sidebar-session-attention-authority
  - task-sidebar-search-and-pins
  - ui-i18n-design-tokens
requiredTests:
  - tests/unit/acp-chat-components.test.tsx
  - tests/unit/acp-chat-store.test.ts
  - tests/unit/acp-timeline-groups.test.ts
  - tests/unit/agent-config.test.ts
  - tests/unit/agent-workspace.test.ts
  - tests/unit/agents-page.test.tsx
  - tests/unit/agents-store.test.ts
  - tests/unit/artifact-panel.test.tsx
  - tests/unit/asr-settings.test.tsx
  - tests/unit/browser-oauth.test.ts
  - tests/unit/channels-page.test.tsx
  - tests/unit/chat-acp-page.test.tsx
  - tests/unit/chat-input.test.tsx
  - tests/unit/cron-schedule.test.ts
  - tests/unit/cron-webhook.test.tsx
  - tests/unit/chat-load-sessions-startup.test.ts
  - tests/unit/chat-store-session-label-fetch.test.ts
  - tests/unit/clipboard-file-paths.test.ts
  - tests/unit/collect-dropped-files.test.ts
  - tests/unit/composer-drafts.test.ts
  - tests/unit/composer-editor.test.tsx
  - tests/unit/computer-use-api.test.ts
  - tests/unit/cua-runtime.test.ts
  - tests/unit/device-oauth.test.ts
  - tests/unit/file-preview-body.test.tsx
  - tests/unit/gateway-config-delivery.test.ts
  - tests/unit/gateway-events.test.ts
  - tests/unit/gateway-supervisor.test.ts
  - tests/unit/harness-git.test.ts
  - tests/unit/harness-specs.test.ts
  - tests/unit/host-api-facade.test.ts
  - tests/unit/host-services.test.ts
  - tests/unit/i18n-hot-reload.test.ts
  - tests/unit/i18n-locale-parity.test.ts
  - tests/unit/main-layout.test.tsx
  - tests/unit/markdown-preview.test.tsx
  - tests/unit/menu.test.ts
  - tests/unit/model-options.test.ts
  - tests/unit/model-selection-service.test.ts
  - tests/unit/provider-service-stale-cleanup.test.ts
  - tests/unit/provider-account-compat.test.ts
  - tests/unit/models-page.test.tsx
  - tests/unit/openclaw-auth.test.ts
  - tests/unit/provider-runtime-sync.test.ts
  - tests/unit/quick-access-skills-cache.test.ts
  - tests/unit/session-attention.test.ts
  - tests/unit/session-catalog.test.ts
  - tests/unit/session-label-hydration.test.ts
  - tests/unit/session-model-selection.test.ts
  - tests/unit/session-status-reconciliation.test.tsx
  - tests/unit/session-status.test.ts
  - tests/unit/session-title.test.ts
  - tests/unit/settings-store.test.ts
  - tests/unit/sidebar-task-search.test.ts
  - tests/unit/skills-page-gateway-readiness.test.tsx
  - tests/unit/uv-setup.test.ts
  - tests/unit/web-browser-host.test.tsx
  - tests/unit/workspace-browser-body.test.tsx
  - tests/e2e/agent-creation-upgrade.spec.ts
  - tests/e2e/agent-deletion.spec.ts
  - tests/e2e/agents-workspace-experience.spec.ts
  - tests/e2e/app-smoke.spec.ts
  - tests/e2e/channels-delete-latency.spec.ts
  - tests/e2e/channels-feishu-credential-validation.spec.ts
  - tests/e2e/channels-supported-catalog.spec.ts
  - tests/e2e/chat-acp-attachments.spec.ts
  - tests/e2e/chat-acp-inline-timeline.spec.ts
  - tests/e2e/chat-acp-slash-command-replies.spec.ts
  - tests/e2e/chat-execution-agent.spec.ts
  - tests/e2e/chat-failed-prompts.spec.ts
  - tests/e2e/chat-file-changes.spec.ts
  - tests/e2e/chat-home-composer.spec.ts
  - tests/e2e/chat-model-picker.spec.ts
  - tests/e2e/chat-run-state-events.spec.ts
  - tests/e2e/chat-scroll-to-latest.spec.ts
  - tests/e2e/chat-sidebar-channel-icons.spec.ts
  - tests/e2e/chat-sidebar-session-attention.spec.ts
  - tests/e2e/chat-startup-acp-placeholder.spec.ts
  - tests/e2e/chat-workspace-context.spec.ts
  - tests/e2e/computer-use.spec.ts
  - tests/e2e/cron-card-long-title.spec.ts
  - tests/e2e/cron-delivery-targets.spec.ts
  - tests/e2e/cron-result-discovery.spec.ts
  - tests/e2e/cron-schedule.spec.ts
  - tests/e2e/cron-skill-picker.spec.ts
  - tests/e2e/developer-mode.spec.ts
  - tests/e2e/dialog-transitions.spec.ts
  - tests/e2e/dropdown-motion.spec.ts
  - tests/e2e/gateway-lifecycle.spec.ts
  - tests/e2e/image-generation-settings.spec.ts
  - tests/e2e/language-russian.spec.ts
  - tests/e2e/lexical-composer.spec.ts
  - tests/e2e/main-navigation.spec.ts
  - tests/e2e/management-page-style.spec.ts
  - tests/e2e/markdown-file-preview.spec.ts
  - tests/e2e/model-fallbacks.spec.ts
  - tests/e2e/models-layout.spec.ts
  - tests/e2e/native-theme-select-popup.spec.ts
  - tests/e2e/office-document-preview.spec.ts
  - tests/e2e/provider-lifecycle.spec.ts
  - tests/e2e/settings-issue-report.spec.ts
  - tests/e2e/settings-navigation.spec.ts
  - tests/e2e/settings-proxy.spec.ts
  - tests/e2e/skills-gateway-readiness.spec.ts
  - tests/e2e/task-sidebar-search-and-pins.spec.ts
  - tests/e2e/token-usage.spec.ts
  - tests/e2e/voice-dictation.spec.ts
  - tests/e2e/workspace-panel.spec.ts
acceptance:
  - Verify the workflows below with isolated profiles, including a fresh install and an upgrade with existing agents and session overrides.
  - Exercise keyboard and pointer input, light and dark themes, reduced motion, narrow windows and all four locales.
  - Keep Gateway state authoritative and use existing typed Host API clients. Main owns transport, credentials, configuration delivery and file authorization.
  - Preserve user data and pending edits on cancellation, failed writes, delayed responses and navigation. Opening a view alone never changes a model or grants access.
  - Validate the replacement key against the saved model in the service edit flow. A rejected key must leave the stored account unchanged.
  - Verify that native ACP replay includes the original prompt and both responses before testing settlement, session switching and reload in Electron.
  - Check localized documentation, run the selected profiles and build the renderer with pnpm run build:vite.
docs:
  required: true
---

# Desktop UI acceptance

Use [DESIGN.md](../../../DESIGN.md) for typography, surfaces, interaction and
layout. The checks below cover the workflows shared by this change.

## First launch and navigation

- Show actual OpenClaw, Python and model service status independently. Opening
  the page observes the single Main-owned Python preparation. Concurrent requests
  share one attempt. Retry failed checks and inspect logs without blocking entry.
- With no model, offer Explore ClawX and Set up a model. Reuse the provider dialog
  for a first account and the catalog for existing accounts. Persist language and
  completion across restart without changing service autostart.
- Verify the [approved wordmark](../../../src/assets/brand/README.md) in both
  themes, the original symbol in the collapsed sidebar and keyboard access to
  the toggle. New Chat actions share the current window. Preserve legacy settings
  links, model tab queries, developer gates and the issue report export workflow.
- Keep management headers aligned, dialogs bounded and actions reachable.
  Shared Radix controls handle focus return, dismissal, collision, disabled
  options and exit motion. Check scrolling, edge fades and contrast in both themes.

## Sidebar sessions

- Search the synchronized catalog beyond visible pages and collapsed groups.
  Exclude hidden sessions. Pin by exact key, show each pin once and retain it
  through temporary gaps or failed deletion. Remove pins after confirmed deletion.
- Preserve manual titles and real user text in mixed heartbeat sessions. Hydrate
  missing titles per store, discard stale results and use localized placeholders.
  Distinguish scheduled jobs, non-default assistants and source channels.
- Keep Gateway events as the primary signal. While the hydrated catalog has busy
  sessions and Gateway is ready, reconcile via one shared list request after ten
  seconds and ten seconds after each completion. Honor epoch and timestamp guards.
  Stop on idle, disconnect or unmount. Failures never imply completion or unread
  state. See [session attention](../../reference/sidebar-session-attention.md).

## Task composition

- Start with a local draft distinct from the main session, even if the catalog
  loads late. Show no historical usage on a blank draft. Create its session on
  first send. If main is absent, bind the draft only to a confirmed default.
  When OpenClaw requires selection, check both roster orders. Keep the draft
  editable with attachments intact, require an explicit choice before sending
  and preserve existing conversations.
- Choosing another assistant starts a fresh task with its workspace and skills.
  Carry unsent content without sending, moving history or overriding the recipient
  at dispatch. Keep shortcuts disabled until availability is known and invalidate
  their cache when the skill context changes.
- Chat and schedules share Lexical editing, selection and undo. The Skills button
  and slash picker insert atomic tokens at the caret and serialize plain slash
  names. Check IME, multiline text, dictation, token deletion, unknown skills,
  keyboard navigation and draft isolation across sessions. Group native chat
  commands separately from skills and preserve Enter submission of commands.
  With no selectable suggestion, Enter sends in chat and inserts a newline
  in scheduled tasks, including during skill loading and after lookup errors.
- Recover native clipboard paths through Main only for matching files. Preserve
  order, removal and session ownership through staging. Replace placeholders
  with authorized IDs before sending. Block premature submission, retain failed
  prompts for retry and clear all draft state on explicit deletion.

## Models and usage

- Adding a service by API key or OAuth preserves the existing default model.
  Never route an unconfigured chat to a utility-only model by insertion order.
  Only offer fallback edits that can be applied to the intended runtime policy.

- Resolve task overrides before assistant and native defaults. Group models by
  provider and preserve full IDs. Choosing a model keeps the picker open and
  refreshes the thinking controls below the list. Apply slider changes on release
  and allow reset. Ignore stale responses after navigation or a model change.
- Apply draft choices to the destination before its first prompt. Block dispatch
  after a failed model write. Check sibling chats, inheritance, reopening and
  enterprise reauthentication against the [session model rules](../../reference/acp-chat.md#conversation-model-selection).
- Show saved services and model chips. Keep endpoints in the editor. Chat, speech
  and image dialogs share a bounded split layout and fixed actions. Preserve input
  across authentication methods for one service and isolate secrets across
  services. Check inline validation, OAuth cancellation, local providers and
  preset-specific speech APIs. Custom speech uses Audio Transcriptions.
- Edit same-service and cross-service fallbacks in provider settings. Preserve
  existing global and assistant chains, explicit empty chains, unknown fields
  and external references through unrelated saves and upgrades.
- Reject stale fallback edits before changing credentials. For both account and
  legacy edits, inject account, key and native write failures. Verify the original
  endpoint, chain and credentials survive and the same edit succeeds on retry.
  Publish the edited service and secret consistently to agent models. Distinguish
  legacy MiniMax API keys from OAuth and canonicalize the historical OpenAI
  Codex prefix.
- Scope usage totals, charts and details to the selected range. Include empty
  dates and proportional bars. Resolve display names without changing recorded
  keys. Keep valid pagination and reading position through chart changes and
  refresh. Filter by model and provider and inspect output from the detail row.

## Conversation replies

- Default to Concise and persist Detailed locally. Follow the
  [reply display rules](../../../DESIGN.md#conversation-replies) for settled turns.
  Expand the original ordered process directly to tool rows in Concise.
  Keep consecutive calls grouped in Detailed. Show separate inputs and outputs.
- Live thoughts start open and completed thoughts collapse. Respect manual
  toggles. Keep unresolved turns, errors, approvals, images and files accessible.
  Require current-turn evidence before promoting a historical image start.
  Only verified results from the current turn settle pending image work.
  Scope failed model selections to the native session instance, even when
  OpenClaw reuses its key. Ignore stale writes after replacement.
  Resume bounded checks for pending image work after switching sessions.
  Preserve the clicked row while expanding and resume following at the bottom.

## Assistants, skills and files

- Create an assistant with its selected model and native instructions. Confirm
  partial initialization leaves the committed assistant available. Copy initial settings
  once without copying history or long-term memory. Save overview edits explicitly
  and preserve unsaved fields on partial failure. Save SOUL.md independently.
- Keep tabs stable. Browse the full dated memory index in a bounded tree beside
  the shared reader. Load file bodies on demand. Distinguish empty from unreadable
  directories. Keep the header in place when editing and retain drafts, conflict
  checks, discard confirmation and narrow-window back navigation.
- Follow the [assistant identity rule](../rules/assistant-workspace-identity.md).
  Show read-only controls offline. Confirm native removal of sessions, schedules
  and bindings while retaining messaging accounts, workspace files and labels.
- Preserve original skill names, descriptions, filters and independent switches.
  Keep eligible local skills removable without discovery. Gate discovery on
  support. Read skill files in a drawer that returns focus to
  details without changing the conversation file or slide position.
- Preserve workspace-scoped search, tree expansion, hidden-file preference and
  keyboard resizing. Maximize and restore the panel in split and drawer layouts.
  Reopen at default size. Verify authorized reads, size limits, Markdown metadata,
  one active Office viewer and HTML guest ownership in the shared reader.

## Messaging, schedules and Computer Use

- Keep assistant assignment visible per account. Scope setup guidance, credentials
  and QR login to the selected app. Offer verification only for supported channels.
  Check Feishu required fields, WhatsApp QR refresh and separate account and app
  deletion confirmations.
- Keep task actions usable with long names. Check recurring and one-time schedules,
  time picker scrolling, assistant choice, skill insertion and delivery targets.
  Keep the instruction editor usable when zoomed or in narrow windows.
  Preserve identifiers and distinguish empty selections from real options.
  List jobs without writes. Preserve implicit routes and primary, completion
  and failure destinations on edit. Warn about external delivery before a
  manual run, including paused tasks and alerts with implicit destinations.
  Keep known recipients visible and private URLs and setup out of the UI.
- Show Computer Use enablement, runtime and permissions independently. Require
  explicit permission requests. Offer retry for startup failure or unexpected exit.
  Ignore stale polling results and clean up listeners on unmount.

## Settings and compatibility

- Mount only the selected settings category. Preserve deep links, proxy drafts,
  keyboard navigation and access to gated diagnostics.
- Renderer locale changes retain language, UI state and extension overrides
  without restarting Electron or Gateway. Keep native menu resources separate.
- Verify [upgrade compatibility](../../reference/openclaw-2026-10-10-upgrade.md)
  with existing preferences, workspaces and backups. Retain Main-owned startup,
  plugin safety and Windows worker behavior.
