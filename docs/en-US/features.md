# ClawX user guide

[Quick start](../../README.md#getting-started) · [Upgrade and recovery](upgrade.md) · [Network proxy](proxy-settings.md)

### First launch

Choose your language on the welcome screen. ClawX shows the status of the local OpenClaw service, Python 3.12 and your AI provider. Select **Set up a model** to add your first service or review an existing account. You can also choose **Explore ClawX** and set up a provider later under **AI models**.

When the local service starts, ClawX uses the bundled `uv` to look for Python 3.12 and downloads it only if needed. Some skills require Python. You can enter the app during preparation or retry a failed check. A configured provider indicates saved settings and does not verify network access or account credit.

### Chat and workspaces

ClawX shows your messages as typed. Replies stream in Markdown with tables, code highlighting, and KaTeX math (`\(…\)`, `\[…\]`, `$$…$$`). Single dollar signs stay visible, even when a line contains several prices. Code preserves line breaks, wraps long lines, and can be copied once the reply finishes.

Skills inserted from the composer appear as `/skill-name` cards. Click a card to open the preview sidebar and read that skill's `SKILL.md`.

Hover over a reply or focus a control within it to see the local date and time it finished next to the copy button, when available.

Under **Settings → General → Reply display**, **Concise** is the default. It can fold useful content along with the activity up to the last tool call. Select the elapsed time to see the full sequence. **Detailed** keeps the process inline and groups consecutive calls. Select a tool to inspect its input and output. Open a subagent from the parent chat for a read-only view of its progress.

Hover over the ring next to the model to see the percentage of context used and the token counts. It appears when ACP supplies valid usage. After a model switch, ClawX uses the assistant’s updated context limit until the next `usage_update`.

The ordered ACP process timeline also shows context compaction. A live marker moves in place from compacting to completed, continuing, failed, or cancelled; failed markers show a localized bounded reason when OpenClaw provides one. Historical completed markers are restored in order for compaction records included in OpenClaw's bounded ACP history response. Older records outside that response are not loaded by this view, and markers never display the compaction summary. Tool-heavy turns recover from aggregate prompt pressure by trimming older tool output to the measured budget while retaining bounded representations of the newest results and their tool-call pairing.

The first message creates the conversation. Use the assistant picker in the composer to start a new task with a different assistant. Your draft and attachments carry over. The model, skills, and workspace follow the new assistant. You can reopen earlier chats in the sidebar.

If sending fails, ClawX marks the prompt with a red exclamation point and keeps it in the original conversation until you close the app. If your provider asks you to sign in again, sign in, return to the conversation, and select **Retry sending**.

The session sidebar is workspace-first: the default workspace stays at the top, other workspaces sort naturally, and each workspace can collapse or load more sessions. A session row shows a spinner while the AI is replying, a blue dot when an unseen reply finishes, and its relative activity time after the conversation is opened; hovering still reveals row actions. Imported workspaces can be renamed from their sidebar header. The custom name is reflected in the chat composer, while hovering the header still reveals the filesystem path.

When a valid workspace is selected, a new chat inherits it while remaining editable until the first send. Editable new or unbound chats expose a workspace chip in the composer. Its menu lists recent and known-session workspaces, lets you return to the default workspace, or choose another folder. If a saved workspace folder was moved or deleted, Chat pauses session creation and asks you to choose an existing folder instead of repeatedly retrying the missing path. Unavailable non-default groups are marked in the sidebar and can be removed after confirmation; this permanently deletes every session in that group. A session row is removed and navigation changes only after permanent deletion succeeds. Failed deletions leave the conversation and confirmation open for retry. Synthetic OpenClaw UUID-date fallback titles are treated as missing only when they match the session ID, then replaced with the conversation's first user prompt instead of being persisted as the session name.

### Assistants

Each assistant can have its own working instructions, workspace, and default model. Assistants without a model override inherit the OpenClaw default. To edit instructions, open the assistant’s files and select `SOUL.md`. Save it separately from the name and model. The `memory` folder lists daily notes, newest first. Copying initial settings from the main assistant is a one-time operation that excludes its chats and accumulated memory.

Connect to OpenClaw to create, edit or delete assistants. Deleting an assistant removes its conversations, scheduled tasks and message bindings. Workspace files, messaging accounts and credentials are kept. Creating another assistant with the same name gives it a fresh workspace.

### Files and previews

Dragging a file into chat or selecting it in the file picker gives the assistant a reference to the original. Pasting a file that matches the system clipboard works the same way. Moving, deleting, or changing it affects later reads. Screenshots without a stable path use temporary storage.

Preview Markdown, Word (`.docx`), and PowerPoint (`.pptx`) alongside chat. Maximize the panel to fill the space next to the sidebar. Restore returns to the previous width. Reopening uses the default width. Legacy `.doc` and `.ppt` files open in a system app. Office previews are limited to 20 MB. Pagination may differ from Word. PowerPoint previews omit animation, transitions, and media playback.

### Local HTML Preview

The Chat right panel contains Workspace, Preview, and Changes tabs. It no longer provides a general Web Browser, Home page, or address bar. Authorized local `.html` and `.htm` attachments, file activities, and Workspace files open in Preview by default. File actions let you choose the built-in Preview or a system application, and the Preview header can open the current HTML file in the system browser.

All links are non-clickable. Links rendered by ClawX appear as ordinary text, and links inside HTML Preview have their styling and pointer interaction removed. HTML Preview also blocks forms, script navigation, redirects, hash navigation, popups, downloads, network requests, and device permissions. It can render self-contained local HTML but cannot leave the selected document.

### Messaging remote

In **Messaging remote**, choose an app to connect your first account. **Add Account** supports both new and configured apps. Accounts are grouped by app. Each row shows the connection status and lets you assign an assistant, edit credentials or scan again. Use the row menu to delete one account, or the app name menu to remove the app and all its accounts. Feishu setup starts with the app credentials, while WhatsApp shows the phone pairing steps once its QR code is ready.

For custom channel account IDs, ClawX enforces OpenClaw-compatible canonical IDs: `[a-z0-9_-]`, lowercase, a maximum of 64 characters, and starting with a letter or number. This prevents routing mismatches.

To connect WeChat, scan the QR code using Tencent’s bundled WeChat plugin. Send a message to the assistant first so the chat can appear as a destination for scheduled tasks.

### Cron Tasks

Keep the computer awake and the local service running. **Run Now** asks you to confirm the task and destination. A one-off run won’t resume a paused schedule.

For tasks configured in OpenClaw to deliver results by webhook, ClawX shows “External webhook”. Editing the task keeps the destination. Change the URL in OpenClaw.

To send results to a messaging app, select the channel, sending account, and destination in the task form. ClawX finds recipients in the app directory or existing conversations. To reuse a skill, type `/` in the task instructions and choose a skill available to the selected assistant.

The schedule picker is split into **Recurring** and **Once** tabs. Recurring offers Hourly, Daily, Weekdays, Weekly, and Custom raw cron frequencies with inline time and weekday controls. Once runs the task a single time at a chosen date, with the weekday shown, and time. One-time tasks must be scheduled for a future moment and are automatically removed by the runtime once they finish.

### Extensible Skill System

Extend your AI agents with pre-built skills. The integrated Skills page is local-first: it scans managed and workspace skill directories and lets you enable or disable skills without depending on the Gateway. Extensions can also provide a marketplace.

Type `/` at the beginning of a chat or scheduled task to find a skill. Press Enter to insert it, or Escape to keep the text you typed. The Lexical editor supports undo, redo, copy, and paste for whole skill names. OpenClaw receives plain text. In chat you can also choose commands such as `/status` or `/compact` and review the draft before sending.

ClawX pre-bundles full document-processing skills (`pdf`, `xlsx`, `docx`, `pptx`), deploys them automatically to the managed skills directory (default `~/.openclaw/skills`) on startup, and enables them by default on first install.

The Skills page can display skills discovered from multiple OpenClaw sources, including the managed directory, workspace, and extra skill directories. It shows each skill's actual location so you can open the real folder directly. For bundled OpenClaw skills, community builds ship and expose only `skill-creator`; non-allowlisted bundled skills are physically trimmed in both development and packaged startup, and stale `openclaw.json` entries for removed bundled skills are pruned.

### AI models

Connect to multiple AI providers, including OpenAI, Anthropic, and Z.AI / GLM, with credentials stored securely in the native system keychain. OpenAI supports both API keys and browser OAuth for Codex subscriptions.

Choose **Chat models → Add service**, select a provider and region, and enter one model ID. Switching sign-in methods preserves your draft. General API and Code Plan remember separate URLs and model IDs. Existing IDs are read-only when editing a service. For a custom gateway, you can set `User-Agent` in the service’s advanced configuration.

The chat model picker sets the model and reasoning effort for the current task. A new task saves the choice on first send. Adding a service preserves the OpenClaw default. Edit the service that owns the explicit default chat model to configure fallback models. OpenClaw tries alternatives from the same provider first. Assistant overrides and explicit task choices keep their own policies. Renaming the service or updating credentials preserves the fallback list.

In **Usage**, view local records by date or model and filter details by provider and model. Cost estimates can differ from provider invoices. Enable **Developer tools** in **Settings → Advanced** to inspect recorded outputs and configure speech and image services.

**Speech-to-text** supports OpenAI, Groq, SiliconFlow, Alibaba Cloud Model Studio, and custom OpenAI Audio Transcriptions endpoints. The microphone inserts text at the cursor. If access is denied, allow ClawX to use the microphone in macOS privacy settings or enable microphone access for desktop apps in Windows. In development, permissions may belong to your terminal or IDE. Quit and restart the affected apps and try again.

For **Image generation**, enter a separate OpenAI-compatible base URL, API key, and model ID. Test the service in its advanced configuration. Your chat model stays the same.

### Provider compatibility

When you edit or switch providers, ClawX preserves existing per-model capability metadata such as `input: ["text", "image"]`. Newly selected Custom-provider models use OpenClaw onboarding-compatible image-input inference, with unknown models defaulting to text-only.

ClawX preserves explicit `contextWindow` or `contextTokens` metadata on provider model rows but does not infer a missing context limit from the model name. OpenClaw 2026.10 manages the compaction reserve itself and no longer accepts `reserveTokensFloor`, so ClawX does not write a reserve floor and removes the retired ClawX-managed `reserveTokensFloor` and `identifierInstructions` keys on startup (a legacy `identifierPolicy: "custom"` becomes `"strict"`). When no compaction configuration exists, ClawX also seeds `agents.defaults.compaction.mode = "safeguard"`, `keepRecentTokens = 0`, `recentTurnsPreserve = 0`, and `midTurnPrecheck.enabled = true`. Startup sync backfills both history settings with `0` only when they are missing, so every completed turn is summarized instead of being replayed verbatim after compaction; explicit `keepRecentTokens`, `recentTurnsPreserve`, and `midTurnPrecheck.enabled` values are preserved across saves and Gateway restarts.

Z.AI (CN / Global) maps to OpenClaw's built-in `zai` provider (`ZAI_API_KEY`). The default model is `glm-5.3-flash`, which is image-capable and keeps the 1M context window; plain `glm-5.3` has the same window but is text-only. Use the Code Plan preset for Coding Plan endpoints (`.../api/coding/paas/v4`) or the normal API endpoints (`.../api/paas/v4`). CN and Global are mutually exclusive because they share one OpenClaw runtime key.

DeepSeek maps to OpenClaw's built-in `deepseek` provider (`DEEPSEEK_API_KEY`). The default model is `deepseek-flash` (DeepSeek-V4.1-Flash) and it is registered as image-capable, so you can send screenshots and pictures to a DeepSeek chat. The retired `deepseek-v4-flash` and `deepseek-v4-flash-vision-exp` ids are treated the same way because DeepSeek still routes them to V4.1-Flash, while `deepseek-v4-pro` stays text-only.

The remaining built-in defaults also track the current million-token generation and accept images: Anthropic uses `claude-opus-5`, Google uses `gemini-3.8-flash`, Moonshot (CN / Global) uses `kimi-k3`, and OpenRouter uses `~deepseek/deepseek-flash-latest` — the `~` prefix is OpenRouter's marker for a floating "latest" alias, whose pinned equivalent is `deepseek/deepseek-v4.1-flash`. SiliconFlow defaults to `zai-org/GLM-5.3`, which shares the 1M context window but is text-only; choose `zai-org/GLM-5.3-Flash` there if you need image input.

Anthropic and Google register explicitly in the OpenClaw runtime configuration, the same way every other built-in provider does. Saving one of those accounts therefore delivers its key and its selected model immediately, and a model id newer than the bundled runtime's own catalog still resolves.

When a compatible gateway rejects `/models` for non-authentication reasons, ClawX automatically falls back to a lightweight `/chat/completions` or `/responses` probe using the configured model during API-key validation. For Anthropic and Google keys, validation additionally compares the configured model against the vendor's model listing and names an unavailable model instead of saving a provider that would fail on its first turn. Compatible relays are exempt from that comparison, because their listings can advertise only part of what they serve.

### Computer operation

Computer control is off by default. It requires macOS 13 or later (Apple silicon or Intel) or Windows 10 or later (x64), and a model and endpoint that accept images. A successful screenshot alone does not confirm that the model can see it.

1. Enable **Developer tools** in **Settings → Advanced**, then turn on **Allow computer operation** under **Computer operation**. This choice persists across restarts.
2. On macOS choose **Request Permissions**. If no prompt appears, check **Accessibility** and **Screen Recording** under **Privacy & Security**. Allow the app listed by macOS, which can be your terminal or IDE in development. Restart ClawX and its launcher after granting access.
3. Check the driver status, then start a task here or select `/computer-use` in chat. The skill alone does not enable the driver or grant permissions. Choose **Retry startup** after a failed start or unexpected exit.

Keep sensitive windows out of screenshots. The assistant may send captured images to your model provider. Cancelling a task cannot reverse an action already taken. Check the screen before retrying an uncertain action. Turning off computer control stops the driver and leaves system permissions intact.

ClawX restores the bundled contents of `~/.openclaw/skills/computer-use` on startup, including removal of extra files. Save a customized skill under a different name in a separate directory. See [driver and skill details](architecture.md#computer-operation).

### Appearance

Choose light mode, dark mode, or a system-synchronized theme. ClawX adapts to your preferences automatically.

### Startup Launch Control

Enable **Launch ClawX at login** under **Settings → General** to start ClawX when you log in.

### Update Prompts

ClawX checks for new versions on startup. When an update is available, it shows an in-app prompt; downloading and installing happen only after you choose the action.

### Troubleshooting

If startup is slow or ClawX stops responding, export an issue report from the sidebar or **Settings → About & help**. The ZIP on your desktop contains sanitized configuration and available diagnostic logs. **Optional chat transcripts are included without redaction.** Review the archive before sharing.
