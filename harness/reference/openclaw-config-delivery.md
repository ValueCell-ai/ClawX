# OpenClaw Config Delivery

ClawX bundles OpenClaw 2026.10.10. OpenClaw owns the field-level decision between a no-op snapshot update, hot application, subsystem restart, and in-process Gateway restart.

## Ordinary configuration changes

Provider, channel, skill, proxy, image-generation and plugin-install helpers submit replayable edits to one Main-owned coordinator. [Assistant lifecycle operations](#assistant-lifecycle) use a separate write path on the same queue. For ordinary edits the coordinator chooses the baseline and commits as follows.

1. If Gateway is running, call `config.get` and require its runtime-shaped `config` object and `hash`. The coordinator accepts `raw` only as a compatibility fallback for older responses.
2. Clone the runtime-shaped config, apply the mutator, and call `config.set` with the serialized result and `baseHash: hash`. Using source-shaped `raw` as the preferred baseline can misalign redacted secret paths with OpenClaw's runtime-shaped restore baseline.
3. Allow one retry from a fresh `config.get` if the base hash changed or OpenClaw reports a partial publication identity conflict and confirms rollback. Reapply the original edit with the new hash. Surface other publication errors, including unconfirmed rollback. If `config.set` durably wrote the exact requested snapshot but its response was lost when OpenClaw began a native code-1012 reload, verify that persisted snapshot after Gateway leaves running state and accept the existing commit without replaying it. If that loss cannot be verified, replay the mutator against the durable file and restore any `__OPENCLAW_REDACTED__` fields from the pre-mutator file snapshot before persisting.
4. Treat success as converged and do not send `SIGUSR1` or schedule a redundant ClawX process replacement.
5. If Gateway is stopped or starting, apply the same mutator to `resolveOpenClawConfigPath()` under the shared config lock and do not start the Gateway.

Only the coordinator may commit these edits. The coordinator prevents a locally read stale snapshot from overwriting concurrent Gateway or CLI config changes.

## Assistant lifecycle

OpenClaw owns assistant identity and retirement. A roster entry alone cannot establish that an assistant can run. OpenClaw also tracks retirement and pending cleanup in SQLite. Recreating an entry through `config.set` can leave the ID retired. ClawX therefore follows the [assistant identity rule](../specs/rules/assistant-workspace-identity.md) even when an ordinary edit could fall back to disk.

Main builds list views from one configuration snapshot. Offline access to the roster is read-only. `withAgentGateway` serializes writes with ordinary configuration changes and checks the same ready Gateway connection before every RPC. The legacy roster conversion at startup only migrates existing configuration to the supported schema.

### Identity and files

- `agents.create` derives its ID from its name. Pass a fresh `agent-<UUID>` and a new `workspace-<id>` under the OpenClaw state directory, then set the Unicode display name through `agents.update`. Reusing a display name must never reopen a former assistant's workspace or credentials.
- The optional initial copy reads only `AGENTS.md`, `USER.md` and `SOUL.md` from the default assistant. Explicit instructions take precedence. Merge desktop context into the new workspace's `AGENTS.md` only. Verify the destination and use `agents.files.get` and `agents.files.set` with `expectedHash` or `expectedMissing` to guard concurrent changes. Provider credential publication is independent of this copy.
- Protect `main`, the sole assistant and shared authentication or session-store owners. Use `agents.delete` with `deleteFiles: false` for every retirement. A path or naming convention cannot prove exclusive ownership. Keep workspace files, local workspace preferences, messaging accounts and credentials even when an account ID matches the assistant ID. OpenClaw handles session history, scheduled tasks, routing bindings and cleanup recovery. Retaining files does not preserve conversation history.

### Model policy

Use `agents.update` for a scalar model or `null` to reset the override. OpenClaw 2026.10.10 replaces the entire model object on a scalar update. When changing the primary, preserve other fields and explicit fallback lists, including `[]`. When first assigning a primary at creation or switching from inheritance, copy nonempty global fallbacks once if the assistant has no explicit fallback list. Subsequent global changes do not rewrite that copy.

For a structured override only, submit a `config.patch` limited to `agents.entries.<id>.model` against a fresh `baseHash`. Require an existing keyed entry. Surface a conflict without replay.

### Failure and recovery

| Observation | ClawX response |
| --- | --- |
| Create or delete returns an error or an uncertain result | Check `agents.list` on the same connection. A confirmed new ID means incomplete setup. Confirmed absence after deletion means cleanup may be pending. Without confirmation, surface the error and reconcile on refresh. |
| Native creation or model update succeeded but a later step failed | Keep the committed change and report incomplete initialization or provider publication. |
| A confirmed write is followed by a failed snapshot read | Return `refreshRequired` and reload the projection when available. |

Never replay an uncertain command, roll back creation with a delete, or repair OpenClaw's files or SQLite journal locally. Remove cached conversations only after confirmed retirement.

The isolated Gateway smoke test exercises same-name recreation, workspace retention, model fallbacks, account preservation and removal of bindings and scheduled tasks. Run it in a POSIX shell with `CLAWX_TEST_AGENT_GATEWAY=1 pnpm exec vitest run tests/unit/agent-gateway-lifecycle.test.ts`. The test uses a temporary profile, a loopback port and synthetic credentials. The ordinary unit suite covers interrupted requests and conflicts.

## Runtime coordination and tracing

Gateway WebSocket tracing must redact the complete serialized `raw` payload for `config.set`, `config.patch`, and `config.apply`; key-based structural redaction cannot inspect secrets embedded inside that string.

Coordinator-backed reads follow the same authority rule: prefer the runtime-shaped `config.get.config` object while Gateway is running and use JSON5 file parsing while it is not. Compound views derive all config-backed fields from one snapshot.

OpenClaw 2026.7.1-2 keeps auth-profile SQLite snapshots in memory. After a completed auth-store write batch, ClawX calls `secrets.reload` once when Gateway is running. `config.set` does not replace this refresh. Agent `models.json` needs no explicit RPC because OpenClaw re-reads it when its file fingerprint changes.

Before launch, upgrade compatibility cleanup checks the canonical `state/openclaw.sqlite` update-check row. If it exists, the SQLite row is authoritative and any legacy root `update-check.json` is moved with restrictive permissions under `backups/`; otherwise the JSON remains in place for OpenClaw to import. This cleanup runs after the one-time upgrade snapshot and prevents harmless updater-bookkeeping differences from blocking Gateway readiness or triggering an ineffective doctor retry. The snapshot is removed after either the native ready event or a successful RPC-router readiness fallback, covering the race where a fast Gateway emits readiness before ClawX attaches its WebSocket client.

Full ClawX process replacement remains necessary after a successful coordinator commit when values are injected only at process creation, including proxy environment changes, or for explicit manual lifecycle and health/crash recovery. OpenClaw config categories must not be duplicated as a ClawX restart whitelist.
