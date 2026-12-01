---
id: use-native-agent-deletion
title: Delete running agents through the native lifecycle RPC
scenario: gateway-backend-communication
scenarios:
  - chat-workspace-and-navigation
taskType: runtime-bridge
intent: Stop removing live Agent entries through config.set, which OpenClaw rejects, while preserving ClawX workspace and channel cleanup safeguards.
touchedAreas:
  - electron/gateway/config-delivery.ts
  - electron/utils/agent-config.ts
  - tests/unit/gateway-config-delivery.test.ts
  - tests/unit/agent-config.test.ts
  - tests/e2e/agent-deletion.spec.ts
  - tests/unit/host-services.test.ts
  - harness/**
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
expectedUserBehavior:
  - Confirming deletion of a disposable assistant succeeds without the config.set agent-removal error.
  - Running Gateway deletion uses agents.delete with deleteFiles false; ClawX retains its narrower managed-workspace cleanup policy.
  - The coordinator serializes deletion and validates the current runtime configuration before sending the destructive RPC.
  - Rejected or uncertain native deletion never falls back to rewriting the config file or removing local directories.
  - Starting, reconnecting, or stopping Gateways do not enter the offline deletion path.
  - A stopped Gateway retains the existing coordinated offline deletion and main/shared-owner protections.
  - Successful deletion preserves channel-account cleanup, authoritative snapshots, session catalog reconciliation, and workspace-menu cleanup.
requiredProfiles:
  - fast
  - comms
  - e2e
requiredRules:
  - openclaw-config-delivery
  - renderer-main-boundary
  - backend-communication-boundary
  - assistant-workspace-identity
  - comms-regression
  - docs-sync
requiredTests:
  - tests/unit/gateway-config-delivery.test.ts
  - tests/unit/agent-config.test.ts
  - tests/unit/host-services.test.ts
  - tests/e2e/agent-deletion.spec.ts
acceptance:
  - No Renderer transport or deletion payload changes are required.
  - Main and protected credential/session-store owners remain undeletable.
  - No runtime or workspace files are removed before native deletion succeeds.
  - Native removal does not receive a blanket Gateway restart or a second roster-removal config.set.
  - Ordinary configuration mutations retain their existing retry and fallback policy.
docs:
  required: true
---
