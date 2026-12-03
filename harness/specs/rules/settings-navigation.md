---
id: settings-navigation
title: Categorized settings and task-oriented navigation
type: ai-coding-rule
appliesTo:
  - chat-workspace-and-navigation
---

Primary navigation MUST expose tasks, separate Skills and Assistants entries, AI models, messaging remote
control, schedules, and computer operation. App settings MUST group General, Advanced,
and About/help preferences. Developer tools remain inside Advanced settings; capability
configuration MUST NOT be duplicated as settings categories.

Skills and Assistants MUST open their own URLs and highlight only their own sidebar
entry. Each page uses the same title, subtitle, action placement and gutters as
other management pages. Do not duplicate sidebar navigation as in-page tabs or add
a single-option My skills sub-navigation. Keep
local skill search and status filters in one toolbar; marketplace discovery opens
from its capability-gated action without replacing the local browsing state.

Settings categories MUST use horizontal page tabs, be URL-addressable and keyboard-accessible,
and keep the category controls in a single scroll area beneath the tabs.
Advanced settings use two collections: service/privacy and developer tools.
Proxy, runtime and diagnostic controls are unboxed rows inside the gated tools
collection, not independent one-item cards or headings. Use consistent setting
rows and compact actions, preserve proxy drafts when folding protocol overrides,
and show diagnostic output only after it is requested. Do not nest decorative
cards or turn numerical diagnostic metrics into status badges.
Legacy routes and developer deep links MUST preserve intent and query
parameters. Moving configuration MUST NOT enable permissions or bypass developer gates.

User-facing product terminology MUST use localized labels. Protocol identifiers,
Discord channel IDs, provider User-Agent headers, skill names, and skill descriptions
MUST retain their exact technical meaning.
