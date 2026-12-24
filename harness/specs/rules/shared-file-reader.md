---
id: shared-file-reader
title: Shared file reading with independent caller state
type: ai-coding-rule
appliesTo:
  - chat-workspace-and-navigation
  - gateway-backend-communication
---

Skill files, assistant workspace files and conversation workspace files use the same FilePreviewSurface and read-only
renderers, header and authorized file actions. Skill-detail files use a right Sheet
that only wraps FilePreviewSurface. Assistant details embed FilePreviewSurface
beside a file tree in the same SplitPanelLayout used by service configuration;
do not open another drawer or dialog. Neither caller may duplicate file headers,
loaders or format viewers, or navigate to Chat. Keep the skill detail scroll
position when its drawer closes; Escape dismisses an open menu before the drawer
and returns focus to the originating file. Preserve its shared Sheet exit animation.
Assistant file selection keeps the tree scroll position. Narrow layouts offer a
back action from preview to tree and restore focus to the selected file. Pending
SOUL.md drafts survive file and tab changes, and file refresh reloads the shared
preview without resetting tree expansion or selection.
Caller-owned SOUL.md drafts use the reader body's override slot. The shared
title/path header remains mounted with the same geometry while its actions switch
from Edit to Cancel/Save. Keep the plain-text editor aligned with Markdown content
insets instead of building a separate title bar or an inset textarea card.

Markdown frontmatter uses the shared MarkdownPreview disclosure in every reader. Keep it expanded by default and allow manual collapse, expose complete literal YAML/TOML content, preserve indentation and multiline values, and omit the disclosure when no frontmatter is present.

Selection, slide positions and return targets belong to the caller. Skill and assistant reading
must not mutate conversation selection or change the active workspace. Hidden
readers must not mount PPTX parsers.

HTML registers its own file, anchor and active status independently of conversation
state. Only the selected reader owns a native guest, inside its own DOM and React
modal context. Inactive HTML is hidden and inert; unmount releases ownership.
Obsolete cleanup cannot clear a different reader. Preserve Main-owned URL and
navigation policy and the existing Host API authority for every file source.
