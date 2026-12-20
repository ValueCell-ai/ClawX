---
id: optimize-usage-and-question-directory
title: Defer token history reads and question directory titles
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Avoid hidden usage scans on model configuration pages and repeated question segmentation while streaming.
touchedAreas:
  - electron/**
  - src/pages/Chat/**
  - src/pages/Models/**
  - tests/unit/**
  - tests/e2e/**
  - vite.config.ts
  - harness/**
expectedUserBehavior:
  - The visible Usage tab loads current statistics without blocking Electron Main or duplicating concurrent reads.
  - The question directory preserves ordering, navigation and Unicode titles while chat streams.
requiredProfiles:
  - fast
  - comms
requiredRules:
  - renderer-main-boundary
  - backend-communication-boundary
  - comms-regression
  - docs-sync
requiredTests:
  - pnpm exec vitest run tests/unit/token-usage-scan.test.ts tests/unit/token-usage-worker.test.ts tests/unit/models-page.test.tsx tests/unit/chat-question-directory.test.tsx
  - pnpm run typecheck
  - pnpm run perf:chat
  - pnpm run comms:replay
  - pnpm run comms:compare
acceptance:
  - Use the existing typed host boundary, a background worker, and one read-only database connection per agent per scan.
  - Preserve SQLite transcripts and archives, legacy JSONL fallback, limits and changed history on subsequent refresh.
  - Do not segment questions for a closed directory or repeat work on unchanged titles during a stream.
  - Verify with isolated fixtures and local performance measurements.
docs:
  required: true
---

See [SQLite consumers](../../reference/openclaw-upgrade-repairs.md#sqlite-consumers) and
[rendering performance](../../reference/electron-rendering-performance.md).
