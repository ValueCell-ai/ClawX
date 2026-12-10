---
id: merge-main-clipboard-lexical-20261211
title: Merge main clipboard recovery with the Lexical composer
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Integrate current origin/main changes without losing either native clipboard-path recovery or the existing Lexical composer and sidebar behavior.
touchedAreas:
  - .github/**
  - README*.md
  - electron/**
  - harness/**
  - package.json
  - patches/**
  - pnpm-lock.yaml
  - scripts/**
  - shared/**
  - src/**
  - tests/**
expectedUserBehavior:
  - Pasting a copied folder or file recovers a matching native clipboard path and stages it in the current conversation.
  - Pasting screenshots, plain text and Lexical skill tokens retains the existing composer behavior.
  - The composer does not send while clipboard recovery or attachment staging is pending.
  - Conversation scroll fades, sidebar session status, and model and skill controls remain intact.
  - Main's Windows scheduled-worker, plugin publication, startup and upgrade fixes remain present.
requiredProfiles:
  - fast
  - comms
  - e2e
requiredRules:
  - renderer-main-boundary
  - backend-communication-boundary
  - host-api-fallback-policy
  - attachment-access-safety
  - acp-chat-state-and-history
  - ui-i18n-design-tokens
  - comms-regression
  - docs-sync
requiredTests:
  - tests/unit/composer-editor.test.tsx
  - tests/unit/chat-input.test.tsx
  - tests/unit/clipboard-file-paths.test.ts
  - tests/unit/collect-dropped-files.test.ts
  - tests/unit/session-status-reconciliation.test.tsx
  - tests/e2e/lexical-composer.spec.ts
  - tests/e2e/chat-acp-attachments.spec.ts
  - tests/e2e/chat-scroll-to-latest.spec.ts
  - tests/e2e/chat-sidebar-channel-icons.spec.ts
acceptance:
  - Keep the Lexical editor and atomic skill tokens; adapt clipboard recovery to its paste boundary without restoring the superseded textarea implementation.
  - Read paths only through the existing Main-owned host API and stage them only when their names match the current paste.
  - Preserve ordered placeholders, attachment removal, session-bound drafts and send blocking across asynchronous recovery.
  - Replace temporary attachment identifiers with Main's registered staging identifiers after success so attachment access can be authorized.
  - Retain upstream tests and changes for the clipboard API and Windows worker lifecycle; do not silently discard either side of a conflict.
  - Keep the scroll fade and the upstream viewport-based scroll assertions together.
docs:
  required: true
---

The touched areas cover the incoming main merge, not a new transport policy.
Use the existing upstream clipboard recovery task and attachment-safety rules as
the authority for validation, while the Lexical composer owns editing and paste
handling. Host-global clipboard tests require their exclusive policy and must not
overwrite the user's clipboard during local verification without consent.
