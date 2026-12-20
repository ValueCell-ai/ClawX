# OpenClaw 2026.10.5 persistence repairs

Task: `harness/specs/tasks/repair-openclaw-2026-10-5-upgrade.md`.

## Snapshot and schema ownership

Startup snapshots migration inputs before extension/bootstrap/auth writers. SQLite
online backup includes committed WAL; legacy session files, credentials and media
are retained. Backup failure aborts startup and readiness no longer removes the
snapshot. Runtime binaries, external/symlink workspaces are not a full-machine
backup. See [snapshot retention and recovery](openclaw-2026-10-10-upgrade.md#persistence-and-failure-recovery)
for the current baseline and precautions for handling secrets.

Auth writes preserve existing schema metadata. Startup repair is limited to both
markers being 1, app_version exactly 2026.10.5, matching agent ownership, and a full
current-structure check using the bundled runtime's schema contract. A standalone
`.clawx-before-schema-repair` SQLite copy is made before this known-marker repair.
Intermediate schemas remain for upstream doctor; future schemas reject auth writes.
The private upstream structural helper is isolated in
`electron/utils/openclaw-persistence-runtime.ts` and tested against the installed
pinned runtime, rather than duplicating its schema or relying on hashed filenames.

## Fresh agent initialization

New databases are initialized by the public bundled `plugin-sdk/sqlite-runtime`
initializer in a private staging file, then published with an exclusive hard link.
A concurrently runtime-created database is never overwritten. No hand-written v1
schema is created. Agent provisioning imports inherited credentials, and the host
create request awaits provider sync instead of acknowledging before auth is ready.

## SQLite consumers

`electron/utils/openclaw-transcript-sqlite.ts` is the single bounded reader used by
session summaries, history supplements, turn timings and token usage. It decodes
`event_zstd`, uses the current SQLite session mapping first, and only falls back to
JSONL when no SQLite database exists. Session deletion/rename uses Gateway
`sessions.delete`/`sessions.patch` when connected and a guarded SQLite fallback for
offline maintenance/tests; it does not claim success after a failed mutation.
Channel target discovery and Cron account recovery likewise prefer SQLite
`entry_json` and do not let stale JSONL override a migrated agent.

The Models page requests token history only while Usage is selected, the
window is visible and the Gateway is running. Main shares overlapping requests
with the same limit and starts a fresh worker on subsequent refreshes so that
deletions are reflected. The worker scans the configured state directory,
reuses one read-only connection per migrated agent, and reads legacy JSONL
only for agents without a database. It never loads Electron services.

Validation: focused snapshot/readiness tests (14); auth, agent configuration and
host-service suites (209); consumer suites (39); review migration consumers (15);
real Electron UI agent creation verifies schema 25, inherited credentials and
SQLite integrity (1). These do not replace live-model chat or platform upgrade
certification. The SQLite reader also checks optional
`session_transcript_archives` and `session_transcript_cold_archives` rows when the
hot transcript is reclaimed; issue-report export decodes the same archive blobs.
Corrupt cold rows are skipped without hiding readable hot rows. This does not claim
external file archives are present. Gateway auto-start also defers ClawX
provider-auth synchronization until OpenClaw reaches ready. When an agent database
is below the bundled schema, auth writes are deferred and the legacy JSON source
remains available for OpenClaw Doctor; future schemas are rejected rather than
shadowed. These repairs do not add a new user workflow.
