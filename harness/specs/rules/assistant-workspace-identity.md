---
id: assistant-workspace-identity
title: Persistent assistant identity uses native OpenClaw workspace files
type: ai-coding-rule
appliesTo:
  - chat-workspace-and-navigation
  - gateway-backend-communication
---

Configured agents are persistent assistant identities. Keep session tasks and temporary
subagent runs separate from the configured roster. Starting an assistant task must
use existing chat ownership and workspace selection, preserve drafts and never send
a prompt automatically. Draft attachments stay in memory across route changes,
remain scoped to their session and transfer with a preserved draft; in-flight staging
must finish in the retained draft even if its original input unmounts. Derive activity
only from real session data.

Work style lives in SOUL.md and operating rules in AGENTS.md. Read and write through
the existing Host API file authority, honor read-only/error states, and preserve full
native file content when editing. Do not invent a separate role/profile database.
Creation instructions seed only the newly provisioned workspace and participate in
the existing provisioning rollback. Reject known instruction conflicts before
publishing the roster. On provisioning failure, use the same serialized deletion
path as explicit removal. Recheck the entry and its ownership first. Keep the
files if the entry changed or deletion was not confirmed.
A copy of initial settings is not live inheritance
of the workspace, conversation history or durable memory.

Embed the shared Workspace reader beside the file tree in assistant details.
Reuse service configuration's SplitPanelLayout rather than adding a drawer,
another modal or a second file reader.

Deletion of a live Agent uses the Main coordinator's native `agents.delete`
lifecycle operation, with `deleteFiles: false` so ClawX can retain unmanaged and
shared workspaces. Never remove a live roster entry through config.set or bypass
a rejected native deletion with file writes. Keep main and shared-data-owner
protections and clean files only after native confirmation.
Keep one centered settings dialog with model controls in the same layer; expose
important actions to keyboard users, retain destructive confirmation and use all locales.

Assistant details use overview and files/memory tabs. Tab changes
preserve unsaved drafts; overview name and model changes are saved through the footer,
while native instruction files retain their own save and conflict handling. Closing
requires confirmation if either kind of draft is unsaved. Do not present the workspace
quick-access skill list as an agent-specific skill or permissions report.
Assistant model selectors display the selected provider alongside the model name,
including when different providers offer identically named models.
Keep the overview focused on editable identity and model, workspace and messaging;
show native working-style content in the files/memory tab instead of duplicating an excerpt.
The files/memory tab uses a compact tree of standard context files and a collapsible
memory directory containing the complete newest-first index of dated notes.
Select SOUL.md initially when available and render selected files in the shared
reader on the right. Narrow windows switch between tree and preview using a back
action that restores the selected file's focus. Adding notes must not grow the
dialog or introduce nested scrollbars. Load note metadata through the existing
file client and read bodies on selection. Keep tree scroll, expansion and pending
instruction drafts across file and tab changes. Keep an unreadable memory directory
distinct from an empty list without hiding readable context files.
Section tabs belong above the tree, allowing the reader to start directly below
the dialog header. Overview uses the same tab container width and insets so both
tabs remain in the same positions when switching views. Refresh on entering files/memory and after saves, without a
dedicated refresh button. SOUL.md editing replaces only the shared reader body:
keep the same title/path header and content insets, and show Cancel/Save in its
header instead of Edit. Retain existing instruction conflict and read-only checks.
Select assistant models from configured provider options. Preserve and display an existing
external model reference in full even when it is absent from the list; opening or closing
the dialog must not rewrite it. Only an explicit configured-model selection changes it.
Assistant cards show labeled model, profile directory and messaging entry points rather
than presenting an arbitrary SOUL.md excerpt as a summary. Keep full account information
available in assistant details when the card summarizes multiple bound accounts.
