---
id: acp-chat-experience
title: ACP Chat Experience
type: user-visible-flow
ownedPaths:
  - shared/acp-chat/**
  - shared/host-api/contract.ts
  - shared/file-preview/**
  - electron/services/acp-chat-service.ts
  - electron/services/acp-error.ts
  - electron/services/sessions-api.ts
  - electron/services/acp-session-access-registry.ts
  - electron/services/acp-trace.ts
  - electron/services/attachment-access.ts
  - electron/services/attachment-open-with.ts
  - electron/services/files-api.ts
  - electron/main/index.ts
  - resources/scripts/attachment-open-with.ps1
  - src/lib/acp/**
  - src/lib/file-preview-client.ts
  - src/lib/file-preview-capabilities.ts
  - src/lib/generated-files.ts
  - src/components/file-preview/**
  - src/stores/acp-chat-session.ts
  - src/stores/settings.ts
  - src/pages/Chat/**
  - src/pages/Settings/Preferences.tsx
  - tests/unit/acp-*.test.ts
  - tests/unit/acp-*.test.tsx
  - tests/unit/sessions-api-workspace.test.ts
  - tests/unit/attachment-open-with.test.ts
  - tests/unit/attachment-open-with-native.test.ts
  - tests/e2e/chat-acp-inline-timeline.spec.ts
  - tests/e2e/chat-acp-internal-replay.spec.ts
  - tests/e2e/fixtures/acp-native-replay.ts
  - tests/e2e/chat-acp-attachments.spec.ts
  - tests/e2e/chat-file-changes.spec.ts
  - tests/e2e/chat-run-state-events.spec.ts
  - tests/unit/acp-chat-components.test.tsx
  - tests/e2e/chat-streamdown-rendering.spec.ts
  - tests/e2e/chat-markdown-file-links.spec.ts
  - tests/e2e/chat-code-block-wrap.spec.ts
  - tests/e2e/chat-assistant-markdown-plain.spec.ts
  - tests/e2e/hardware-acceleration.spec.ts
  - tests/e2e/renderer-performance.spec.ts
  - harness/specs/tasks/acp-session-plan-indicator.md
  - tests/unit/acp-current-plan.test.ts
  - tests/unit/acp-session-plan.test.tsx
  - tests/unit/chat-input.test.tsx
  - tests/unit/chat-acp-inline-timeline.test.tsx
requiredProfiles:
  - fast
  - comms
conditionalProfiles:
  e2e:
    - ACP timeline presentation changes
    - Chat Markdown rendering, syntax highlighting, or animation changes
    - send, cancel, permission, media, or history behavior changes
requiredRules:
  - renderer-main-boundary
  - acp-chat-state-and-history
  - acp-compatibility-content-safety
  - attachment-access-safety
  - diagnostics-trace-safety
  - session-workspace-authority
  - tool-derived-file-safety
  - office-preview-safety
  - ui-i18n-design-tokens
  - markdown-rendering-safety-and-performance
  - electron-rendering-performance
  - comms-regression
  - docs-sync
---

ACP Chat covers session load, prompt, cancel, permission, replay, timeline reduction, assistant-turn presentation and whole-turn duration, standard ACP attachments, bounded generated-media, confirmed internal-UI message-tool file delivery, OpenClaw MEDIA compatibility, and Chat-specific diagnostics. Multi-stage assistant replies remain ordered across tool calls, and the terminal whole-run aggregate is not appended twice. A live or replayed assistant `MEDIA:` line correlated with fresh image-generation context is hydrated in that assistant message and the raw directive is hidden; unrelated assistant `MEDIA:` prose remains ordinary text. Tool cards give every `write` call a localized Write label and Save icon, and every `sessions_spawn` call a localized Spawn subagent label and Bot icon regardless of runtime arguments. Code-bearing `exec` calls show Run code with a code icon, shell-command `exec` keeps Run command, and `ls` shows List files with a file-list icon; structured input takes precedence over title-only replay hints. File, execution, web, memory and personal instructions, subtask and skill calls, and Code Mode and Tool Search controls use localized action labels and icons. Historical `bash` and `cron` cards use the corresponding execution and scheduled-task presentations, with recorded arguments and results available on expansion. Once the active conversation has messages, finite positive ACP `usage_update` metadata appears as a context-usage ring beside the model selector. Its progressbar semantics and hover/focus tooltip report the bounded percentage and used/total Token counts in K, while missing or malformed values stay hidden. When the active model changes, the used count remains ACP-owned but the meter immediately adopts the effective context window from the typed agent snapshot so an old usage update cannot leave the previous model's limit visible. The user-visible attachment flow includes attachment-scoped preview, system open, selected-application open, reveal actions, and a first-position built-in Preview action for eligible local HTML, with platform discovery limited to macOS and Windows. Native drag/drop and file-picker attachments reference their canonical source files without creating ClawX staging duplicates; native path-backed images stay ACP resource links instead of being rematerialized by OpenClaw under `media/inbound`, and source edits, moves, and deletion therefore follow live-reference semantics. A paste whose names match the OS clipboard file list is registered as the same live canonical path as drag-and-drop, and a longer or different clipboard list is not substituted. Screenshots and other pathless bytes still use protected Main-owned staging and inline image blocks. Authorized local DOCX/PPTX attachments within the Office limit use scoped Preview; remote, legacy, and over-limit Office attachments retain scoped system/external-open behavior. User-selected directories remain system-open-only targets: Main may open the directory after session-scoped revalidation, but directory contents are not read, enumerated, previewed, or exposed to Open With.

Hovering over a completed assistant turn or focusing a control inside it reveals its local completion time once alongside the copy action, after attachments and file activity. Omit the timestamp while streaming or when timing is unavailable. Expanding or collapsing activity preserves this single timestamp.

On cold start, the composer opens a local draft with no ACP history or usage.
The first send creates a distinct conversation. Older conversations, including
the main session, are opened from the sidebar and replay their own history.

Native transcript replay must honor `display: false` and user control provenance
(`internal_system` / `inter_session`, including legacy `inputProvenance`) before
creating ACP content. The policy applies equally to absent/incomplete-ledger
fallback, complete-ledger tail imports and replay baselines; internal inputs do
not create visible user bubbles or media-turn boundaries. Real user messages
containing the same words and subsequent assistant/tool output remain intact.
Hidden assistant and tool outputs cannot return through attachment or image
caption supplements, and they cannot extend visible-turn timing. Internal
image-generation user triggers retain their bounded metadata-only role.
See [internal control replay evidence](../../reference/acp-internal-control-replay.md).

When OpenClaw dispatches image generation in the background, Chat keeps the
generation indicator visible after the initial acknowledgment. The completed
image appears in the originating assistant turn and is visible again when the
conversation is reopened, including when only the transcript contains the result.
In both views the assistant's acknowledgment precedes the generated image.
If a file read or shell command prints an image task acknowledgment, its output
stays on the ordinary tool card and the composer remains available after the run.

If a send guard rejects a prompt, session loading fails, or sending fails, Chat
retains the submitted prompt in its conversation for the current app session and
marks it with a red exclamation point. The user can return after provider
sign-in and retry the prompt without retyping it. Each retry runs the send guards again.

After Gateway restart, a new prompt waits for ACP's own authenticated connection
and subscription recovery, with a default 60-second admission deadline and working
cancel/supersede behavior. Main's gatewayReady alone does not release the wait.
Protocol failures show bounded sanitized details and codes; reconnect timeouts add
a localized explanation. See
[ACP connection readiness](../../reference/acp-chat.md#gateway-reconnect-admission-and-errors).

Main owns ACP transport, routing, transcript retrieval and timing extraction, workspace grants, and session/generation-scoped attachment authorization. Timing extraction treats trusted internal inter-session and restart-recovery user records as control metadata, not visible turn boundaries. Renderer owns the in-memory timeline, bounded compatibility and timing alignment, attachment presentation, and display grouping, including user-image thumbnails and user-selected source-path labels. The composer plan indicator is a Renderer-only projection of replayed structured `update_plan` `ToolCallItem.input` values in the active timeline. ACP replay remains authoritative for historical turns and content; transcript-derived timing may only annotate an unambiguously matched ACP turn. Standard ACP content remains preferred over compatibility projections, and incidental tool paths never enter the attachment pipeline.

Completed replies follow the [Conversation replies design rules](../../../DESIGN.md#conversation-replies). Validate thought folding after the last tool and in tool-free replies, individual thought disclosures in both modes, direct tool details inside the per-turn disclosure, grouping in Detailed, the saved preference after a renderer reload, and inline fallbacks during execution and for turns without trailing reply text.
Verify that opening a long process or tool keeps its trigger in place. Check that long input and output lines wrap under distinct labels and that returning to the bottom resumes following new content.

Explicit local file links in assistant Markdown are clickable in live and replayed messages. They remain presentation-only links, not synthesized ACP resource blocks or attachment recovery evidence. Only a user click invokes `hostApi.files.resolveAttachment` with the current session key and generation. A successful Main resolution permits the existing scoped Preview or system-open flow; stale results are discarded. Remote file authorities and unsafe protocols remain filtered, ordinary web links remain inert, and neither code examples nor bare paths become file actions.

Known OpenClaw 2026.10.5 follow-ups (deferred tool UI coverage and intermediate assistant text absent from ACP replay) are recorded in [Chat compatibility follow-ups](../../reference/openclaw-2026-10-5-upgrade.md#chat-compatibility-follow-ups). That observation record distinguishes proven replay omissions from unverified live-event causes and does not authorize a parallel transcript-based Chat history.

[Live patch verification](../../reference/openclaw-patch-live-verification.md) records real-model restart, replay, cancellation, subagent and compaction observations on the 2026.10.5 port. Reproduced failures and existing compensations refine the static port map; pending repairs are not implemented by that evidence record.

The durable architecture, exceptions, access boundary, file-activity separation, Office preview behavior, Markdown rendering, Electron rendering performance policy, and validation anchors are documented in `harness/reference/acp-chat.md`, `harness/reference/acp-generated-media-and-diagnostics.md`, `harness/reference/acp-attachment-access-control.md`, `harness/reference/openclaw-file-activity.md`, `harness/reference/office-document-preview.md`, `harness/reference/markdown-rendering.md`, and `harness/reference/electron-rendering-performance.md`.


Offline completion replay is covered by
[fix-openclaw-2026-10-5-acp-offline-replay](../tasks/fix-openclaw-2026-10-5-acp-offline-replay.md).
OpenClaw reconciles newer native transcript records into its own ledger atomically;
ClawX preserves the existing ACP-only content boundary. Validate repeated loads,
subsequent prompts, process reload, concurrent readers, transactional failure and
buffered live-event overlap, plus Electron navigation and reload behavior.

Compaction lifecycle coverage is maintained by
[fix-openclaw-2026-10-5-acp-compaction](../tasks/fix-openclaw-2026-10-5-acp-compaction.md).
Validate native /compact and recovery producers, exact-session operation delivery,
pending and passive ACP projections, replay overlap and in-place Electron markers.

Repeat an image prompt while history still ends at an earlier request. The
earlier task must not block input. Confirm that a start from the new send can
still become active. After a failed model change, reset the conversation with
the same key and verify that late failures cannot block the new conversation.
