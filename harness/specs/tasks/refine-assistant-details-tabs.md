---
id: refine-assistant-details-tabs
title: Organize assistant details around overview and files
scenario: gateway-backend-communication
scenarios:
  - chat-workspace-and-navigation
taskType: runtime-bridge
intent: Provide native configuration editing and shared file previews in assistant details.
touchedAreas:
  - src/pages/Agents/**
  - src/lib/agent-workspace.ts
  - src/components/ui/split-panel-layout.tsx
  - src/components/settings/ModelConfigPanels.tsx
  - src/components/file-preview/FilePreviewSurface.tsx
  - src/components/file-preview/FilePreviewBody.tsx
  - src/components/common/ModelPicker.tsx
  - src/pages/Channels/index.tsx
  - src/components/channels/ChannelLogo.tsx
  - shared/i18n/locales/*/agents.json
  - tests/e2e/agents-workspace-experience.spec.ts
  - tests/unit/agents-page.test.tsx
  - tests/unit/agent-workspace.test.ts
  - tests/e2e/provider-lifecycle.spec.ts
  - tests/e2e/markdown-file-preview.spec.ts
  - harness/**
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - DESIGN.md
expectedUserBehavior:
  - Assistant cards expose management and start-task actions without invented descriptions or activity.
  - A bounded details dialog separates overview and profile files with shared Radix tabs.
  - Name and model are staged in the overview and saved through the footer; full SOUL.md editing remains separately saved with conflict and unsaved-change protection.
  - Assistant models are selected from configured options; an existing external model remains visible and unchanged until an explicit selection.
  - Starting a task from the assistant list preserves drafts and uses the selected assistant and workspace without sending.
  - Skills remain managed on the dedicated skills page; assistant details do not present a workspace scan as effective agent permissions.
  - Files and memory reuses the add-service split layout with a compact file tree on the left and the shared Workspace reader embedded on the right, without another drawer or dialog.
  - The tree includes standard context files and a collapsible memory directory with the complete newest-first daily-memory index.
  - SOUL.md is selected initially when available. Narrow windows switch between the file tree and preview using an accessible back action.
  - Profile navigation stays above the file tree, letting the preview begin immediately below the dialog header; there is no dedicated refresh button.
  - Overview and profile tabs retain the same positions when switching views, including with longer localized labels.
  - Files refresh on entering the profile tab and after saving. SOUL.md editing replaces only the reader body, preserving the shared title/path header and body insets.
  - Cancel and Save replace Edit in the same reader header; file changes and tab changes preserve unsaved instruction drafts.
requiredProfiles:
  - fast
  - comms
  - e2e
requiredRules:
  - assistant-workspace-identity
  - shared-file-reader
  - renderer-main-boundary
  - backend-communication-boundary
  - ui-i18n-design-tokens
  - docs-sync
requiredTests:
  - tests/e2e/agents-workspace-experience.spec.ts
  - tests/unit/agents-page.test.tsx
  - tests/unit/agent-workspace.test.ts
  - tests/e2e/provider-lifecycle.spec.ts
  - tests/e2e/markdown-file-preview.spec.ts
acceptance:
  - No new transport, runtime configuration or migration is introduced.
  - File read failures have localized states; tools and sandbox are never guessed from a skill list.
  - Tabs preserve unsaved drafts; leaving the dialog retains existing discard confirmation.
  - All labels support en, zh, ja and ru and the dialog remains bounded in narrow windows.
  - A long daily-memory list does not grow the dialog. The shared split layout owns navigation scrolling and the existing reader owns preview scrolling.
  - File rows select the embedded reader without external-link arrows; listing reads metadata only and file bodies load through the existing authorized reader on demand.
  - Existing provider dialogs keep their split dimensions, scrolling and actions after extracting the shared layout.
  - An unreadable memory directory is distinct from an empty list and does not hide readable context files.
docs:
  required: true
---

The overview uses compact labeled rows; profile files remain in their own tab.
