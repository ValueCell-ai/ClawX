# ClawX Architecture

For installation and everyday tasks, see the [user guide](features.md). For data migration and rollback, see [Upgrade and recovery](upgrade.md).

The React renderer calls the shared Host API. Electron Main owns the transport, Gateway supervision, and the local ACP child process.

### Configuration and tools

When Gateway is running, Main reads the configuration and hash with `config.get` and writes changes with `config.set`. Concurrent reads share a request and timeout. If Gateway confirms a rollback after a file identity conflict, ClawX rereads the configuration and retries once. While Gateway is stopped or starting, Main updates the resolved JSON5 file under a shared lock. Credentials reload through `secrets.reload`. Changes to the launch environment, such as proxy settings, require a restart.

To delete an assistant while Gateway is running, Main calls `agents.delete` before removing ClawX-managed data and workspaces. If the call fails, Main leaves the configuration intact. Offline deletion is available while Gateway is stopped. Both paths preserve external and shared workspaces.

Agent and Gateway policies disable `web_search`, including Moonshot (Kimi) search. Managed browser automation and `web_fetch` remain available.

ClawX also disables `gateway`, `nodes`, `create_goal`, `get_goal`, and `update_goal` for agents at both policy layers. Application-owned Gateway RPCs remain available, as do messaging, session orchestration, and agent discovery tools.

### Chat and reconnection

Chat uses an ACP stdio bridge owned by Electron Main. Main passes the same app-managed Gateway token to this local child through its private process environment, so ACP history replay remains authenticated when the runtime configuration reloads. If guarded Gateway recovery interrupts an accepted main-session run, the patched OpenClaw runtime starts a distinct recovery run carrying the directly interrupted run id as explicit lineage. Chat and agent events preserve that lineage; the reconnecting ACP bridge adopts each new run for its pending prompt, resets per-run stream cursors, and subscribes to session-scoped tool events. If a later restart loses process-local terminal delivery after the response was persisted, ACP passes the current run id and session key to `agent.wait`; Gateway settles only when the durable lifecycle owner matches that run. The renderer remains unaware of Gateway runtime identity and continues to receive typed host events for one in-memory ACP timeline. The Gateway remains responsible for non-Chat capabilities such as providers, models, skills, workspace, settings, diagnostics, and media configuration.

While conversations are running, ClawX supplements live status events with a shared Gateway session-list check every ten seconds to recover missed or stale completion notifications. Checks stop when all known runs are idle or the Gateway is unavailable. A failed check never marks a run complete.

After a restart, an accepted prompt has an eight-minute recovery window calculated by Main. An unacknowledged send has a five-second deadline. A new message can wait up to 60 seconds for ACP to reconnect. The user can cancel the wait. Failures include a sanitized reason and protocol code. See [ACP chat and replay](../../harness/reference/acp-chat.md).

### ACP Semantic Authority

ACP is the preferred semantic authority for every Chat meaning and context that it exposes. This includes session identity and routing where applicable, workspace and execution `cwd`, prompt and timeline state, and standard resource or attachment semantics. When ACP provides a value or event, Main and Renderer must use it rather than replace it with a Gateway snapshot, transcript inference, local configuration, or a parallel projection.

A bypass is allowed only when upstream ACP has no equivalent. Such a compatibility path must be narrow, bounded, session- and generation-scoped, and documented with its rationale, source of truth, limits, reconciliation behavior, and removal condition in the relevant Harness reference or rule. It must not silently become a competing authority.

Patched OpenClaw performs prompt-pressure recovery before provider submission. When aggregate tool-result text exceeds the reserve-adjusted prompt budget, it derives one truncation target from the measured overflow plus a safety buffer and reuses that target across mid-turn, pre-prompt, and post-compaction recovery. Older tool output is reduced first while each tool call/result pair and a bounded representation of the newest results remain present. A compaction response that reports no real conversation messages does not discard measured transcript or rendered-prompt pressure. Failed structured compaction events keep their trigger source separate from an optional stable reason code and a plain-text reason trimmed to 500 characters before ACP records it.

### ACP History Authority and Bounded Transcript Supplements

ACP `session/load` replay is the primary authority for Chat history. ClawX does not persist a second ACP ledger, reduced timeline, replay cache, or reconstructed tool history. If OpenClaw's structured ACP event ledger is unavailable, its ACP adapter reconstructs persisted transcript `toolCall` and `toolResult` records as native tool updates in transcript order, preserving text-tool-text boundaries; ClawX does not infer those records itself. Some OpenClaw capabilities do not yet have fully corresponding ACP implementations; for example, assistant media may be omitted from ACP and Gateway processing may remove assistant `MEDIA:` directives from the visible live reply. ClawX therefore keeps only bounded, marked, memory-only compatibility supplements:

#### Settled-turn replay hydration

While an ACP prompt is running, `session/update` notifications continue to update the visible timeline immediately. Renderer awaits the typed `session/prompt` call and, only after it returns success, immediately issues one same-session `session/load`; there is no fixed sleep between the two operations. Hydration starts only if the same session, generation, workspace, and Renderer load request are still current. Main serializes loads on the shared ACP connection, allocates the next routing generation, buffers replay notifications until the upstream `session/load` finishes, and returns the raw batch with that result.

Renderer keeps the settled live timeline committed while this load is in flight and does not expose a blank loading state. It also buffers next-generation events that arrive during the IPC handoff. A successful non-empty batch is filtered to the returned session and generation, reduced from an empty ACP timeline through the ordinary reducer, and committed together with its generation in one state update. Pending attachments are resolved again under that generation, the live turn timing is remapped to the replayed user-message identity, and replay image evidence supersedes stale in-flight projections. Failed, thrown, stale, or superseded hydration never replaces live content. A successful empty or resumed-active-prompt result preserves visible items but still adopts the generation already committed by Main so later events are not discarded.

The successful `session/prompt` completion is the causal settlement barrier. An unconditional delay would add latency, keep sending state active longer, and enlarge the window in which navigation or another load supersedes hydration without proving that upstream persistence is ready. If a future upstream implementation is shown to return success before replay is durable, the appropriate mitigation is a bounded, condition-based retry for an empty or missing-current-turn replay under the same identity guards, not a fixed delay. The separate 1500 ms retry below applies only to bounded transcript compatibility supplements; it is not part of ACP replay hydration.

- Asynchronous image-generation completions may be restored only when the same session has proven `image_generate` context and the completion evidence is trusted or approved transcript evidence.
- General attachments may be recovered from canonical persisted assistant `__openclaw.media` facts or explicit line-leading assistant `MEDIA:` directives. This recovers attachment references and declared metadata, not the surrounding assistant message.
- Main may add metadata-only whole-turn timing from bounded transcript JSONL records because ACP replay does not provide the original event timestamps. It can annotate only an already restored ACP turn.
- If a cron session has completely empty ACP replay, Main's typed cron-history API may provide the scheduled prompt and completion summary. When an identified run summary contains OpenClaw's truncation marker, Main may recover the final assistant text from that run's transcript only when the transcript is longer and shares the complete persisted summary prefix.

Historical reads are bounded to the newest 1000 transcript messages. A successful live prompt performs one immediate read and one retry after 1500 ms. Every supplement is scoped to the exact session, ACP generation, operation, and live user turn where applicable; stale, missing, duplicate, or ambiguous matches are discarded. These paths must not reconstruct ordinary assistant messages, thoughts, tools, plans, permissions, file activity, missing turns, or a parallel Chat history, and Main must not manufacture native ACP events from transcript evidence. Standard ACP resources remain preferred, and these compatibility exceptions should be removed when upstream emits equivalent content.

An unfinished ACP response continues streaming when you open another conversation or page. Returning before it finishes restores the latest in-memory timeline and continues the live response. Once it finishes, normal ACP history replay remains the source of truth.

ACP assistant turns show whole-turn duration. Live timing follows the client-observed prompt lifecycle and survives in-app navigation. Historical timing is derived in Electron Main from bounded OpenClaw transcript timestamps and only annotates a turn already restored by ACP replay.

ACP Chat renders standard ACP resources as attachments. User-selected images appear as thumbnails with a filename hover overlay, while other available attachment cards show the filename and a muted, truncating source path. When the current OpenClaw ACP adapter omits assistant media, canonical persisted OpenClaw media facts and explicit assistant `MEDIA:` directives can also be recovered as attachment cards without displaying transcript-only metadata.

Existing local file references, including paths outside the active workspace, are revalidated in Electron Main for the exact session and generation before every preview or open. Previewable local attachments produced by the AI, including `.docx` and `.pptx` files within the 20 MB inline-preview limit, keep their primary read-only in-app preview action and provide a secondary menu for opening with compatible applications or revealing the file in Finder, File Explorer, or the system file manager. For local HTML attachments, that menu starts with an action that opens the file in the right-side Preview tab.

The same Office limitations apply here: `.doc` and `.ppt` remain system-open formats, DOCX pagination may differ from Microsoft Word, and PPTX animations, transitions, and media playback are unsupported. Compatible-application discovery is available only on macOS and Windows and silently degrades to reveal-only behavior on Linux or when discovery fails. Other local files, including Office files larger than 20 MB, open in the system application after a user click. User-selected folder attachments remain available after send and open in the system file manager; ClawX does not read or preview their contents. Remote HTTP and HTTPS attachments open externally after a user click. Bare or inline prose paths without canonical media facts are not treated as attachments.

ACP Chat can also display generated image previews when image-generation media is delivered by the runtime as trusted structured media. Trusted OpenClaw internal-UI deliveries and task-correlated final replies preserve the original user-facing completion text, including text-only failure explanations, rather than replacing it with a generic image caption. During historical OpenClaw replay, assistant image `MEDIA:` markers are promoted to the inline image experience only when they follow a recorded image-generation task start for that session. ClawX loads previews through host media handling in Electron Main, not arbitrary renderer filesystem access. Standard ACP image and resource content remains the preferred path and renders directly.

### ACP File Activity Semantics

- File activity is projected from successful, completed OpenClaw `write`, `edit`, and `apply_patch` calls. Tool recognition follows the official OpenClaw Chat UI; filtering to completed calls is specific to ClawX.
- Created and modified activity rows use the same file-card shell and **Open with** menu as previewable assistant attachments while retaining their status and optional `+/-` summary. For HTML files, the first menu item opens the file in the right-side **Preview** tab. Deleted rows keep only the **Changes** action. Every application-list, selected-application, and reveal request is independently revalidated in Electron Main from the workspace root and relative path. Tool-derived paths never become attachments or expose canonical native paths to the renderer.
- A `write` is shown as the tool declares it: a creation with an all-added diff, even if the path may already exist.
- **Changes** is a chronological, session-level record of tool-declared activity. It is not Git output or a verified diff against a source baseline.
- For each file, Changes renders at most one diff editor per assistant turn. Sequential fragments are composed when safe; independent fragments share one concatenated editor without claiming a complete-file baseline.
- Side effects made by shell commands, scripts, users, or IDEs are not detected.
- A full ACP replay can restore recorded file activity. If replay is incomplete, ClawX does not infer missing activity through fallback behavior.

```
┌──────────────────────────────────────────────────────────────────┐
│                        ClawX Desktop App                         │
│                                                                  │
│  ┌────────────────────────────────────────────────────────────┐  │
│  │              Electron Main Process                         │  │
│  │  • Window and application lifecycle management              │  │
│  │  • Gateway process supervision                              │  │
│  │  • System integration (tray, notifications, keychain)       │  │
│  │  • Auto-update orchestration                                │  │
│  └────────────────────────────────────────────────────────────┘  │
└──────────────────────────────┬───────────────────────────────────┘
                               │
                               │ IPC (authoritative control plane)
                               ▼
┌──────────────────────────────────────────────────────────────────┐
│              React Renderer Process                               │
│  • Modern component-based UI (React 19)                           │
│  • State management with Zustand                                  │
│  • Unified host-api/api-client calls                              │
│  • Markdown assistant replies, literal user input                 │
└──────────────────────────────┬───────────────────────────────────┘
                               │
                               │ Typed IPC requests
                               ▼
┌──────────────────────────────────────────────────────────────────┐
│                Main Host Services and Gateway Manager             │
│  • host:invoke typed service dispatcher                            │
│  • Settings, files, sessions, skills, providers, diagnostics      │
│  • Main-owned Gateway WebSocket and process supervision            │
└──────────────────────────────┬───────────────────────────────────┘
                               │
                               │ Main-owned WebSocket
                               ▼
┌──────────────────────────────────────────────────────────────────┐
│                     OpenClaw Gateway                              │
│  • AI agent runtime and orchestration                              │
│  • Message channel management                                     │
│  • Skill/plugin execution environment                             │
│  • Provider abstraction layer                                     │
└──────────────────────────────────────────────────────────────────┘
```

### Design Principles

- **Process Isolation**: The AI runtime operates in a separate process, keeping the UI responsive even during heavy computation.
- **Single Entry for Frontend Calls**: Renderer requests go through `host-api` / `api-client`; protocol details are hidden behind a stable interface.
- **Main-Process Transport Ownership**: Electron Main owns the ACP Chat stdio bridge and Gateway transports; the renderer talks to Main over typed IPC.
- **Extension IPC Contributions**: Main-process extensions contribute host-api actions through the typed IPC registry instead of HTTP routes.
- **Graceful Recovery**: Built-in reconnect, timeout, and backoff logic handles transient failures automatically.
- **Secure Storage**: API keys and sensitive data use the operating system's native secure storage mechanisms.
- **CORS-Safe by Design**: The renderer does not call local Gateway or Host API HTTP endpoints directly.

### Gateway Liveness Recovery

Gateway liveness is decided in Electron Main. WebSocket pong frames are useful transport evidence. On ordinary transport loss, Main first follows its existing Gateway WebSocket reconnect path. ClawX uses a three-minute no-liveness deadline, then verifies the core RPC router with `system-presence` before replacing a process it owns.

| Design point | Handling | Purpose |
| --- | --- | --- |
| Treat pong, any incoming Gateway frame, and every successful RPC as liveness* | Refresh `lastAliveAt` and cancel a stale deadline callback | Large AI operations, such as skill or tool calls, can delay pongs while the connection is serving real traffic; avoid treating that delay as a dead Gateway |
| Use one three-minute silence deadline | Before 180 seconds, record missed pongs only; do not alter the socket or process | Bound automatic recovery while preventing pong-only restarts |
| Verify the control plane at the deadline | Call `system-presence` RPC once with a 5-second timeout to confirm Gateway state from the control plane rather than a pure WebSocket signal; success resumes normal monitoring | Distinguish a silent event stream from a Gateway that cannot serve a core read RPC |
| Restart only an unavailable ClawX-owned process | A failed deadline probe requests the guarded Gateway restart path | Recover a genuinely unresponsive local child process |
| Never automatically stop an external Gateway | Prefer replacing/reconnecting only ClawX's WebSocket and report unavailable diagnostics | Avoid issuing shutdown to a process ClawX does not own |
| Keep authoritative lifecycle paths separate | Preserve existing WebSocket-close reconnect, code-1012 reload recovery, process-exit recovery, and manual restart | Prevent duplicate or competing stop/start operations |
| Do not track active workloads in this path | Apply the same deadline regardless of chat, tool, or cron activity | Keep liveness recovery focused on false restart prevention and process ownership |

> * This liveness-evidence design was inspired by [LobsterAI](https://github.com/netease-youdao/lobsterai).

### Process Model and Gateway Troubleshooting

- ClawX is an Electron app, so **one app instance normally appears as multiple OS processes** (main/renderer/zygote/utility). This is expected.
- Single-instance protection uses Electron's lock plus a local process-file lock fallback, preventing duplicate app launches in environments where desktop IPC or the session bus is unstable.
- During rolling upgrades, mixed old and new app versions can still have asymmetric protection behavior. For best reliability, upgrade all desktop clients to the same version.
- The OpenClaw Gateway listener should still be **single-owner**: only one process should listen on `127.0.0.1:18789`.
- Gateway readiness is based on OpenClaw core signals such as `system-presence`, `health`, and `status`. Memory or channel failures are shown as capability degradation rather than global Gateway failure.
- To verify the active listener:
  - macOS/Linux: `lsof -nP -iTCP:18789 -sTCP:LISTEN`
  - Windows (PowerShell): `Get-NetTCPConnection -LocalPort 18789 -State Listen`
- Clicking the window close button (`X`) hides ClawX to the tray; it does not fully quit the app. Use **Quit ClawX** in the tray menu for a complete shutdown.

### Model compatibility

On OpenAI-compatible providers, ClawX uses the Responses API for chat model IDs starting with `gpt` (case-insensitive), even when the provider defaults to Chat Completions. Your endpoint must support `/responses`. Other models keep their configured protocol. Both `gpt-6.2-astra` and `gpt-6.3-astra` offer thinking levels from low through max.

On supported OpenAI-compatible routes, `qwen4-max` offers Off, Low, High (default) and Extra high. OpenClaw's Ultra mode uses the model's highest effort, `xhigh`.

For supported DeepSeek V4.1 Flash routes (including the `-1017` model), **Off** explicitly disables thinking on the request. Ordinary enabled levels send `high`, while `xhigh` and `max` send `max`.

### Computer operation

Electron Main retains `EmbeddedCuaDriverHost`, native SDK loading, permission checks, and daemon supervision. `CLAWX_CUA_CONNECTION_FILE` identifies a private descriptor `{ v: 2, generation, driverVersion, binaryPath, socketPath }`. Existing OpenClaw `exec` invokes that absolute bundled binary with the explicit socket, and `read` supplies screenshot images to the model. No custom plugin, MCP proxy, node host, pairing, or runtime download is involved.

ClawX bundles CUA SDK and Driver **0.37.0**. On macOS and Windows, it disables CUA product telemetry with `CUA_DRIVER_RS_TELEMETRY_ENABLED=false` in both Main's embedded daemon options and Gateway-launched CLI environments. The SDK allowlist supports this override since 0.22.0, superseding the 0.21.0 CLI-only workaround. This does not change system-wide environment variables, standalone CUA settings, or ClawX's own telemetry preference.

The Windows console-to-GUI PE patch remains in place alongside telemetry suppression. The new SDK suppresses console allocation for its embedded daemon, but that alone does not validate every CLI child-process path. Rebuilt Windows startup, CLI output, and flash behavior still require native validation. See [validation history and limits](../../harness/reference/computer-use-cli-validation.md).

CUA initializes independently of Gateway. Main publishes connection information after the SDK's readiness handshake, with an 8-second startup budget and a 2-second shutdown budget. Quitting cancels an in-flight native start. Computer operation shows live driver status below the switch and macOS permissions separately. While the driver is running, the task shortcut inserts `/computer-use` if available, preserving the draft without sending it. **Retry startup** appears after a failed start or unexpected exit.

Agents invoke the bundled native CUA CLI through OpenClaw's existing `exec` tool, then view screenshot files through its image-capable `read` tool. There is no ClawX `computer` tool, OpenClaw plugin, or MCP proxy in this path. The pinned CLI's full native capabilities are available on supported platforms, including windows, accessibility elements (AX), menus, browser operations, and `verify_state`, rather than a ClawX-defined action subset. Primary-display screenshots, pointer, click, drag, scroll, text, key, and bounded wait operations remain available. Individual commands still depend on platform, application, and OS permissions.

The bundled **computer-use** Skill retains the `/computer-use` picker command and is based on the [official Skill accompanying CUA 0.37.0](https://github.com/trycua/cua/tree/2d2f99228d4d2508dc6fcc84c176b296e146714a/libs/cua-driver/rust/Skills/cua-driver), from tag `cua-driver-rs-v0.37.0`, commit `2d2f99228d4d2508dc6fcc84c176b296e146714a`, not upstream's moving `main`. Its MIT-licensed documents and license ship offline with a short ClawX-specific entrypoint for the Main-owned endpoint, permissions, sessions, and image handling. Guidance uses bounded `run_steps`/`run_script` workflows when appropriate and verifies results without replaying uncertain input. Recording is unavailable in this one-shot CLI integration because its stop/status controls require the owning persistent connection.

**ClawX manages the entire `~/.openclaw/skills/computer-use` directory.** On every startup, any differing same-name installation is replaced with the current bundle, including user edits and extra files or directories. Matching content is left untouched. Custom variants must use another Skill name and directory. Other-named Skills and settings, including the Computer Use enablement preference, remain unchanged. Replacement is staged with publication rollback. A same-name symlink is replaced without following or deleting its external target. This uses the current bundle comparison, not historical installation hashes, and does not change the official CUA 0.37.0 document bytes or provenance checks. Selecting the Skill neither enables the service nor grants OS permissions. See [Skill provenance and integration](../../harness/reference/computer-use-skill.md).

### Startup and shutdown

The packaged Windows app starts the Gateway from a cache verified at build time. If the cache is missing or damaged, ClawX loads the original modules. Database checks and migrations still run. See [Windows Gateway startup](../../harness/reference/windows-gateway-startup.md) for cache validation and deferred CLI completion checks.

Gateway cold-start readiness has a finite deadline that follows Gateway output: startup fails after 180 seconds without output, or after 10 minutes in total. If an owned process remains alive without serving the readiness challenge, Main reclaims it before scheduling recovery. A readiness timeout or state-ownership conflict does not trigger the Doctor repair. Ownership conflicts retain their diagnostic for troubleshooting. ClawX does not delete locks or terminate an unverified lock holder. Stopping startup prevents that attempt from launching Doctor or retrying. A migration already running is allowed to finish without restarting the Gateway.

When restarting its own Gateway, ClawX requests a graceful shutdown so the runtime can release database ownership before the next start. App quit also allows this cleanup to finish. An unresponsive process still has a bounded forced-stop fallback. Windows startup skips expensive process-identity queries for owners already confirmed dead and reuses completed webhook compatibility checks for absent channels. Restored channel settings still receive their required migration checks.

After connection, Agent database preparation can continue in the background. Model switching waits for readiness. Slow preparation is not interrupted, and failed preparation is not reported as ready. For the specific “prepared model runtime publication was superseded” startup race, ClawX may restart its own Gateway once after a delayed check, but never while another Agent is still preparing. ClawX preserves diagnostics for other failures and leaves externally managed Gateways running. Older Gateway compatibility, offline model configuration, migration handling, and upgrade backups are preserved.

Gateway startup also works when no scheduled-task migration evidence is needed. Optional unset launch values are omitted before creating the process, preventing the upgrade-time `Invalid value for env` failure. See the [diagnosis and validation](../../harness/reference/gateway-undefined-launch-env-20261111.md).

During app quit, session writes and queued starts are cancelled. ACP and the managed Gateway stop before extensions remove their temporary runtime credentials. Encrypted login state remains available for the next launch. All shutdown work shares the existing timeout.

### Database and plugin migration

On Windows, upgrade cleanup recognizes both drive-letter and network plugin paths left by older installations. Missing or bundled plugin paths are removed from legacy load lists. Existing external plugins and relative package references are retained.

When upgrading a 0.6.1 profile, Doctor keeps migrated channel accounts if ClawX can verify that the migration caused the configuration to shrink. An unexpected change to the file still goes through the usual recovery checks.

On Windows, SQLite snapshot and legacy-session import cleanup release the parent process's retained file identity handles before deleting temporary databases. This prevents Doctor's own handles from causing `EPERM` or `ENOTEMPTY` during upgrade checks and session migration. See the [local upgrade validation](../../harness/reference/windows-sqlite-upgrade-validation-20261109.md).

Doctor also recognizes the verified `2026.10.5`/schema-25 case where saving a provider before the first Gateway start left the deletion journal uninitialized. Recovery still requires the configured agent path, an unchanged original producer, a missing-journal receipt, no deletion record and verified backups.

Extensions preserve the snapshot, finish offline schema preparation, restore their configuration, then start the managed Gateway. If preparation fails or is cancelled, startup stops before credentials reach an older schema. See the [Windows extension upgrade report](../../harness/reference/extension-windows-upgrade-validation-20261109.md) for coverage and limitations.

### Messaging plugins and attachments

The official Discord, Feishu and WhatsApp dependencies match `2026.10.10`. WeCom moves to `2026.10.30` for the current configuration API. DingTalk stays at `0.8.26` and Weixin at `2.4.10`. Existing Feishu migration behavior remains unchanged.

Two channel plugins change providers with OpenClaw 2026.10.5, and ClawX migrates both before the first Gateway start. QQ Bot moves from `@openclaw/qqbot` to Tencent QQBot 2.0 (`@tencent-connect/openclaw-qqbot`, plugin id `openclaw-qqbot`). Its default account moves to the top level of `channels.qqbot`. Open DM access stays open, using the approval marker `openclaw:approval-disabled`. QQ Bot configs with approval, secret-file or group command policies are left for OpenClaw Doctor. Feishu moves from `@larksuite/openclaw-lark` to the official `@openclaw/feishu`, with the same app credentials. The official plugin provides 14 Feishu tools instead of 39: calendar, task, user OAuth, sheet and search tools are no longer available.

OpenClaw 2026.10 asks for consent to the capabilities of plugins that are not official installs. ClawX accepts them for the plugins it ships (DingTalk, WeCom, Feishu, QQ Bot and the OpenAI image relay) when they are enabled. After an OpenClaw upgrade, the new Gateway must reach readiness once. On the next launch, ClawX runs `openclaw plugins enable --accept-capabilities` for pending plugins in one batch before starting the Gateway. That launch can take longer. Later launches reuse the result until the plugin installation or OpenClaw version changes. ClawX never enables a plugin you turned off, and never accepts capabilities for plugins you installed yourself.

When the Gateway queues an outgoing attachment, it checks the account, channel and agent defaults in that order and uses the first configured size limit. If none is set, it allows 20 MiB for WeCom and DingTalk, 30 MiB for Feishu and 100 MiB for Weixin. Upgrades apply these defaults automatically. The connector still enforces its own upload limits for each file type.

### Scheduled tasks and Windows workers

Legacy scheduled tasks can recover their inference account from the verified pre-migration snapshot before scheduled dispatch, after ClawX or its extensions restore credentials. Recovery preserves task IDs, schedules, delivery settings and model inheritance, and requires the original account. Synchronizing unchanged credentials retains existing authorizations. Missing, ambiguous or changed accounts are reported instead of silently selecting another account. When a remote model disappears, tasks can use configured fallback models within the original provider and account. Explicit model locks and disabled fallback remain in force. See [scheduled-task migration and validation limits](../../harness/reference/cron-inference-upgrade.md).

When upgrading on Windows, ClawX recognizes scheduled scripts in the active cron store that start a background worker and return. ClawX runs the original command and waits for its Windows Job to finish. A custom timeout such as 600 seconds still applies to the worker. An old startup-only timeout becomes one hour when the full worker budget is unknown.

On Windows, an isolated scheduled agent can use `exec` with `awaitResults: true` to wait for a command and its workers, including commands run from a skill directory. The Gateway supervises the workers until they finish, the run is cancelled, or its deadline expires.

An isolated Windows task can run an installed skill's Python entry point by its absolute path (`skills/<skill>/scripts/<file>.py`) with no script arguments. If the script exits successfully within the saved timeout and leaves a worker in its Windows Job, the Gateway waits up to one more hour for that worker. A task configured for 60 seconds can also use an absolute Python launcher with `--start` and stage timeouts that include a stage longer than 60 seconds. Its worker can run for up to four hours.

Both forms run in the default working directory or the script directory. An exec timeout that repeats the saved task timeout covers startup. Other explicit exec limits, configured tool limits, and cancellation still apply.

### Attachment and history recovery

Main sends local files as references to their canonical paths. Images with stable paths use ACP resource links. Screenshots and other attachments without paths need protected temporary staging and inline image transport. Main can restore missing attachment cards for generated files confirmed by OpenClaw’s internal message delivery.

The ACP adapter restores offline completions from native history, filters internal continuations, background command notices and scheduled control prompts, and keeps tool boundaries without repeating whole-turn summaries. Timing and attachment recovery follow the same visibility rules. See [workspace and navigation](../../harness/reference/chat-workspace-and-navigation.md) and [internal control filtering](../../harness/reference/acp-internal-control-replay.md).
