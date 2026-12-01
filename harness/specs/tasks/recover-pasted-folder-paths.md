---
id: recover-pasted-folder-paths
title: Recover pasted folder paths from the OS clipboard
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Stage a pasted folder or file from its real OS path, and ignore a clipboard list that does not match the paste.
touchedAreas:
  - electron/services/files-api.ts
  - electron/utils/clipboard-file-paths.ts
  - shared/host-api/contract.ts
  - src/lib/host-api.ts
  - src/lib/collect-dropped-files.ts
  - src/pages/Chat/ChatInput.tsx
  - tests/unit/clipboard-file-paths.test.ts
  - tests/unit/chat-input.test.tsx
  - tests/unit/collect-dropped-files.test.ts
  - tests/e2e/chat-acp-attachments.spec.ts
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - harness/specs/scenarios/acp-chat-experience.md
  - harness/specs/rules/attachment-access-safety.md
  - harness/reference/acp-attachment-access-control.md
  - harness/specs/tasks/reference-local-file-attachments.md
  - harness/specs/tasks/recover-pasted-folder-paths.md
  - .github/workflows/electron-e2e.yml
requiredProfiles:
  - fast
  - comms
requiredRules:
  - renderer-main-boundary
  - host-api-fallback-policy
  - attachment-access-safety
  - docs-sync
requiredTests:
  - tests/unit/clipboard-file-paths.test.ts
  - tests/unit/chat-input.test.tsx
  - tests/unit/collect-dropped-files.test.ts
  - tests/e2e/chat-acp-attachments.spec.ts
expectedUserBehavior:
  - Pasting a copied folder stages that folder instead of showing an Error chip.
  - The composer does not send until that pasted folder path has been recovered.
  - Pasting a screenshot still sends the image bytes.
  - A clipboard list with extra or different names is not attached in place of the paste.
acceptance:
  - The renderer reads clipboard paths only through hostApi.files.readClipboardPaths.
  - Returned paths are absolute and still exist. Windows multi-file copies use the shell file-drop list, macOS uses pasteboard file URLs, and Linux reads text/uri-list and the GNOME copied-files format.
  - A clipboard path list is staged only when its file names match the pasted items.
  - Paste recovery registers staging placeholders and blocks send until the clipboard read finishes.
docs:
  required: true
  paths:
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
    - harness/specs/scenarios/acp-chat-experience.md
    - harness/specs/rules/attachment-access-safety.md
    - harness/reference/acp-attachment-access-control.md
---

Use this spec when changing how the composer recovers native paths for pasted files and folders.
