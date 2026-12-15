
<p align="center">
  <img src="src/assets/logo.svg" width="128" height="128" alt="ClawX Logo" />
</p>

<h1 align="center">ClawX</h1>

<p align="center">
  <strong>The Desktop Interface for OpenClaw AI Agents</strong>
</p>

<p align="center">
  <a href="#why-clawx">Why ClawX</a> •
  <a href="#getting-started">Getting Started</a> •
  <a href="#architecture">Architecture</a> •
  <a href="#development">Development</a> •
  <a href="#contributing">Contributing</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-MacOS%20%7C%20Windows%20%7C%20Linux-blue" alt="Platform" />
  <img src="https://img.shields.io/badge/electron-40+-47848F?logo=electron" alt="Electron" />
  <img src="https://img.shields.io/badge/react-19-61DAFB?logo=react" alt="React" />
  <a href="https://discord.com/invite/84Kex3GGAh" target="_blank">
  <img src="https://img.shields.io/discord/1399603591471435907?logo=discord&labelColor=%20%235462eb&logoColor=%20%23f5f5f5&color=%20%235462eb" alt="chat on Discord" />
  </a>
  <img src="https://img.shields.io/github/downloads/ValueCell-ai/ClawX/total?color=%23027DEB" alt="Downloads" />
  <img src="https://img.shields.io/badge/license-MIT-green" alt="License" />
</p>

<p align="center">
  English | <a href="README.zh-CN.md">简体中文</a> | <a href="README.ja-JP.md">日本語</a> | <a href="README.ru-RU.md">Русский</a>
</p>

---

## Overview

**ClawX** bridges the gap between powerful AI agents and everyday users. Built on top of [OpenClaw](https://github.com/OpenClaw), it transforms command-line AI orchestration into an accessible, beautiful desktop experience - no terminal required.

Whether you're automating workflows, managing AI-powered channels, or scheduling intelligent tasks, ClawX provides the interface you need to harness AI agents effectively.

ClawX comes pre-configured with best-practice model providers and natively supports Windows as well as multi-language settings. OpenClaw sizes the compaction reserve itself; completed turns continue through the summary instead of being replayed verbatim after compaction. You can also fine-tune advanced configurations via **Settings -> Advanced -> Developer Mode**.

<p align="center"><strong style="font-size:1.1em; text-decoration: underline;">For a full enterprise edition, dedicated service support, or tailored deployment guidance for your business scenario, contact us at <a href="mailto:public@valuecell.ai">public@valuecell.ai</a>.</strong></p>

## Screenshots

<table>
  <tr>
    <td align="center"><img src="resources/screenshot/en/chat.png" alt="Chat"><br><em>Chat</em></td>
    <td align="center"><img src="resources/screenshot/en/cron.png" alt="Cron"><br><em>Scheduled tasks</em></td>
  </tr>
  <tr>
    <td align="center"><img src="resources/screenshot/en/skills.png" alt="Skills"><br><em>Skills</em></td>
    <td align="center"><img src="resources/screenshot/en/channels.png" alt="Channels"><br><em>Channels</em></td>
  </tr>
  <tr>
    <td align="center"><img src="resources/screenshot/en/models.png" alt="Models"><br><em>Models</em></td>
    <td align="center"><img src="resources/screenshot/en/settings.png" alt="Settings"><br><em>Settings</em></td>
  </tr>
</table>

## Why ClawX

Building AI agents shouldn't require mastering the command line. ClawX was designed with a simple philosophy: **powerful technology deserves an interface that respects your time.** ClawX is built directly upon the official **OpenClaw** core. Instead of requiring a separate installation, we embed the runtime within the application for a seamless, battery-included experience. We stay closely aligned with upstream OpenClaw so you can benefit from the latest official capabilities, stability improvements, and ecosystem compatibility.

| Challenge | ClawX Solution |
|-----------|----------------|
| Complex CLI setup | One-click installation and a single welcome screen |
| Configuration files | Visual settings with real-time validation |
| Process management | Automatic Gateway lifecycle management |
| App updates | Startup update checks with a prompt before downloading or installing |
| Multiple AI providers | Unified provider configuration panel |
| Skill/plugin installation | Local-first skill management with an optional extension-provided marketplace |

### Features

The task home uses soft neutral surfaces, a simple task heading, colored skill shortcuts, and a focused composer with a compact workspace footer. Search all synchronized tasks with the sidebar search button or Cmd/Ctrl+K: title, assistant, and workspace matches span collapsed groups and all paginated rows. Task menus provide pin/unpin, rename, and delete. Pins appear once in a dedicated section and persist as exact session keys in ClawX’s Main-owned local settings; temporary catalog gaps preserve them, while successful deletion cleans them.

Sidebar titles use the first user message when a conversation has no usable title. A clock identifies scheduled tasks.

ClawX’s sidebar exposes new tasks, separate Skills and Assistants pages, AI models, messaging remote control, scheduled tasks, computer operation, and conversations. Skills and Assistants use the same title, subtitle and action layout as other management pages, without duplicate in-page navigation. **Settings** uses horizontal tabs for **General**, **Advanced**, and **About & help**. Advanced uses two collections: service/privacy preferences and developer tools. Enabling developer mode reveals proxy, runtime and diagnostic rows within the tools collection; protocol-specific proxy overrides start collapsed and retain their values. Developer mode and the OpenClaw console remain in Advanced. Old settings capability URLs redirect to the corresponding sidebar pages and retain model tab parameters.

**Settings → General → Reply display** defaults to **Concise**. Select a completed reply's duration to see thoughts and tool calls in order. **Detailed** keeps activity inline and groups consecutive tool calls. In either mode, select **Thought** to read its contents or a tool call to see its input and output. Opening details keeps the selected row in place. Long lines wrap within the conversation.

Scheduled Tasks groups task cards by filter. Last run failed includes both enabled and paused tasks. Run Now confirms the task and destination before a one-off run. Create and edit keep save and cancel visible while the form scrolls. Computer operation separates driver status from system permissions and shows the request button and guidance when access is missing.

In **Messaging remote**, choose an app to connect your first account. **Add Account** supports both new and configured apps. Accounts are grouped by app. Each row shows the connection status and lets you assign an assistant, edit credentials or scan again. Use the row menu to delete one account, or the app name menu to remove the app and all its accounts. Feishu setup starts with the app credentials, while WhatsApp shows the phone pairing steps once its QR code is ready.

Assistants are persistent OpenClaw agents. Their cards show the default model, profile directory, messaging entry points and available session activity; **Start task** selects that assistant and workspace, preserves the unsent draft and does not send automatically. Details separate Overview and Files & memory. Name and model edits are staged until Save; SOUL.md is edited and saved separately. Models are selected from configured options and shown with their provider; an existing external model reference remains visible and unchanged until another model is explicitly selected and saved. Files & memory reuses the add-service split layout: a file tree on the left and the shared Workspace preview on the right, without another drawer. The tree contains standard context files and a collapsible memory directory with the complete newest-first daily-note index. SOUL.md is selected initially when available. Entering the files tab reloads its index without a refresh button; editing keeps the same file header and body insets. Notes load on selection; tree scroll and instruction drafts are retained across file and tab changes. Narrow windows switch between the tree and reader with a back action. Optional creation instructions seed the new assistant’s `SOUL.md`; copying the main assistant’s initial settings is a one-time copy, excluding conversations and accumulated memory. Existing file permissions and read-only restrictions still apply.

Skill menus keep original names and descriptions, show each source once with a localized label, and use consistent spacing between options with compact single-line rows and content-sized description rows. Custom selection menus use a light blue background and blue dot for the selected option. The chat model picker groups models by provider and displays each provider name once. Global scrollbars use narrow, transparent tracks with subtle thumbs revealed on hover. Dropdowns, selects and rich pickers share Radix primitives, keyboard behavior and subtle entrance/exit animations that respect reduced motion.

The workspace panel shares the selected file across Workspace and Preview. Its directory title and controls sit inside the file-navigation column, aligned with the single-line file-preview heading; the path heading shows a muted directory prefix and a prominent filename, truncating the directory first. The complete file tree includes file-name search over loaded folders, hidden-file controls with hover tooltips, collapse-all, keyboard-resizable columns, and a common copy-path/reveal toolbar. Task changes show the current conversation’s file activity with a count. The maximize icon fills the area beside the navigation sidebar. Restoring returns to the previous split, and reopening starts at the default width. Narrow windows show a drawer inside the chat area with a back-to-files action. The same maximize and restore control is available.


The chat and scheduled-task composers use Lexical with atomic `/skill` tokens. Type `/` at the beginning to filter available skills, then select with the arrow keys and Enter or a click. Escape keeps the typed query. Skill tokens support undo/redo and copy/paste; messages still reach OpenClaw as plain text. In chat, `/` also lists common OpenClaw commands. Selecting one fills the draft for review. Press Enter to send a complete command such as `/status` or `/compact`.

The task home opens with a fresh draft. Sending the first message creates its conversation. Unsent attachment previews sit inside the composer above the text area. The composer names the execution agent. Selecting another agent starts a fresh task, keeps unsent text and attachments, and updates the model, skills and workspace before sending. The Agent picker shows each agent’s default model; open existing conversations from the sidebar. Sidebar rows show names only for non-default agents; hover titles retain ownership for every conversation.

While conversations are running, ClawX supplements live status events with a shared Gateway session-list check every ten seconds to recover missed or stale completion notifications. Checks stop when all known runs are idle or the Gateway is unavailable; a failed check never marks a run complete.

- **🎯 Zero Configuration Barrier**: Complete setup through an intuitive graphical interface - no terminal commands, YAML files, or environment-variable hunting.
- **💬 Intelligent Chat Interface**: Multi-session context and history, streaming Markdown with syntax highlighting, CJK-aware parsing, tables, KaTeX math, explicit execution-agent selection, inline `/skill` cards, embedded subagent status with live read-only child drill-down and direct-parent return, workspace-first sessions, and read-only previews for Markdown, `.docx`, `.pptx`, and local HTML. Use **Cmd+N** (macOS), **Ctrl+N** (Windows/Linux), or **File → New Chat** to start a conversation in the existing window.
- **Task-focused home**: Start with a centered composer and Word, spreadsheet, presentation, PDF, computer-use, and skill-creation shortcuts that appear immediately and enable after availability is checked. Results are briefly cached for new chats and refreshed after skill changes. Shortcuts insert a skill token without sending or replacing your draft. The attached footer holds workspace and connection status; model selection sits beside dictation and send.
- **🎙️ Voice Dictation (Developer Mode)**: After enabling **Developer Mode** in Settings, dictate into the chat composer — the mic button records your voice, transcribes it through a user-configured speech-to-text service, and inserts the text at the cursor. Set it up under **AI models → Speech-to-text**: pick a service preset (OpenAI, Groq, SiliconFlow, or Alibaba Cloud Model Studio) and configure it. Custom endpoints use OpenAI Audio Transcriptions.
  - Clicking the mic checks permission. Denied access opens guidance with an explicit **Open system settings** action; restrictions may require your administrator. On macOS, enable ClawX under **Privacy & Security → Microphone**, then fully quit and restart it. In development, permission may belong to the launching IDE or terminal, which also needs restarting. On Windows, enable microphone access for desktop apps. Close the dialog and click the mic again to retry; recording never starts automatically.
- **🤖 Agent Lifecycle Management**: Create and manage specialized Agents from the desktop. Deleting a non-default Agent requires explicit confirmation and permanently removes its ClawX-managed workspace and associated chat history; its conversations and removed workspace entry disappear from Chat immediately and cannot be recovered.
- **🧰 Issue Report Export**: Use the sidebar shortcut, or open Settings > About & help, to review the bundle contents and create a ZIP on the desktop with sanitized OpenClaw configuration and available diagnostic logs (ClawX logs, `~/.openclaw/logs`, and the newest OpenClaw runtime logs from its temp directory, such as `%TEMP%\openclaw` on Windows). Conversation selection is optional; selected JSONL transcripts are included when available, and ClawX shows the saved path when complete. If Gateway restarts slowly or stops responding, export the report after the problem occurs. ClawX automatically records startup stages, time until Agent readiness, and available CPU/memory diagnostics; no commands or debug switches are needed.
- **📡 Multi-Channel Management**: Choose an app directly on first setup, then use **Add app** for a new service or **Add Account** for an existing one. Each account shows its connection status and agent binding. ClawX includes the official Tencent personal WeChat plugin and the official DingTalk connector mapped to the existing `dingtalk` channel. After adding DingTalk—or upgrading an existing DingTalk configuration—ClawX provisions the bundled workspace CLI and offers optional DingTalk Workspace OAuth for calendar, docs, and other `dws` skills; skipping it does not affect chat, and authorization can be started or removed later from the configured channel. The organization's primary administrator must first enable member CLI data access in the DingTalk developer console.
- **⏰ Cron-Based Automation**: Define recurring or one-time schedules, insert skills into scheduled prompts, and deliver results to external channels. ClawX hides OpenClaw-owned maintenance automations from this list and keeps memory dreaming disabled by default. WeChat recipients are discovered from existing conversations for the selected sending account, including sessions migrated to OpenClaw 2026.10.10. Send a message to that bot first if it has no conversation yet.
- **🧩 Extensible Skill System**: Manage skills locally without depending on the Gateway, discover skills from multiple OpenClaw sources, and use bundled document-processing skills for `pdf`, `xlsx`, `docx`, and `pptx`.

The Skills page uses one search/status toolbar and compact cards with original names, descriptions, source badges and independent switches. You can uninstall non-core managed skills directly from their cards, even when the marketplace is unavailable. Confirming removes the local files and settings. Version, file lists and paths stay in a centered, scrollable read-only detail dialog. Skill files open in a right drawer that directly reuses the Workspace reader, file header and actions. Markdown previews show YAML/TOML frontmatter in an initially expanded Metadata disclosure above the body that can be collapsed. It preserves the original text, indentation and multiline values. Closing the drawer restores the detail scroll position and file-entry focus. Conversation selection and skill reading positions remain independent. Closing details returns focus to the opening card. Add skills opens marketplace discovery in a dialog while preserving the local list and filters; the action is hidden when the marketplace is unavailable.

Management pages share compact system-font headings, consistent page padding, and bordered cards across Skills, Models, Agents, Channels, Cron, Settings and Computer Use.

Adding a chat service with an API key or OAuth preserves your OpenClaw default. If no default is set, OpenClaw skips the ClawX image-only endpoint when choosing a chat model.

Only the service for the explicit OpenClaw default chat model can edit fallback models under **AI Models → Chat models → Edit configuration → Advanced configuration**. This applies to the native default chain. Assistant overrides and explicit task selections keep their own policies. Editing credentials or a service name preserves the chain.

AI Models manages provider connections and available models through separate Chat models, Speech-to-text, Image generation, and Usage tabs. Compact service rows expose edit/delete icon buttons with tooltips and show saved names, hosts, models and credential status, without a global-default picker or default-service badges. Tab panels keep their explanatory subtitles without repeating the tab title or icon; voice and image edit actions sit in the saved-summary row. Select a model when creating an assistant or change it in assistant details; both reuse the chat composer’s grouped model picker with model icons and keyboard interaction. Existing assistants retain their native model settings and inheritance without migration or automatic backfill. Opening or cancelling these pages does not materialize inherited models; only deliberate selection updates an assistant. The composer changes only the current task, never the Agent configuration; draft choices persist through the native session API on first send. Add and edit share bounded configuration dialogs, preserving validation, OAuth and immutable model IDs. Editing shows configured models as a read-only list; adding a service accepts one model ID, without comma-separated syntax. When adding a service, choose a provider or regional endpoint in the left pane and configure it on the right. The actions stay anchored in the dialog footer. Switching authentication preserves the current draft. General API and Code Plan remember separate URLs and model IDs. OAuth saves the entered model ID with the service. Voice and image show saved summaries. In their configuration dialogs, choose the speech service or image section on the left and edit it on the right. The advanced image section contains diagnostics and testing. Usage keeps the time range above the chart, offers a separate model/provider filter for the details, and preserves the detail page on chart switches and refresh; local usage records are not provider bills.
- **🔐 Secure Provider Integration**: Connect OpenAI, Anthropic, Z.AI / GLM, and other providers with credentials stored in the native system keychain, alongside custom providers and compatibility fallbacks. When the interface language is Chinese, the provider catalog also offers TokenDance with browser OAuth, PKCE, and ClawX request attribution. In Developer Mode, configure image-generation endpoints in **Models -> Image Generation**; completed generated images render inline in Chat instead of exposing OpenClaw's raw `MEDIA:` path.
- **💻 Local Computer Use**: On macOS 13+ (Intel or Apple silicon) and Windows x64, agents use the bundled native CUA CLI for window, accessibility, menu, verification, and desktop operations. Primary-display capture and input remain available. The driver runs locally without OpenClaw node pairing or a separate runtime download.
- **🌙 Adaptive Theming**: Choose light mode, dark mode, or system-synchronized themes.
- **🚀 Startup Launch Control**: Enable **Launch at system startup** in **Settings -> General**.
- **🔔 Update Prompts**: Check for new versions at startup and choose whether to download or install them.

> For full feature details, see [docs/en-US/features.md](docs/en-US/features.md).

### Typical Use Cases

- **🤖 Personal AI Assistant**: Configure a general-purpose AI agent to answer questions, draft emails, summarize documents, and help with everyday tasks from a clean desktop interface.
- **📊 Automated Monitoring**: Schedule agents to monitor news feeds, track prices, or watch for specific events, with results delivered to your preferred notification channel.
- **💻 Developer Productivity**: Integrate AI into your development workflow for code review, documentation generation, and repetitive coding tasks.
- **🔄 Workflow Automation**: Chain multiple skills into visual automation pipelines that process data, transform content, and trigger actions.

## Getting Started

### System Requirements

- **Operating System**: macOS 11+, Windows 10+, or Linux (Ubuntu 20.04+)
- **Computer Use**: macOS 13+ on x64/arm64, or Windows 10+ on x64; other supported ClawX platforms continue to work without this feature
- **Memory**: 4GB RAM minimum (8GB recommended)
- **Storage**: 1GB available disk space

### Installation

#### Pre-built Releases (Recommended)

Download the latest release for your platform from the [Releases](https://github.com/ValueCell-ai/ClawX/releases) page.

#### Build from Source

```bash
# Clone the repository
git clone https://github.com/ValueCell-ai/ClawX.git
cd ClawX

# Initialize the project
pnpm run init

# Start in development mode
pnpm dev
```

### First Launch

Choose your language on the welcome screen. ClawX shows the status of the local OpenClaw service, Python 3.12 and your AI provider. Select **Set up a model** to add your first service or review an existing account. You can also choose **Explore ClawX** and set up a provider later under **AI Models**.

When the local service starts, ClawX uses the bundled `uv` to look for Python 3.12 and downloads it only if needed. Some skills require Python. You can enter the app during preparation or retry a failed check. A configured provider indicates saved settings and does not verify network access or account credit.

### Upgrading existing OpenClaw data

On Windows, upgrade repair uses the bundled npm and moves the legacy image model setting to `agents.defaults.mediaModels.image`. If you are already on 0.7.0 and startup reports `spawn npm.cmd ENOENT` or flags `imageGenerationModel` as unrecognized, follow these steps.

1. Quit ClawX from the system tray. Back up your OpenClaw state directory (normally `%USERPROFILE%\.openclaw`), including the existing databases and migration backups.
2. Open `openclaw.json` in the state directory. If `agents.defaults` contains `imageGenerationModel`, check `mediaModels.image` in the main file and any `$include` references. Keep a configured model where it is defined. If a local `image: null` hides a model from an included file, remove that local entry to use the included model and its options. If the effective value is still missing or `null`, set `mediaModels.image` to the complete legacy model value, including any `primary`, `fallbacks`, and `timeoutMs`. Remove `imageGenerationModel` from the file that defines it and preserve the other media settings.
3. Using the same Windows account, open PowerShell in the folder containing `ClawX.exe`. Run `npm.cmd --version`. If Windows cannot find it, add a Node.js installation with npm to your PATH, then open a new PowerShell window in that folder and check again. Doctor may need access to the npm registry to install a configured provider such as DeepSeek.
4. In the PowerShell window where npm reported its version, run `.\ClawX.exe`. Let the automatic Doctor repair finish and check that the Gateway is ready. If it still fails, open **Settings → Advanced → Developer → Run Doctor Fix**. Once the repair succeeds, restart the Gateway and confirm it is ready.

On Windows, upgrade cleanup recognizes both drive-letter and network plugin paths left by older installations. Missing or bundled plugin paths are removed from legacy load lists; existing external plugins and relative package references are retained.

For valid ClawX 0.6.1 multi-Agent configurations, upgrade preserves each Agent's effective workspace and the recorded default Agent's responsibilities. Agent settings, later Agent edits, and workspace preparation use the same runtime path rules; explicitly configured external workspaces keep their paths.

Use the model picker in a conversation to choose a specific model for its next messages. The picker shows the current model and lists configured models. Conversations without a selection automatically use the Agent’s default model; choosing a model saves it for that conversation. When upgrading from 0.6.1, existing Agent defaults and explicit conversation model selections are preserved.

For configured OpenAI-compatible providers, ClawX recognizes `gpt-6.2-astra` as a Responses reasoning model and supplies its low through max effort levels.

The chat model button shows the current model and its thinking level when available. Open it to choose a model and adjust **Thinking strength** at the bottom. Drag the slider to preview a level and release to apply it to the conversation. OpenClaw supplies the levels for the selected model. Choose **Restore default** to use the model default.

For enterprise DeepSeek V4.1 Flash (including the `-1017` model), **Off** explicitly disables thinking on the request. Ordinary enabled levels send `high`, while `xhigh` and `max` send `max`.

Use **Choose Agent** in the composer to start a new task with that agent. Unsent text and attachments carry over. Open existing conversations from the sidebar.

ClawX upgrades OpenClaw directly from official ClawX 0.6.1 (`2026.7.1-2`) or a main build using `2026.10.5` to `2026.10.10`. Before startup writes it retains `backups/clawx-openclaw-2026.10.10-pre-migration` under the OpenClaw state directory, independently of any 10.5 snapshot. This private snapshot includes configuration, channel credentials, legacy history, plugin payloads, media and configured external Agent/session stores. SQLite online backups include committed WAL data. Startup stops if backup fails; Gateway readiness never deletes it. OpenClaw owns schema migration before ClawX synchronizes credentials, allowing interrupted migration to retry. Workspaces and runtime binaries are not backed up. Keep the matching old installer and the snapshot until validation is complete; the snapshot contains secrets and must not be shared.

When upgrading a 0.6.1 profile, Doctor keeps migrated channel accounts if ClawX can verify that the migration caused the configuration to shrink. An unexpected change to the file still goes through the usual recovery checks.

For rollback, quit all ClawX, Gateway and Doctor processes, then run `node <app-resources>/cli/restore-openclaw-upgrade.mjs <snapshot-directory> --confirm-stopped` with Node 24.16+ (24.x) or 26.1+. The offline helper verifies snapshot hashes, restores configuration, databases and plugin files together, and retains displaced newer files in its recovery journal. An interrupted restore is undone before retrying once the current config is readable. The helper parses the current config as JSON5 and checks its port alongside the snapshot and default ports. Missing, unreadable or invalid configuration blocks recovery; if interruption moved the config away, follow the manual config recovery steps in the linked guide first. Keep the helper with its bundled OpenClaw resources, which provide the JSON5 parser. Install the matching old ClawX build before launching again; restoring an old database alone while running the new app immediately starts migration again. See [upgrade and recovery details](harness/reference/openclaw-2026-10-10-upgrade.md). Windows users can use the bundled `resources/bin/node.exe`; exit ClawX from the tray before recovery and keep the same Windows user profile.

When a direct upgrade from 0.6.1 requires database migration, the Windows app automatically runs Doctor with its bundled Node.js. Chat waits for the Gateway to report that the session databases are ready before loading conversation history, even when the migration takes more than five minutes. Scheduled tasks resume when the Gateway starts.

On Windows, SQLite snapshot and legacy-session import cleanup release the parent process's retained file identity handles before deleting temporary databases. This prevents Doctor's own handles from causing `EPERM` or `ENOTEMPTY` during upgrade checks and session migration. See the [local upgrade validation](harness/reference/windows-sqlite-upgrade-validation-20261109.md).

Doctor also recognizes the verified `2026.10.5`/schema-25 case where saving a provider before the first Gateway start left the deletion journal uninitialized. Recovery still requires the configured agent path, an unchanged original producer, a missing-journal receipt, no deletion record and verified backups.

Extensions restoring runtime credentials follow the same upgrade order: preserve the snapshot, finish offline schema preparation, restore the required extension configuration, then start the managed Gateway. Failed or cancelled preparation prevents that start; credentials are not forced into an older schema. See the [enterprise upgrade validation](harness/reference/enterprise-windows-upgrade-validation-20261109.md) for coverage and limitations.

Legacy scheduled tasks can recover their inference account from the verified pre-migration snapshot before scheduled dispatch, after community or enterprise credentials have been restored. Recovery preserves task IDs, schedules, delivery settings and model inheritance, and requires the original account. Synchronizing unchanged credentials retains existing authorizations. Missing, ambiguous or changed accounts are reported instead of silently selecting another account. When a remote model disappears, tasks can use configured fallback models within the original provider and account; explicit model locks and disabled fallback remain in force. See [scheduled-task migration and validation limits](harness/reference/cron-inference-upgrade.md).

When upgrading on Windows, ClawX recognizes scheduled scripts in the active cron store that start a background worker and return. ClawX runs the original command and waits for its Windows Job to finish. A custom timeout such as 600 seconds still applies to the worker. An old startup-only timeout becomes one hour when the full worker budget is unknown.

On Windows, an isolated scheduled agent can use `exec` with `awaitResults: true` to wait for a command and its workers, including commands run from a skill directory. The Gateway supervises the workers until they finish, the run is cancelled, or its deadline expires.

An isolated Windows task can run an installed skill's Python entry point by its absolute path (`skills/<skill>/scripts/<file>.py`) with no script arguments. If the script exits successfully within the saved timeout and leaves a worker in its Windows Job, the Gateway waits up to one more hour for that worker. A task configured for 60 seconds can also use an absolute Python launcher with `--start` and stage timeouts that include a stage longer than 60 seconds. Its worker can run for up to four hours.

Both forms run in the default working directory or the script directory. An exec timeout that repeats the saved task timeout covers startup. Other explicit exec limits, configured tool limits, and cancellation still apply.

Gateway startup also works when no scheduled-task migration evidence is needed. Optional unset launch values are omitted before creating the process, preventing the upgrade-time `Invalid value for env` failure. See the [diagnosis and validation](harness/reference/gateway-undefined-launch-env-20261111.md).

During app quit, session writes and queued starts are cancelled. ACP and the managed Gateway stop before extensions remove their temporary runtime credentials; encrypted login state remains available for the next launch. All shutdown work shares the existing timeout.

The official Discord, Feishu and WhatsApp dependencies match `2026.10.10`. WeCom moves to `2026.10.30` for the current configuration API; DingTalk stays at `0.8.26` and Weixin at `2.4.10`. Existing Feishu migration behavior remains unchanged.

When the Gateway queues an outgoing attachment, it checks the account, channel and agent defaults in that order and uses the first configured size limit. If none is set, it allows 20 MiB for WeCom and DingTalk, 30 MiB for Feishu and 100 MiB for Weixin. Upgrades apply these defaults automatically. The connector still enforces its own upload limits for each file type.

Two channel plugins change providers with OpenClaw 2026.10.5, and ClawX migrates both before the first Gateway start. QQ Bot moves from `@openclaw/qqbot` to Tencent QQBot 2.0 (`@tencent-connect/openclaw-qqbot`, plugin id `openclaw-qqbot`). Its default account moves to the top level of `channels.qqbot`. Open DM access stays open, using the approval marker `openclaw:approval-disabled`. QQ Bot configs with approval, secret-file or group command policies are left for OpenClaw Doctor. Feishu moves from `@larksuite/openclaw-lark` to the official `@openclaw/feishu`, with the same app credentials. The official plugin provides 14 Feishu tools instead of 39: calendar, task, user OAuth, sheet and search tools are no longer available.

OpenClaw 2026.10 asks for consent to the capabilities of plugins that are not official installs. ClawX accepts them for the plugins it ships (DingTalk, WeCom, Feishu, QQ Bot and the OpenAI image relay) when they are enabled. After an OpenClaw upgrade, the new Gateway must reach readiness once. On the next launch, ClawX runs `openclaw plugins enable --accept-capabilities` for pending plugins in one batch before starting the Gateway. That launch can take longer. Later launches reuse the result until the plugin installation or OpenClaw version changes. ClawX never enables a plugin you turned off, and never accepts capabilities for plugins you installed yourself.

When you reopen ClawX or restart the Gateway from Settings, a previously paired desktop can reconnect while the Gateway finishes starting. Chat loads your conversations after the Gateway admits the Agent databases. The first launch after an upgrade can take longer while it migrates those databases and channel plugins. If plugin consent is still pending, the first manual Gateway restart also includes time to record it.

### Local Computer Use

ClawX bundles CUA SDK and Driver **0.37.0**. On macOS and Windows, it disables CUA product telemetry with `CUA_DRIVER_RS_TELEMETRY_ENABLED=false` in both Main's embedded daemon options and Gateway-launched CLI environments. The SDK allowlist supports this override since 0.22.0, superseding the 0.21.0 CLI-only workaround. This does not change system-wide environment variables, standalone CUA settings, or ClawX's own telemetry preference.

The Windows console-to-GUI PE patch remains in place alongside telemetry suppression. The new SDK suppresses console allocation for its embedded daemon, but that alone does not validate every CLI child-process path. Rebuilt Windows startup, CLI output, and flash behavior still require native validation. See [validation history and limits](harness/reference/computer-use-cli-validation.md).

Use a model and provider endpoint that support image input. Successful screenshot capture alone does not mean the model can see it. Provider synchronization fills missing input metadata for recognized vision models, while preserving explicit text-only declarations; unknown models remain text-only. If screenshots are reported as unsupported, check the selected provider/model rather than continuing blind keyboard input.

Computer Use is optional and **off by default**, including existing installations without an explicit preference. Enable **Developer Mode** in Settings → Advanced, then enable the feature in **Computer operation**. The choice persists across restarts. Electron Main owns the embedded driver service and permissions; disabling stops that service and removes its private connection descriptor. No remote discovery or OpenClaw node pairing is involved.
CUA initializes independently of Gateway. Main publishes connection information after the SDK's readiness handshake, with an 8-second startup budget and a 2-second shutdown budget. Quitting cancels an in-flight native start. Computer operation shows live driver status below the switch and macOS permissions separately. While the driver is running, the task shortcut inserts `/computer-use` if available, preserving the draft without sending it. **Retry startup** appears after a failed start or unexpected exit.
Gateway cold-start readiness has a finite deadline that follows Gateway output: startup fails after 180 seconds without output, or after 10 minutes in total. If an owned process remains alive without serving the readiness challenge, Main reclaims it before scheduling recovery. A readiness timeout or state-ownership conflict does not trigger the Doctor repair. Ownership conflicts retain their diagnostic for troubleshooting; ClawX does not delete locks or terminate an unverified lock holder. Stopping startup prevents that attempt from launching Doctor or retrying; a migration already running is allowed to finish without restarting the Gateway.

When restarting its own Gateway, ClawX requests a graceful shutdown so the runtime can release database ownership before the next start. App quit also allows this cleanup to finish. An unresponsive process still has a bounded forced-stop fallback. Windows startup skips expensive process-identity queries for owners already confirmed dead and reuses completed webhook compatibility checks for absent channels. Restored channel settings still receive their required migration checks.

After connection, Agent database preparation can continue in the background. Model switching waits for readiness; slow preparation is not interrupted, and failed preparation is not reported as ready. For the specific “prepared model runtime publication was superseded” startup race, ClawX may restart its own Gateway once after a delayed check, but never while another Agent is still preparing. Other failures retain their diagnostics; externally managed Gateways are not automatically restarted. Older Gateway compatibility, offline model configuration, migration handling, and upgrade backups are preserved.

Agents invoke the bundled native CUA CLI through OpenClaw's existing `exec` tool, then view screenshot files through its image-capable `read` tool. There is no ClawX `computer` tool, OpenClaw plugin, or MCP proxy in this path. The pinned CLI's full native capabilities are available on supported platforms, including windows, accessibility elements (AX), menus, browser operations, and `verify_state`, rather than a ClawX-defined action subset. Primary-display screenshots, pointer, click, drag, scroll, text, key, and bounded wait operations remain available; individual commands still depend on platform, application, and OS permissions.

On macOS, the management page shows read-only **Accessibility** and **Screen Recording** statuses. Startup, activation, and enabling the toggle never request permissions. Enable the feature and explicitly choose **Request Permissions**. A request does not guarantee another system dialog: if access remains ungranted, the page now shows guidance instead of silently returning to the same state. Check System Settings > Privacy & Security > Accessibility and Screen & System Audio Recording (Screen Recording on older macOS). Authorize the app actually listed: normally ClawX for the installed app, but a development launch may be attributed to its terminal or IDE, such as Ghostty or VS Code. Restart ClawX and, if needed, its launcher after changing grants. The screen-access check cannot distinguish never-requested access from a previous denial. Disabling Computer Use does not revoke OS grants. Missing permissions or driver files leave the driver unavailable without preventing Chat or Gateway startup.

The bundled **computer-use** Skill retains the `/computer-use` picker command and is based on the [official Skill accompanying CUA 0.37.0](https://github.com/trycua/cua/tree/2d2f99228d4d2508dc6fcc84c176b296e146714a/libs/cua-driver/rust/Skills/cua-driver), from tag `cua-driver-rs-v0.37.0`, commit `2d2f99228d4d2508dc6fcc84c176b296e146714a`, not upstream's moving `main`. Its MIT-licensed documents and license ship offline with a short ClawX-specific entrypoint for the Main-owned endpoint, permissions, sessions, and image handling. Guidance uses bounded `run_steps`/`run_script` workflows when appropriate and verifies results without replaying uncertain input. Recording is unavailable in this one-shot CLI integration because its stop/status controls require the owning persistent connection.

**ClawX manages the entire `~/.openclaw/skills/computer-use` directory.** On every startup, any differing same-name installation is replaced with the current bundle, including user edits and extra files or directories; matching content is left untouched. Custom variants must use another Skill name and directory. Other-named Skills and settings, including the Computer Use enablement preference, remain unchanged. Replacement is staged with publication rollback; a same-name symlink is replaced without following or deleting its external target. This uses the current bundle comparison, not historical installation hashes, and does not change the official CUA 0.37.0 document bytes or provenance checks. Selecting the Skill neither enables the service nor grants OS permissions. See [Skill provenance and integration](harness/reference/computer-use-skill.md).

Screenshot files stay in a task-owned directory in the active local agent workspace, but reading them for model vision can send their contents to your model provider. Keep sensitive windows out of captures. Local execution, workspace access, and image-capable model/provider support are required; unsupported sandbox or remote contexts must report the limitation, not relax global shell approvals or start another driver. Skill guidance is not a shell sandbox or global action lock. Cancelling `exec` cannot undo an already admitted native action and is not a native emergency-stop guarantee. After a driver restart or unknown completion, rediscover the endpoint and observe before deciding what to do; do not blindly repeat input. Consequential or external actions require confirmation.

> Web search note: ClawX disables OpenClaw's general-purpose `web_search` tool at both the agent and Gateway policy layers. This includes Moonshot (Kimi) search; managed browser automation and `web_fetch` remain available.
>
> Internal tool note: ClawX also disables `gateway`, `nodes`, `create_goal`, `get_goal`, and `update_goal` for agents at both policy layers. Application-owned Gateway RPCs remain available, as do messaging, session orchestration, and agent discovery tools.

### Proxy Settings

ClawX includes built-in proxy settings for Electron, the OpenClaw Gateway, and channels such as Telegram that need to reach the internet through a local proxy client.

Open **Settings -> Gateway -> Proxy** to configure the default proxy, bypass rules, and optional developer-mode overrides for HTTP, HTTPS, and `ALL_PROXY` / SOCKS. A local example is `http://127.0.0.1:7890`.

> For proxy fallback behavior, Telegram synchronization, and **OpenClaw Doctor**, see [docs/en-US/proxy-settings.md](docs/en-US/proxy-settings.md).

## Architecture

ClawX uses a **dual-process architecture with a unified Host API layer**: the React renderer calls one client abstraction, while Electron Main owns protocol selection, Gateway lifecycle, and the ACP Chat stdio bridge.

- **Process model**: Electron Main owns the window, Gateway supervision, system integration, and updates; the OpenClaw Gateway provides AI orchestration, channel, and skill capabilities; the renderer does not access local endpoints directly.
- **Agent deletion**: Main uses OpenClaw's native `agents.delete` while Gateway is running, then cleans ClawX-managed state and workspaces. External or shared workspaces are preserved; a failed native deletion is never bypassed by rewriting configuration. Offline deletion remains available while Gateway is stopped.
- **Local Computer Use**: Electron Main retains `EmbeddedCuaDriverHost`, native SDK loading, permission checks, and daemon supervision. `CLAWX_CUA_CONNECTION_FILE` identifies a private descriptor `{ v: 2, generation, driverVersion, binaryPath, socketPath }`. Existing OpenClaw `exec` invokes that absolute bundled binary with the explicit socket, and `read` supplies screenshot images to the model. No custom plugin, MCP proxy, node host, pairing, or runtime download is involved.
- **Configuration delivery**: Main uses `config.get`/`config.set` while the Gateway is running and updates the resolved JSON5 config while it is stopped or starting; ordinary provider, agent, skill, and model changes do not replace the process, and credentials are hot-reloaded through `secrets.reload`. If the Gateway detects a file identity conflict while saving and confirms rollback, ClawX rereads the config and retries the edit once. After three minutes without verified Gateway activity, ClawX verifies the core RPC and restarts only an unavailable Gateway process it owns; externally managed Gateways are left for manual recovery. Overlapping configuration reads share one request, so callers waiting on a stalled Gateway share the same timeout. Issue reports record how long the channel status RPC took and when a failed liveness check triggered an automatic restart.
- **ACP Chat**: Chat UI talks to OpenClaw via [ACP (Agent Client Protocol)](https://agentclientprotocol.com), providing a relatively stable chat protocol surface in front of the rapidly iterating OpenClaw. ACP runs through a Main-owned stdio bridge, supporting authenticated history replay after config reloads, streaming across navigation, and Main-validated media, attachments, and file activity. Files added through native drag-and-drop or the file picker are referenced at their canonical source paths without a ClawX staging copy; path-backed images remain ACP resource links instead of being rematerialized under OpenClaw's `media/inbound`, so later source changes, moves, or deletion affect the attachment. A paste whose file names match the OS clipboard is the same live path reference, so later source changes, moves, or deletion affect that attachment too. Screenshots and other pathless byte attachments still require protected temporary staging and inline image transport. Generated files confirmed by OpenClaw's internal-UI message-tool delivery, including Excel workbooks, are recovered as attachment cards when ACP omits the resource block. An acknowledged prompt waits up to the Main-computed eight-minute restart budget (unacknowledged sends retain a five-second deadline), and the current conversation stays selected while the reconnecting catalog catches up. When a guarded Gateway restart interrupts an accepted turn, the patched OpenClaw runtime explicitly links its recovery run to the original ACP prompt so subsequent text and tool activity continue in the same in-memory turn; later history replay restores persisted tool boundaries as native ACP updates. If another restart loses terminal delivery after the final response is persisted, run- and session-scoped reconciliation settles the pending prompt instead of leaving Chat executing. Explicit local file links in Chat replies open scoped file previews or the system application after a click, including links outside the workspace; unavailable files show an error. Tool cards show localized action names and icons for common calls such as loading skills, editing files and running code. When returning to a conversation, the patched ACP adapter also restores newer offline completion messages from native history into its own ledger, so they remain available after later prompts and reloads without duplication. Manual and automatic context compaction also report their lifecycle through ACP, including externally initiated compaction in the loaded conversation. Historical replay hides internal runtime continuations, background command notices and scheduled-run control prompts while retaining visible assistant replies and tool results. Attachment recovery and turn timing follow the same visibility policy. Replies before and after a tool call remain in order without repeating the final whole-turn summary.
- **Chat reconnection**: New messages after a Gateway restart wait up to 60 seconds for the ACP connection to recover, with cancellation available. Errors include a concrete sanitized reason and protocol code.
- If sending fails, your prompt stays in its conversation with a red exclamation mark while the app is open. If your enterprise service requires sign-in, sign in, return to the conversation and select **Retry sending**.
- **Design principles**: One frontend entry point, Main-owned transport, graceful recovery with reconnect/timeout/backoff, secure storage, and CORS-safe boundaries.

> For the process diagram, configuration coordination, ACP file activity semantics, and Gateway troubleshooting, see [docs/en-US/architecture.md](docs/en-US/architecture.md).

## Development

### Prerequisites

- **Node.js**: 24.16.0+ (Node 24 LTS) or 26.1.0+ (Node 26 recommended); Node 22, 23, and 25 are unsupported
- **Package Manager**: pnpm 9+ (npm is also supported)
- **Linux (Ubuntu/Debian)**: Install required system libraries before running Electron; see [docs/en-US/development.md](docs/en-US/development.md)

### Common Commands

```bash
pnpm run init        # Install dependencies and download bundled runtimes
pnpm dev             # Start in development mode with hot reload
pnpm lint            # Run ESLint
pnpm typecheck       # TypeScript validation
pnpm test            # Run unit tests
pnpm run test:e2e    # Run Electron E2E smoke tests
pnpm build           # Full production build
pnpm package         # Package for the current platform (:mac / :win / :linux)
```

Stable Windows builds use SSL.com eSigner to sign the app, NSIS uninstaller and installer before generating update metadata. Windows alpha and beta builds skip signing. See [Windows signing and candidate testing](harness/reference/windows-production-signing.md) and [how to publish a release](harness/reference/windows-production-signing.md#publish-a-release). Use **Windows Build Test** for a trial. Even a manual **Release** run can update the live OSS feed.

Electron’s install script is allowed in `pnpm-workspace.yaml` so dependency installation can provision the desktop runtime. If an existing checkout reports `Electron failed to install correctly`, run `pnpm rebuild electron` and retry `pnpm dev`.

Development file watching skips generated `build/`, `release/`, `dist-electron/`, `artifacts/`, and `playwright-report/` trees to keep runtime bundles from slowing down compilation, especially on Windows. Source files and linked extensions continue to support hot reload.

During `pnpm dev`, page translation edits use renderer hot updates without restarting Electron or the Gateway. Native menu translations are separate and can still rebuild the main process.

> For the project structure, complete command list, E2E parallel policy, performance diagnostics, communication regression checks, and tech stack, see [docs/en-US/development.md](docs/en-US/development.md).

## Contributing

We welcome contributions from the community! Whether it's bug fixes, new features, documentation improvements, or translations, every contribution helps make ClawX better.

### How to Contribute

1. **Fork** the repository
2. **Create** a feature branch (`git checkout -b feature/amazing-feature`)
3. **Commit** your changes with clear messages
4. **Push** to your branch
5. **Open** a Pull Request

### Guidelines

- Read [DESIGN.md](DESIGN.md) before UI work; use its project-wide typography, layout and shared-component rules.
- Follow the existing code style (ESLint + Prettier)
- Write tests for new functionality
- Update documentation as needed
- Keep commits atomic and descriptive

## Acknowledgments

ClawX is built on the shoulders of excellent open-source projects:

- [OpenClaw](https://github.com/OpenClaw) - The AI agent runtime
- [LobsterAI](https://github.com/netease-youdao/lobsterai) - Inspiration for Gateway liveness evidence and recovery design
- [Electron](https://www.electronjs.org/) - Cross-platform desktop framework
- [React](https://react.dev/) - UI component library
- [shadcn/ui](https://ui.shadcn.com/) - Beautifully designed components
- [Zustand](https://github.com/pmndrs/zustand) - Lightweight state management
- [LobeHub Icons](https://lobehub.com/zh/icons) - Model icons used in the chat model selector

## Community

Join our community to connect with other users, get support, and share your experiences.

| Enterprise WeChat | Feishu Group | Discord |
| :---: | :---: | :---: |
| <img src="src/assets/community/wecom-qr.png" width="150" alt="WeChat QR Code" /> | <img src="src/assets/community/feishu-qr.png" width="150" alt="Feishu QR Code" /> | <img src="src/assets/community/20260212-185822.png" width="150" alt="Discord QR Code" /> |

### ClawX Partner Program

We're launching the ClawX Partner Program and looking for partners who can help introduce ClawX to more clients, especially those with custom AI agent or automation needs.

Partners help connect us with potential users and projects, while the ClawX team provides full technical support, customization, and integration. If you work with clients interested in AI tools or automation, we'd love to collaborate.

DM us or email [public@valuecell.ai](mailto:public@valuecell.ai) to learn more.

## Star History

<p align="center">
  <img src="https://star-history.dera.page/svg?repos=ValueCell-ai/ClawX&type=Date" alt="Star History Chart" />
</p>

## License

ClawX is released under the [MIT License](LICENSE). You're free to use, modify, and distribute this software.

<hr>

<p align="center">
  <sub>Built with ❤️ by the ValueCell Team</sub>
</p>

Model configuration tabs share compact icons, form controls and card styling. Usage opens on a timeline with zero-usage periods. Hover over a period or focus it to see exact counts. Use the left and right arrow keys to move between periods. The model view shows proportional bars with model icons. The details table keeps output, totals and costs visible in narrow windows. In developer mode, select an underlined output value to see the recorded output. Full token breakdowns are available on demand.
