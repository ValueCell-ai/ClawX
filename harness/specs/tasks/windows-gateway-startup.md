---
id: windows-gateway-startup
title: Reduce startup work and bound temporary worker memory on packaged Windows
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Reuse verified bundled modules and avoid overlapping idle work while keeping Gateway admission and account state intact.
touchedAreas:
  - electron/gateway/**
  - electron/utils/**
  - scripts/after-pack.cjs
  - scripts/gateway-*
  - tests/*.test.mjs
  - tests/e2e/chat-run-state-events.spec.ts
  - tests/e2e/chat-acp-attachments.spec.ts
  - tests/e2e/fixtures/electron.ts
  - .github/workflows/check.yml
  - harness/specs/**
  - harness/reference/windows-gateway-startup.md
  - docs/*/architecture.md
expectedUserBehavior:
  - Windows startup uses the installed package and continues from the original files if its cache is unavailable.
  - The first session, model list and CLI remain available after temporary readers retire.
  - Existing profiles keep their scheduled jobs, credentials and admission checks.
requiredProfiles:
  - fast
  - comms
requiredRules:
  - backend-communication-boundary
  - openclaw-runtime-child-processes
  - openclaw-upgrade-persistence
  - comms-regression
  - docs-sync
requiredTests:
  - tests/acp-worker-compat.test.mjs
  - tests/cli-completion.test.mjs
  - tests/desktop-startup.test.mjs
  - tests/unit/uv-setup.test.ts
  - tests/gateway-boot-overlap.test.mjs
  - tests/gateway-cache.test.mjs
  - tests/gateway-startup-reads.test.mjs
  - tests/gateway-worker-memory.test.mjs
  - tests/unit/openclaw-utility-process.test.ts
  - tests/unit/gateway-ready-fallback.test.ts
  - tests/e2e/chat-run-state-events.spec.ts
  - tests/e2e/chat-acp-attachments.spec.ts
acceptance:
  - Compare the reference and cached Gateway using fresh temporary profiles, plugin and RPC inventories, and a readiness-bound cache check.
  - Exercise corrupted cache fallback, Worker arguments, and reader retirement while preserving the non-Windows paths.
  - Verify the packaged Gateway can start twice using the legacy 0.6.1 cron fixture.
  - Verify live image generation before delayed transcript delivery on both receipt paths, including macOS.
  - Confirm the OS clipboard supplies the pasted directory to path staging and that screenshots still use buffer staging.
docs:
  required: true
  paths:
    - docs/en-US/architecture.md
    - docs/zh-CN/architecture.md
    - docs/ja-JP/architecture.md
    - docs/ru-RU/architecture.md
    - harness/reference/windows-gateway-startup.md
---

See [Windows Gateway startup](../../reference/windows-gateway-startup.md) for validation and maintenance.
