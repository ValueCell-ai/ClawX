---
id: chat-workspace-and-navigation
title: Chat Workspace And Navigation
type: user-visible-flow
ownedPaths:
  - src/components/composer/**
  - tests/e2e/lexical-composer.spec.ts
  - tests/unit/composer-editor.test.tsx
  - src/components/layout/task-search.ts
  - tests/e2e/task-sidebar-search-and-pins.spec.ts
  - tests/unit/sidebar-task-search.test.ts
  - src/App.tsx
  - src/pages/Settings/**
  - src/pages/Models/**
  - tests/e2e/models-layout.spec.ts
  - tests/unit/models-usage-history.test.ts
  - src/components/settings/ModelConfigDialog.tsx
  - src/components/settings/ModelConfigurationSummary.tsx
  - src/components/common/ModelPicker.tsx
  - src/pages/Chat/session-model.ts
  - electron/services/model-selection-service.ts
  - tests/unit/session-model-selection.test.ts
  - tests/unit/model-selection-service.test.ts
  - src/components/settings/ProviderConnectionFields.tsx
  - src/components/settings/ProvidersSettings.tsx
  - src/components/settings/AsrSettings.tsx
  - src/components/settings/ImageGenerationSettings.tsx
  - src/pages/Channels/index.tsx
  - src/pages/ComputerUse/index.tsx
  - src/pages/Agents/**
  - src/lib/agent-workspace.ts
  - src/types/attachment.ts
  - tests/unit/agent-workspace.test.ts
  - tests/e2e/agents-workspace-experience.spec.ts
  - src/pages/Skills/index.tsx
  - shared/i18n/locales/*/common.json
  - shared/i18n/locales/*/settings.json
  - tests/e2e/settings-navigation.spec.ts
  - tests/e2e/fixtures/navigation.ts
  - src/lib/quick-access-skills.ts
  - src/stores/skills.ts
  - tests/unit/quick-access-skills-cache.test.ts
  - shared/workspace.ts
  - shared/chat/session-title.ts
  - shared/chat/cron-session-key.ts
  - src/stores/chat/session-label-hydration.ts
  - electron/services/sessions-api.ts
  - electron/main/index.ts
  - electron/main/menu.ts
  - electron/main/new-chat-shortcut.ts
  - electron/main/main-window-guard.ts
  - src/lib/workspace-context.ts
  - src/hooks/use-workspace-availability.ts
  - src/stores/settings.ts
  - src/stores/chat.ts
  - src/stores/composer-drafts.ts
  - src/stores/chat/session-catalog.ts
  - src/stores/session-attention.ts
  - src/stores/chat/session-status.ts
  - src/components/layout/Sidebar.tsx
  - src/components/layout/BrandWordmark.tsx
  - src/assets/brand/**
  - src/components/layout/session-buckets.ts
  - src/components/file-preview/ArtifactPanel.tsx
  - src/components/file-preview/WorkspaceBrowserBody.tsx
  - src/components/file-preview/FilePreviewBody.tsx
  - src/components/file-preview/MarkdownPreview.tsx
  - src/components/file-preview/DocxViewer.tsx
  - src/components/file-preview/PptxViewer.tsx
  - src/components/file-preview/build-preview-target.ts
  - src/components/file-preview/open-file-utils.ts
  - src/lib/generated-files.ts
  - src/lib/file-preview-capabilities.ts
  - shared/file-preview/limits.ts
  - src/pages/Chat/index.tsx
  - src/pages/Chat/AcpTurnFileActivity.tsx
  - src/pages/Chat/AcpAttachmentPart.tsx
  - src/components/web-browser/**
  - src/components/markdown/**
  - src/stores/artifact-panel.ts
  - src/stores/html-preview.ts
  - src/components/layout/MainLayout.tsx
  - src/pages/Chat/ChatInput.tsx
  - src/pages/Chat/ChatToolbar.tsx
  - shared/host-api/contract.ts
  - electron/utils/store.ts
  - shared/i18n/locales/*/chat.json
  - tests/unit/workspace-context.test.ts
  - tests/unit/session-title.test.ts
  - tests/unit/session-catalog.test.ts
  - tests/unit/chat-load-sessions-startup.test.ts
  - tests/unit/session-attention.test.ts
  - tests/unit/session-status.test.ts
  - tests/unit/session-label-hydration.test.ts
  - tests/unit/chat-store-session-label-fetch.test.ts
  - tests/unit/composer-drafts.test.ts
  - tests/unit/sidebar-session-buckets.test.ts
  - tests/unit/acp-subagent-sessions.test.tsx
  - tests/unit/chat-acp-inline-timeline.test.tsx
  - tests/unit/chat-session-selection.test.ts
  - tests/unit/i18n-locale-parity.test.ts
  - tests/unit/session-buckets.test.ts
  - tests/unit/generated-files.test.ts
  - tests/unit/open-file-utils.test.ts
  - tests/unit/file-preview-body.test.tsx
  - tests/unit/markdown-preview.test.tsx
  - tests/unit/streamdown-config.test.tsx
  - tests/unit/workspace-browser-body.test.tsx
  - tests/unit/office-file-viewers.test.tsx
  - tests/unit/artifact-panel.test.tsx
  - tests/unit/acp-chat-components.test.tsx
  - tests/e2e/chat-home-composer.spec.ts
  - tests/e2e/chat-workspace-context.spec.ts
  - tests/e2e/main-navigation.spec.ts
  - tests/e2e/chat-new-session-date.spec.ts
  - tests/e2e/chat-acp-inline-timeline.spec.ts
  - tests/e2e/chat-question-directory.spec.ts
  - tests/e2e/chat-scroll-to-latest.spec.ts
  - tests/e2e/chat-sidebar-session-attention.spec.ts
  - tests/e2e/chat-sidebar-channel-icons.spec.ts
  - tests/e2e/chat-subagent-sessions.spec.ts
  - tests/e2e/chat-acp-attachments.spec.ts
  - tests/e2e/chat-file-changes.spec.ts
  - tests/e2e/office-document-preview.spec.ts
  - tests/e2e/markdown-file-preview.spec.ts
  - tests/e2e/hardware-acceleration.spec.ts
  - tests/e2e/renderer-performance.spec.ts
requiredProfiles:
  - fast
conditionalProfiles:
  e2e:
    - workspace selection, binding, sidebar, browser, or question navigation changes
    - Markdown file-preview rendering or syntax highlighting changes
    - AI Models usage chart, filter, or detail layout changes
requiredRules:
  - shared-file-reader
  - task-sidebar-search-and-pins
  - settings-navigation
  - single-window-new-chat
  - session-workspace-authority
  - renderer-main-boundary
  - ui-i18n-design-tokens
  - models-configuration-experience
  - sidebar-session-attention-authority
  - office-preview-safety
  - web-browser-security-and-lifecycle
  - markdown-rendering-safety-and-performance
  - electron-rendering-performance
  - docs-sync
---

Verify that a recreated chat store restores sidebar titles and workspace groups from Main-owned summaries. Check that the sidebar and search use the same readable title, scheduled sessions show a clock, and a mixed heartbeat conversation keeps its selection. A pending or missing title uses localized placeholder text and starts with a blank rename field.

File New Chat and CmdOrCtrl+N reuse the sidebar's session action in the existing
main window. CmdOrCtrl+N input that bypasses macOS NSMenu is handled by Main's
before-input-event handler using the same action, invoked after preventDefault.
Popup requests remain denied; unexpected secondary app windows are
closed and focus returns to the usable main window.

This scenario covers inheriting the selected conversation's effective workspace when creating a new Chat; selecting persisted recent, known-session, or newly browsed workspaces while the new Chat remains unbound; validating workspace availability before ACP load; deriving a newly visible local-session title atomically from its first prompt; replacing truncated cwd-only and matching synthetic UUID-date fallback titles with transcript prompts, including for the canonical main conversation after workspace resolution; recovering from deleted global or inherited workspace paths; marking unavailable non-default sidebar groups; permanently deleting their sessions after confirmation; removing every sidebar conversation owned by an Agent immediately after that Agent and its managed data are permanently deleted, clearing a successfully removed managed workspace from the new-chat workspace menu and persisted workspace metadata, with safe selection repair; binding workspaces through OpenClaw ACP cwd while pinning the canonical `agent:main:main` session to the default workspace when replay metadata is stale; targeting another agent without losing that agent's workspace or first prompt; restoring historical workspace context; renaming imported workspace display labels; navigating workspace-grouped sessions with busy, unread, and relative-time status; hiding native child rows as presentation-only while retaining their exact-key catalog records; drilling from a parent into ACP-listed direct children and returning to the direct ACP parent with deleted-target guards and exact non-cascading deletion; keeping each conversation's unsent composer text and textarea caret or selection isolated and restoring both when the user returns; browsing the effective workspace; previewing authorized local HTML and supported Office documents under their documented safety boundaries; and jumping among user questions from an overlay that leaves the conversation width unchanged. Latest exact-key Gateway catalog presence gates child actions and return-target availability without creating ACP lineage or titles.

Workspace file browsing keeps the store value `browser`; local HTML uses the shared workspace/preview surface and has no independent browser tab or toolbar. Current workspace resolution, ordering, title normalization, and file-browser behavior are documented in `harness/reference/chat-workspace-and-navigation.md`; the HTML guest contract is documented in `harness/reference/web-browser.md`; static Markdown rendering and safety requirements are documented in `harness/reference/markdown-rendering.md`; desktop compositing and interaction profiling requirements are documented in `harness/reference/electron-rendering-performance.md`.

DOCX and PPTX files are accepted as read-only inline previews only at or below the 20 MB compressed-input boundary. Scoped workspace and attachment references retain their authorized read route without naked-path fallback, while Workspace Browser retains its Host-validated absolute-path flow. PPTX visibility must preserve the single mounted PPTX viewer invariant across the kept-mounted Workspace and Preview surfaces. Workspace ownership remains in `harness/reference/chat-workspace-and-navigation.md`; the complete Office contract is `harness/reference/office-document-preview.md`.

Empty ordinary chats center the heading, installed skill shortcuts and composer. Six shortcuts (docx, xlsx, pptx, pdf, computer-use and skill-creator) render immediately, remaining disabled until availability is known. A short-lived context-scoped cache avoids repeated new-chat requests and invalidates on skill changes. Shortcuts use the existing enabled quick-access catalog and insert skill tokens without replacing drafts or sending. The running driver shortcut on the Computer operation page uses the same catalog and prepends the skill once to the editable task draft without sending it. The computer-use shortcut only inserts its token; it does not enable computer operation or grant permissions. Workspace and connection state share an attached footer, and the model picker precedes dictation/send. Existing timelines retain the bottom composer. Verify localized, narrow-window and first-send behavior in `tests/e2e/chat-home-composer.spec.ts`.

Skills management uses responsive cards with original names and descriptions, a single search/status toolbar, compact source badges and named enable switches, keyboard-operable centered detail dialogs with bounded internal scrolling and focus return, and always-visible read-only files/path/source/version metadata in details. Skill files open in a right drawer that directly wraps the shared Workspace reader and file actions; closing it preserves detail scroll and restores file-entry focus. Markdown previews in Skills and Workspace share a default-expanded, collapsible Metadata disclosure for parsed YAML/TOML frontmatter, retaining literal content, indentation and multiline values with keyboard/pointer access. Reader-owned HTML registration and per-caller slide positions preserve conversation selection. Add skills opens marketplace discovery in a dismissible dialog while preserving the local list state; unavailable capability hides the action without a marketplace request. Verify in `tests/e2e/skills-gateway-readiness.spec.ts`.

Assistant cards represent persistent configured OpenClaw agents, showing native SOUL.md excerpts, workspace directories and real session activity. Start task preserves the current draft and targets the exact agent/workspace without sending. One centered detail dialog provides editable names, full native instructions with external-change protection, inline configured/custom models and messaging entry points. Rules, long-term memory and the latest dated note use the shared Workspace reader in a right drawer, with preserved scroll and return focus. Creation may seed SOUL.md and copy initial main-agent settings once, without copying history or memory. Unavailable or read-only files remain explicit and respect existing Host API authority. Validate with `tests/e2e/agents-workspace-experience.spec.ts`, `tests/e2e/chat-execution-agent.spec.ts` and `tests/e2e/agent-deletion.spec.ts`.

Project-wide visual roles and review requirements are defined in [DESIGN.md](../../../DESIGN.md); the UI rule references that contract rather than maintaining a separate typography scale. Management page visual consistency is covered by `tests/e2e/management-page-style.spec.ts`: compact system-font headings, shared page padding and width, and contained scroll regions across Skills, Models, Agents, Channels, Cron, Settings and Computer Use in desktop and narrow dark layouts.

Models exposes same-level chat, voice, image and usage tabs, retaining developer gates for voice/image. Service rows expose saved names, hosts and model metadata without a global-default summary or default-service badges. Add/edit share bounded dialogs and connection fields; native provider IDs, API-key validation, OAuth and fallback settings retain existing semantics. Voice and image show saved summaries, with configuration in the same dialog pattern and diagnostics in advanced disclosure. Usage background refresh preserves page/filter intent; content uses shared Radix dismissal, focus containment and return focus. Cover four locales and narrow dark layouts in `tests/e2e/models-layout.spec.ts`, provider validation and lifecycle in `tests/e2e/provider-lifecycle.spec.ts`, and image configuration/clearing in `tests/e2e/image-generation-settings.spec.ts`.

Provider configuration UI separates model and authentication metadata and exposes editing and deletion as compact, always-visible icon buttons with localized hover tooltips and keyboard access. Model choices belong to assistants and tasks, not this catalog. Adding a service does not explicitly set the global default. Editing shows configured models as individual read-only list items, including imported services with model metadata but no account-level model. Creation accepts a single model ID with an explicit no-comma-list hint. Direct provider selection and the fixed add footer are covered by `tests/e2e/provider-lifecycle.spec.ts`; no changes to validation or credential storage are implied.

Model configuration tabs keep the standard page header and icon tabs, followed by explanatory subtitles without duplicate panel headings or icons. Voice and image edit actions sit in their saved-summary rows. Token usage records use a semantic table with distinct cache read/write columns, status placeholders and horizontal overflow in narrow windows.

First-launch welcome, channel configuration and issue-report dialog headings use the same sans-serif medium-weight typography as management pages. Validate with app-smoke, channels-account-id-validation and settings-issue-report Electron specs.

When no supported apps are configured, Messaging remote shows one prompt and a responsive grid of app names and local brand logos. Selecting a card opens the existing setup dialog with that app selected. Once configured, group accounts by app and show each account's own runtime status and explicit assistant binding. Use the account ID when no display name is available. Add Account opens the shared split dialog for all supported apps. Existing apps receive a new editable account ID unless the plugin manages IDs. New apps retain their first-connection flow. Switching apps keeps credentials and account IDs in separate drafts and clears validation and QR state. The app menu offers direct account setup and removal of the entire app. The row menu removes only that account. Account edits open the selected app directly. QR accounts offer a new scan. Test with `channels-supported-catalog`, `channels-feishu-credential-validation`, `channels-delete-latency` and `channels-binding-regression`.

Primary navigation exposes tasks, separate Skills and Assistants entries, AI models, messaging remote control, schedules, computer operation, and conversations. Skills and Assistants use standard management page headers without duplicate page tabs. App settings uses URL-addressable General / Advanced / About & help categories. Old settings capability URLs redirect to the standalone sidebar pages. Legacy configuration routes retain queries, developer links retain focus, and developer-only controls remain gated. Skill names and descriptions and technical protocol identifiers are preserved. Validate with `tests/e2e/settings-navigation.spec.ts` and `tests/e2e/management-page-style.spec.ts`.

Task catalog search filters eligible rows before pagination/collapse and matches display titles, assistants and workspaces. Pins are exact session keys persisted through existing Main-owned settings; pinned rows render once, missing catalog rows do not prune pins, and successful exact/bulk/assistant deletion removes their pins. Non-webchat session channels use a blue-tinted logo chip and a localized “From” tooltip; `openclaw-weixin` uses the WeChat logo while its tooltip retains the original ID, and unrecognized channels use a message-square-share icon. A non-default assistant is a separate muted violet chip after the channel icon, with a localized assignment tooltip containing its full name. Busy/unread/failure state remains independent. Task menus retain keyboard access; canonical busy/unread projections retain priority, with failure status displayed from terminal Gateway catalog state. Validate through `tests/e2e/task-sidebar-search-and-pins.spec.ts`, `tests/e2e/chat-sidebar-channel-icons.spec.ts`, and the session-attention and home-composer specs.

Execution-agent selection in the composer or Start task on an assistant card opens a fresh task for another agent before submission and synchronizes the model, skills and workspace while carrying unsent content. Attachment drafts remain in memory by session across route changes; staging completions update retained uploads after a switch, and clearing/deleting a draft removes its attachment references. Existing conversations open from the sidebar. The Agent picker shows only selection rows with labeled default models, without a footer notice or main-conversation continuation action. Sidebar rows identify non-default agents by name within workspace groups and keep default-agent rows unbadged using configured defaultAgentId; hover titles retain every owner; session ownership and history do not move when the user changes execution agents. Validate this flow with `tests/e2e/chat-execution-agent.spec.ts`.

Dropdown, select and rich picker interactions use shared Radix wrappers with centralized entrance/exit motion, reduced-motion support, focus restoration and viewport collision handling. Form selections preserve empty and disabled values; search-based skill insertion preserves drafts and caret positions.

Scrollable application panels follow the [scrolling guidance in DESIGN.md](../../../DESIGN.md#layout). When the transcript shows the return-to-bottom control, its viewport fades below the visible history while the action remains fully visible. Validate the fade and return to the latest message in `tests/e2e/chat-scroll-to-latest.spec.ts`.

Workspace and Preview share one current file and one mounted preview surface. Tree selection never changes the top-level tab based on extension; attachment and activity entries select the same shared file. The directory title belongs inside the navigation column, aligned with the single-line preview heading, without decorative pills or a repeated assistant label. File search retains parent context and explicitly covers loaded tree entries; hidden files are opt-in and folders start collapsed. Folder expansion and bounded recent paths are retained in memory per agent/workspace; current-task files use existing session activity and omit latest-deleted paths. Search/empty/truncated states remain localized. Both dividers support keyboard and pointer resizing. The split panel and drawer both maximize across the chat area beside the navigation sidebar while keeping the selected tab and file. Restore returns to the previous split width, and reopening starts at the default size. File actions use typed scoped reveal routes, and windows below 1024px use a Radix drawer. Narrow file panels switch between navigation and detail with an explicit back action. Validate the localized desktop/drawer flow, clipboard, scope isolation and current task projection in `tests/e2e/workspace-panel.spec.ts` and the workspace/artifact unit specs.

Model scope priority is task selection, then the Agent-specific model, then the global default. Agent details own Agent overrides. New assistants created in the UI explicitly select a model as part of creation. Legacy inherited models are displayed as effective values without resetting, migrating or materializing them. Native defaults and existing fallback blocks stay intact. Opening, cancelling or browsing model controls never writes an Agent model. Assistant and task controls share ModelPicker. The composer never mutates Agent models or clears unavailable Agent configuration while browsing. Blank tasks retain model choices locally until the first prompt; existing tasks use Main-owned Gateway sessions.patch, and reads use an exact session-key match from sessions.list. A failed model selection blocks prompting with stale choices and preserves unsent text. Verify native write boundaries in tests/unit/model-selection-service.test.ts and task persistence, navigation and first-send order in tests/e2e/chat-model-picker.spec.ts.

The chat model picker groups configured models by provider and shows the effective thinking level on the trigger when available. The panel stays open when choosing a model. The thinking controls stay below the scrolling list and use the selected model's current OpenClaw profile.

The task and scheduled-task composers share a Lexical plain-text editing core with atomic skill tokens. Leading slash suggestions use the shared Radix floating layer and retain editor focus. The chat Skills button opens the same full-width panel with a full-width search field. Both entries support arrow-key navigation, Enter to insert, and Escape to dismiss. Both match the composer width and stay aligned when the window resizes, as defined in [DESIGN.md](../../../DESIGN.md#interaction-and-reuse). Preserve the plain-text prompt boundary, per-session drafts and selections, undo isolation, IME safety, attachments, dictation and existing SKILL.md preview. See the [task composition checks](../tasks/desktop-ui-refinement.md#task-composition). Chat groups common OpenClaw commands above skills. Use the active session’s ACP command list when advertised. Choosing a command inserts editable text without submitting. Typing a complete native command dismisses the picker and allows Enter or the send button. Keep the dedicated skills button and scheduled-task menu scoped to skills.
