---
id: gateway-backend-communication
title: Gateway Backend Communication
type: runtime-bridge
ownedPaths:
  - src/hooks/use-session-status-reconciliation.ts
  - tests/unit/session-status-reconciliation.test.tsx
  - src/App.tsx
  - src/pages/Setup/**
  - tests/unit/uv-setup.test.ts
  - tests/e2e/app-smoke.spec.ts
  - src/extensions/registry.ts
  - src/lib/api-client.ts
  - src/lib/host-api.ts
  - src/stores/gateway.ts
  - src/stores/chat.ts
  - src/stores/chat/**
  - src/stores/session-attention.ts
  - src/stores/chat/session-status.ts
  - src/stores/chat/session-catalog.ts
  - src/stores/chat/session-key-utils.ts
  - src/components/layout/Sidebar.tsx
  - electron/main/ipc/**
  - electron/services/**
  - electron/gateway/**
  - electron/preload/**
  - electron/utils/**
  - resources/cli/restore-openclaw-upgrade.mjs
  - tests/unit/openclaw-restore-offline.test.ts
  - resources/skills/computer-use/**
  - src/pages/ComputerUse/**
  - src/hooks/useVoiceDictation.ts
  - src/components/voice/**
  - tests/e2e/computer-use*.spec.ts
  - electron/shared/providers/**
  - src/components/settings/ProvidersSettings.tsx
  - src/lib/providers.ts
  - shared/host-api/contract.ts
  - tests/unit/session-attention.test.ts
  - tests/unit/session-status.test.ts
  - tests/unit/session-catalog.test.ts
  - tests/unit/gateway-events.test.ts
  - tests/unit/gateway-event-dispatch.test.ts
  - tests/unit/chat-session-management.test.ts
  - tests/unit/chat-store-session-label-fetch.test.ts
  - tests/unit/session-label-hydration.test.ts
  - tests/e2e/chat-sidebar-session-attention.spec.ts
  - tests/unit/session-key-utils.test.ts
  - scripts/after-pack.cjs
  - scripts/gateway-*
  - tests/gateway-*.test.mjs
  - tests/desktop-startup.test.mjs
  - tests/cli-completion.test.mjs
  - tests/acp-worker-compat.test.mjs
  - scripts/test-windows-cron-worker.mjs
  - tests/unit/openclaw-windows-cron-descendants.test.ts
  - tests/unit/openclaw-acp-stream-patch.test.ts
  - patches/openclaw@2026.10.10.patch
  - patches/@wecom__wecom-openclaw-plugin@2026.10.30.patch
  - pnpm-lock.yaml
  - shared/web-browser.ts
  - electron/main/web-browser-policy.ts
  - electron/main/web-browser-session.ts
  - electron/services/web-browser-api.ts
  - tests/unit/web-browser-url.test.ts
  - tests/unit/web-browser-policy.test.ts
  - tests/unit/web-browser-session.test.ts
  - tests/unit/web-browser-api.test.ts
requiredProfiles:
  - fast
  - comms
conditionalProfiles:
  e2e:
    when:
      - renderer extension route registration or startup lifecycle changes
      - user-visible gateway status changes
      - automatic chat history and ACP session-family loads across an upgrade readiness transition
      - user-visible chat send/receive behavior changes
      - channels/agents/settings UI depends on new backend response shape
      - Web Browser guest, navigation, session, permission, or data policy changes
      - Computer Use management wording, opt-in, managed Skill installation or selection, or exec/read image behavior changes
      - Voice dictation microphone permission detection or system-settings guidance changes
requiredRules:
  - assistant-workspace-identity
  - openclaw-config-delivery
  - openclaw-upgrade-persistence
  - openclaw-runtime-child-processes
  - clawx-system-automations
  - renderer-main-boundary
  - backend-communication-boundary
  - api-client-transport-policy
  - host-api-fallback-policy
  - host-events-fallback-policy
  - issue-report-export-safety
  - gateway-readiness-policy
  - gateway-heartbeat-safety
  - channel-plugin-migration-guards
  - capability-owner-resolution
  - active-config-guards
  - provider-default-invariant
  - provider-model-metadata-preservation
  - provider-model-selection-authority
  - tokendance-oauth-provider
  - sidebar-session-attention-authority
  - web-browser-security-and-lifecycle
  - local-computer-use
  - microphone-permission-guidance
  - e2e-parallel-isolation
  - comms-regression
  - docs-sync
forbiddenPatterns:
  - window.electron.ipcRenderer.invoke in src/pages/**
  - window.electron.ipcRenderer.invoke in src/components/**
  - fetch('http://127.0.0.1:18789 in src/**
  - fetch("http://127.0.0.1:18789 in src/**
  - fetch('http://localhost:18789 in src/**
  - fetch("http://localhost:18789 in src/**
  - new WebSocket('ws://127.0.0.1:18789 in src/**
  - new WebSocket("ws://127.0.0.1:18789 in src/**
  - new WebSocket('ws://localhost:18789 in src/**
  - new WebSocket("ws://localhost:18789 in src/**
---

Gateway backend communication covers all ClawX paths that move data between the visual desktop UI and OpenClaw runtime/backend services.

Apply [docs-sync](../rules/docs-sync.md) to the affected workflow or runtime
reference. A transport or recovery fix alone does not require a README entry.

On first launch the welcome screen observes the Gateway store. Wait for explicit
Gateway readiness before showing success. Respect disabled automatic startup.
Main shares one active Python check and repair between Gateway startup and a
manual request. The read-only host action `uv.status` waits for current work or
returns the last result, with `null` for no attempt. The renderer may continue
to chat or model setup without waiting. Existing model accounts remain intact.

For assistant lifecycle changes, follow [assistant workspace identity](../rules/assistant-workspace-identity.md). Validate deletion, recovery and same-name recreation against an isolated Gateway.

Scheduled runs may return a queue acknowledgment before their result exists.
Gateway `cron` completion notifications reconcile task state and force a fresh
session catalog read so new internal results appear in the sidebar. See
[scheduled-task result discovery](../tasks/fix-cron-result-discovery.md).

Listing scheduled jobs is read-only. Keep implicit routes and native delivery
fields outside the editor's ownership. Preserve these by omitting `delivery`
from edits. Warn before a manual run that results or alerts may go outside
ClawX, including completion and failure destinations. Never pass private URLs
to the renderer or offer webhook configuration.

Scheduled external delivery discovers recipients from account-scoped persisted
session metadata, including OpenClaw's canonical nested delivery state after a
SQLite migration. It must preserve opaque recipient IDs and must not revive
legacy external routes for internal sessions. See
[WeChat scheduled delivery targets](../tasks/fix-wechat-cron-delivery-targets.md).

Native Windows upgrade evidence for the independent official 0.6.1 and main
inputs is recorded in `harness/reference/windows-sqlite-upgrade-validation-20261109.md`,
including SQLite snapshot cleanup diagnostics and the limits of isolated probes.
Startup migrates the legacy image model setting before Doctor validates the
upgraded profile. An image model supplied by `$include` remains in its source
file, including when a local `null` must be removed to reveal it. If the image
setting is still missing or `null`, the complete legacy model is restored.
On Windows, Doctor can run its npm package checks when the
user has no system npm. See [Windows upgrade repair](../tasks/windows-upgrade-doctor-npm.md).

The chat composer reads and updates session model selections through Main.
Conversation switches, workspace changes and Agent routing must preserve the
identity of both the selection and the next prompt. After a 0.6.1 upgrade,
sessions without an explicit selection inherit the migrated Agent configuration.
The picker lists concrete configured models and marks the effective model when
it is listed. Inheritance remains implicit: no Follow Agent action is exposed,
and displaying an inherited model does not create an override. Selecting that
concrete model explicitly pins it to the destination conversation.
Conversation thinking choices use the destination session projection and the configured model catalog for drafts. See [session thinking levels](../tasks/session-thinking-level.md).
For [GPT chat models](../tasks/gpt-responses-routing.md), use Responses for every model ID starting with `gpt` on OpenAI-compatible routes, ignoring case and surrounding whitespace. Apply this to new and existing accounts, extension catalogs, agent model files and model-specific validation probes. Keep the provider default and the other models on their configured protocols.
For [GPT-6.2 and GPT-6.3 Astra](../tasks/astra-qwen-thinking.md), new and upgraded OpenAI-compatible providers must expose the same Responses thinking levels without a stale Chat Completions effort overriding the selection. Qwen4-Max on supported custom providers must retain its OpenAI transport and send its selected native effort, including when switching from Ultra to off.

See [Conversation model selection](../../reference/acp-chat.md#conversation-model-selection).

Coordinator-owned OpenClaw config mutations, including model-switch retries after a confirmed publication rollback, and their `config.get`/`config.set` transaction contract are documented in `harness/reference/openclaw-config-delivery.md`.

Overlapping configuration readers share the pending read until a mutation or secrets reload enters the queue. During a Gateway stall they observe the same timeout. In issue reports, the duration of a `channels.status` RPC measures time from dispatch to success or failure. A separate log entry identifies when a failed liveness check triggers a guarded restart of a ClawX-owned Gateway.

Allowed flow:
Renderer page/component -> `src/lib/host-api.ts` or `src/lib/api-client.ts` -> Electron Main typed host service or IPC handler -> Main-owned OpenClaw Gateway WebSocket -> runtime result -> store/UI.

Renderer code must not own transport selection, direct IPC channels, direct Gateway HTTP calls, retry policy, or protocol fallback.

Renderer code must not create direct Gateway WebSocket connections. Gateway frame diagnostics must be emitted by Main-process Gateway logging.

Startup recovery must distinguish Gateway state-ownership contention from configuration
or schema failures. An ownership failure cannot be repaired by running Doctor against
the same occupied state. Stopping or superseding startup fences recovery, including
Doctor preparation and completion, without killing an in-flight migration. Windows offline repairs use the embedded Node launcher so Doctor can retire its SQLite staging files before the Gateway retries. See
`harness/specs/tasks/fix-upgrade-state-ownership-recovery.md` and
`harness/specs/rules/gateway-readiness-policy.md`.

Agent startup admission is Main-owned: pending and failed `/readyz` refusals must not be reported ready, and model-switch config/auth writes are rejected during preparation. Only an explicitly superseded model publication permits one delayed, connection-fenced recovery restart of a ClawX-owned Gateway, with no other Agent pending; slow upgrade migrations and external Gateways are never restarted by this path. Valid older readiness responses and offline model configuration remain compatible. See `harness/specs/rules/gateway-readiness-policy.md` and task `fix-agent-startup-admission-race`.

Typed generic Gateway RPC requests are validated by `electron/services/gateway-api.ts` and delegated directly to `GatewayManager.rpc`, including an optional positive finite timeout. This path has no Renderer Chat history/send specialization, polling queue, coalescing, or backpressure layer. ACP `session/load`, `session/prompt`, and `session/cancel` own ordinary Chat history and composer behavior independently.

Channel/plugin migration behavior is also part of this scenario when ClawX rewrites OpenClaw config before Gateway launch. Upgrades must preserve single-owner channel registration for migrated plugin-backed channels such as Feishu/Lark. A desktop Chat session has no channel account context; a bundled WeCom business tool may fall back only when exactly one WeCom account is configured and must reject an ambiguous multi-account selection.

Windows upgrade validation must use matching old/new runtime dependencies and isolated application/state directories. Retain old conversation and tool history, credentials, agents, workspaces and the pre-migration snapshot across restart and new activity. Record real readiness timings and distinguish unit coverage from runtime and installer coverage. The local 0.6.1 validation results and remaining limitations are recorded in `harness/reference/local-061-upgrade-validation.md`.

Agent roster upgrades also preserve effective workspace locations before retiring legacy defaults. The unique marked default Agent's channel fallback, heartbeat, system, auth-inheritance, fixed-store and talk responsibilities follow the pinned Doctor rules without overriding explicit owners or disabled settings. Current Agent CRUD, UI snapshots and workspace bootstrap/identity maintenance share the runtime's workspace resolver; already-current rosters must not regain inferred legacy ownership. Offline session renames keep the canonical SQLite entry and indexed label/timestamp synchronized transactionally. See `harness/specs/tasks/fix-061-upgrade-workspace-consistency.md`, `harness/specs/rules/openclaw-upgrade-persistence.md` and the follow-up section in `harness/reference/local-061-upgrade-validation.md` for validation and remaining compatibility boundaries.

On Windows, compare the packaged Gateway with and without its startup cache. Check authenticated RPCs, plugin registration and cache lifetime through readiness. Exercise the original-file fallback and repeat session reads after idle workers retire. See [Windows Gateway startup](../../reference/windows-gateway-startup.md).

Restart performance investigations must distinguish complete app launches from in-app Gateway restarts and separate the old process's stop duration from new-process readiness. Windows process-identity probes, stale ownership records and repeated configuration validation can dominate the runtime bootstrap. Controlled profiling evidence and the boundaries of safe stale-owner optimization are recorded in `harness/reference/windows-gateway-restart-latency.md`.

Owned Gateway restarts must request the runtime's actual graceful shutdown handler
over the private utility-process channel and wait for exit before replacement.
Keep a bounded fallback and leave external ownership handling unchanged. Startup
may fast-path definitely dead owners and reuse safe machine-state webhook
completion, while retaining PID-reuse checks and restored-config migration guards.

ClawX's prelaunch config sanitizer also owns desktop tool policy. It must keep `web_search` in both the agent-level and Gateway-level deny lists without replacing existing deny entries or disabling managed browser automation and `web_fetch`. It must also deny the agent-facing `gateway`, `nodes`, `create_goal`, `get_goal`, and `update_goal` tools at both layers while preserving application-owned Gateway RPCs. Messaging, session orchestration, and agent discovery tools remain available unless another explicit policy denies them.

ClawX disables memory-core dreaming during prelaunch config synchronization while preserving memory search and existing memory data. Main excludes system-owned heartbeat and managed dreaming jobs from the user scheduled-task list before repairs and projection; same-name user jobs remain visible. Heartbeat execution is not disabled. See `harness/specs/rules/clawx-system-automations.md`.

Scheduled-task history is Main-owned backend data. Current OpenClaw versions must be queried through the Gateway `cron.runs` RPC; direct run-log file reads are allowed only as a compatibility fallback for older file-backed runtimes. When a run's bounded summary ends with OpenClaw's truncation ellipsis, Main may recover the complete final assistant reply from the run transcript identified by that `cron.runs` entry, but only when the transcript reply is longer and shares the entire summary prefix. When a cron base session has no ACP replay, Renderer may project that typed host result into a generation-scoped, in-memory historical ACP timeline, but must not replace or duplicate non-empty ACP replay.

Scheduled-task upgrade continuity is a backend contract. Main prepares verified snapshot evidence; the managed Gateway restores eligible legacy inference bindings through native authorization and conditional updates after credential projection and before scheduled dispatch. Trusted extension evidence can continue an expected previous binding after temporary credential cleanup only for the same encrypted login session and credential. Auth synchronization preserves authorization lifetimes for unchanged credentials and retains revocation semantics. See `harness/specs/tasks/preserve-cron-inference-on-upgrade.md` and `harness/reference/cron-inference-upgrade.md` for boundaries and validation evidence.

The active cron store identifies which legacy jobs belong to the scheduler. For a verified Windows launcher, the managed Gateway supervises the worker through completion or its deadline, including a custom deadline inherited from the old job. See [the scheduled worker upgrade tests](../tasks/preserve-scheduled-exec-upgrade.md).

A scheduled Windows launcher can finish within the stored 60-second limit while its worker continues under supervision. Exercise the actual scheduler with a worker that outlives the launch deadline and verify the saved job definition. See [the scheduled worker acceptance test](../tasks/retain-scheduled-worker-after-launch.md).

An isolated scheduled agent can explicitly await a Windows host command and its descendants in the approved working directory. Use the [scheduled Windows worker task](../tasks/await-scheduled-windows-workers.md) to check foreground completion and cancellation.

A scheduled skill can start a worker indirectly from its Python entry point. Verify that the launcher exits within the saved task deadline and that the Gateway waits for its native Windows Job before reporting completion. See [the scheduled skill worker task](../tasks/supervise-scheduled-skill-workers.md).

The local HTML Preview privileged bridge is also Main-owned: Renderer may load a validated local HTML file or open that current file externally through the typed Host API. The guest is an implementation detail of the existing `preview` tab; there is no `web-browser` artifact tab or general address navigation. The durable guest contract is `harness/reference/web-browser.md`.

Electron communication fixtures wait for Main initialization before replacing IPC handlers, explicitly model ACP session loading for provider-free composer flows, and retain production service transformations under test. Restart catalogs recover after their transient incomplete snapshot. See [E2E parallelism](../../reference/e2e-parallelism.md) and [full-suite repair](../tasks/stabilize-openclaw-upgrade-e2e.md) for fixture boundaries, failure diagnostics and validation evidence.

Local Computer Use is also Main-owned and defaults off. Its Developer Mode-gated sidebar page retains typed host-api management for persistent opt-in and read-only macOS permission status. Only an explicit enabled permission action may prompt; startup and activation never prompt. Main retains `EmbeddedCuaDriverHost`, native SDK/ASAR loading, serialized lifecycle changes, and embedded daemon supervision. It atomically publishes the private `{ v: 2, generation, driverVersion, binaryPath, socketPath }` descriptor at `CLAWX_CUA_CONNECTION_FILE`; disabling stops the daemon and removes the descriptor, without plugin-policy reconciliation. Model operations use existing OpenClaw `exec` with the descriptor's absolute bundled binary and explicit socket, and image-capable `read` for workspace-scoped screenshot files. There is no custom `computer` tool, OpenClaw plugin, MCP proxy, CLI action wrapper, node host, pairing, or `node.invoke`. Native window/AX/menu/verification and other pinned CLI capabilities are available on supported hosts, alongside primary-display capture/input, rather than a ClawX action subset. See `harness/specs/tasks/cua-037-upgrade.md` for current upgrade acceptance; the earlier `cua-driver-cli` task superseded MCP requirements and retains historical 0.21.0 evidence.

CUA SDK, native driver, and official Skill are pinned together to 0.37.0, tag `cua-driver-rs-v0.37.0`, commit `2d2f99228d4d2508dc6fcc84c176b296e146714a`. Main daemon options and macOS/Windows Gateway CLI child environments both set `CUA_DRIVER_RS_TELEMETRY_ENABLED=false`; the SDK allowlist supports this since 0.22.0. Preserve the Windows console-to-GUI PE patch: upstream telemetry still uses `cmd /c ver`, so the upgrade is not an automatic no-window fix. The old 0.21.0 constructor rejection is superseded history; real constructor acceptance and rebuilt Windows behavior require separate validation.

The bundled `computer-use` Skill retains `/computer-use`, with MIT-licensed offline documents and a short ClawX entrypoint. ClawX owns the entire same-name installation under `harness/specs/tasks/managed-computer-use-skill.md`: every startup compares paths/content with the current bundle, replaces differences including user edits and extra files/directories, and skips matching content without historical installation hashes. Fresh and replacement installs stage the complete bundle outside discovery and retain publication rollback/cleanup. Replace a target symlink itself without following or deleting its external referent. Custom variants must use another name; other-named Skills and settings remain untouched. Official CUA 0.37.0 bytes and provenance/license verification are unchanged. The four-locale Skill E2E seeds local edits/extras and a separate custom Skill only in isolated test homes, then checks full restoration, extra removal, custom-Skill preservation and selection. Selection neither enables the service nor grants permissions. CLI workflows require explicit named sessions, result-aware verification despite zero-exit errors, fresh image files, and rediscovery after generation changes without blind input replay. The pinned `cli-explicit` source path differs from upstream's broad disposable-CLI wording; source and synthetic tests do not prove live session continuity or browser cleanup. Shell approvals, sandbox/read restrictions, and image settings remain unchanged: Skill guidance is not a hard sandbox, global action lock, or native cancellation guarantee. See `harness/reference/computer-use.md` and `harness/reference/computer-use-skill.md` for lifecycle, image privacy, provenance, distribution, and validation limits.

Gateway session-catalog subscription, normalization, ordered list/event replay, attention transitions, and reconnect recovery are documented in `harness/reference/sidebar-session-attention.md`. The first prompt sent to a newly created non-default Agent must title its `agent:<id>:main` conversation; synthetic transport display names such as `ACP` must not replace that label, and transcript-summary hydration must restore it after reload. Deleting an Agent is also a session-catalog lifecycle boundary: after Main confirms the destructive config/filesystem operation, Renderer must immediately forget every canonical `agent:<deletedId>:` row, retain an in-memory tombstone that blocks stale list rows and delayed events, and repair selection without waiting for a Gateway restart. An authoritative Agent snapshot containing the same ID clears the tombstone to support recreation, but an Agent-list request that predates a confirmed mutation must not publish or reconcile afterward. An already-absent session index or entry is an idempotent conversation-delete success, while malformed indexes and unsafe transcript paths remain failures. Electron test-process isolation and global-resource scheduling are documented in `harness/reference/e2e-parallelism.md`.

Native subagent sidebar hiding is presentation-only. An exact four-part `agent:<agentId>:subagent:<childId>` row stays in the shared Gateway catalog for exact-key attention, run status, routing, workspace cleanup, and exact non-cascading deletion, but it is excluded from sidebar groups and every implicit fallback candidate set. Main queries bounded ACP `session/list` through the typed Host API; ACP `session/list` is the sole lineage membership and title authority for the selected session's direct family, while a completed structured `sessions_spawn` result is only an invalidation signal. Latest exact-key Gateway catalog presence gates current child visibility and actionability plus direct-parent return-target availability. Presence never creates lineage membership or titles. For available children, Gateway `status` and `hasActiveRun` remain the sole run-state authority through the shared run projection, with exact-key `observedBusy` only as the existing unknown-state fallback and explicit terminal state overriding that fallback. ACP prompt and local sending state are not child run-status authorities. Ordinary Chat remains ACP-owned: a loaded ACP session may retain a passive Main-owned `sessions.messages` subscription so a later no-pending `announce:v1` run for that exact session can be emitted as recorded ACP updates. The adapter subscribes before fetching replay and buffers exact-session Chat and Agent events until its replay baseline is established. The same bridge may carry an ordinary no-pending run only for the exact loaded canonical native subagent, whose `sessions_spawn` run was started outside the ACP connection; it carries assistant, commentary thought, and tool lifecycle updates while preserving replay-seeded cumulative text baselines across tool boundaries. Renderer and Main do not read Gateway history or transcript text as an alternate Chat transport.

Gateway WebSocket heartbeat misses are diagnostic availability signals only and must never directly interrupt the socket or process. A pong, any incoming Gateway frame, or a successful Gateway RPC is trusted liveness evidence and resets the 180 seconds silence deadline. After one uninterrupted deadline, Main runs exactly one 5000ms `system-presence` verification. A successful probe records liveness and cancels recovery. A failed probe may request guarded restart only for a ClawX-owned process; for an externally managed Gateway, Main may reconnect its own transport and expose unavailable diagnostics but never stop, shut down, or restart the Gateway automatically. This path does not track chat, tool, cron, or other workloads. Process exit, ordinary socket close, code 1012, and explicit user restart retain their separate lifecycle behavior.

OpenClaw 2026.10.10 baseline, channel version and offline recovery contracts are documented in `harness/reference/openclaw-2026-10-10-upgrade.md`.

On the supported DeepSeek V4.1 Flash Chat Completions route, the session's effective choice determines the outbound DeepSeek toggle on every turn. Switching from max to off also clears the outgoing effort and replayed reasoning content. Provider migration and login projections operate only on the models in the active account.

Extension runtime restoration is a Main-owned startup boundary. `GatewayManager.registerStartupPreparation` admits all registered participants with read-only checks after snapshot/config preparation, then awaits their writes before collecting the launch environment and spawning a managed Gateway. Pending native migration uses the bounded Doctor recovery path and is rechecked after every repair outcome. Cancellation or ordinary projection failure must prevent that launch and any unconditional post-start credential synchronization. Existing external/owned process attachment does not run offline projections. Extensions own their session queues, sign-in rules and plugin configuration. See `harness/specs/tasks/fix-extension-runtime-migration-order.md` and `harness/reference/extension-windows-upgrade-validation-20261109.md` for both Windows upgrade routes and the explicit real-authentication exclusion.

An upgrade from a configuration with no outbound attachment limit must preserve delivery of supported files on WeCom, DingTalk, Feishu and Weixin. Exercise the runtime limit used before connector upload as well as explicit limits and unknown channels. See [outbound media upgrade](../tasks/outbound-media-upgrade.md).
