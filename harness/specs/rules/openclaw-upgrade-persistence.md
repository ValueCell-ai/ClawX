---
id: openclaw-upgrade-persistence
title: OpenClaw upgrade persistence safety
type: ai-coding-rule
appliesTo:
  - gateway-backend-communication
---

Rules:

  - Offline restore must parse the current config as JSON5 and check its port as well as the snapshot and default ports, before staging and again before publication. Unreadable, missing, malformed or invalid-port current config must block recovery, not silently fall back to the old port. Verify the parser resolves from packaged resources and document the interrupted-restore case where the current config must first be recovered manually.
  - Snapshot migration inputs before startup mutations; use consistent SQLite backups, preserve legacy transcripts and do not discard backups merely because Gateway is ready.
  - OpenClaw owns schema initialization and migration. Never infer a complete schema from app_version or stamp intermediate/future schemas as current.
  - Extensions must separate persisted session restoration from native runtime projection. Register awaited startup preparation after the snapshot; use read-only schema admission, run offline Doctor when required, and finish projection before spawning a new managed Gateway. A nonzero Doctor exit is not proof that migration failed or succeeded: recheck the actual schema. Never replace admission with a trial write or a best-effort ready listener. Fence asynchronous writes against stop, unregistration and session replacement, and do not run offline preparation while attaching to an existing Gateway.
  - App quit must fence new and in-flight extension session writes and queued Gateway starts. Stop ACP and the managed Gateway before awaiting extension cleanup that removes admitted native runtime projections, within the shared bounded quit budget. Preserve encrypted login state, never widen config-RPC admission during restart, and do not treat detaching from an external Gateway as permission to mutate its native state.
  - Migrated SQLite state is authoritative over stale legacy files. Decode compressed events and retain stable identity, ordering and timing in bounded historical supplements.
  - Main owns session mutation RPCs and channel delivery context reads. Propagate failures rather than reporting deletion or initialization success prematurely.
  - Write ClawX plugin install records where the current OpenClaw schema reads them. On a migrated state database (`user_version` ≥ 13 with `config_machine_state`), that is the `plugins.installedIndex` row: write it transactionally, back off while the `core:plugin-lifecycle` lease is held, leave invalid rows to Doctor, bump the revision monotonically, and never recreate the retired `installed_plugin_index` table. Fresh and pre-13 databases keep the legacy table that OpenClaw imports. Do not add or alter schema to make a write fit.
  - Read and write main agent credentials where OpenClaw's `auth.sharedStore` owner marker says they live. With `state-db`, use the `authProfiles.store` / `authProfiles.state` rows of `config_machine_state` in a `BEGIN IMMEDIATE` transaction that rechecks the owner. With no row or `legacy-main`, use the main agent database. With an invalid marker, refuse the write. Never leave an `auth-profiles.json` next to a store ClawX has written, because OpenClaw blocks the providers it names. Write that JSON only while OpenClaw's agent schema migration is pending, and merge a leftover JSON into the shared store without overwriting newer shared entries.
  - Before retiring a valid legacy agent roster or default marker, preserve its effective workspaces and the unique marked default Agent's per-surface responsibilities. Follow the pinned runtime's Doctor semantics for channel-wide fallback bindings, heartbeat, systemAgent, authInheritance, fixed sessionStore and talk; preserve explicit owners, disabled settings and per-agent stores. An unmarked first Agent may need a workspace pin but must not acquire invented runtime roles. Leave malformed or ambiguous rosters to Doctor.
  - Agent creation, update and deletion must compare effective paths before and after roster changes and pin only implicit paths that would move. Current keyed rosters follow current runtime ownership, including malformed canonical-roster precedence; UI snapshots and workspace identity/bootstrap maintenance must resolve the same paths. Do not infer historical ownership from directories on disk.
  - An offline SQLite session rename must update the logical entry_json label/updatedAt and their indexed session_nodes columns in one transaction. Validate the existing source against its projected session identity/timestamp, preserve unrelated fields, and fail without mutation on inconsistent rows; never change schema or report success from a projection-only write.
Validation:
  - Exercise Windows Doctor's package-manager resolution with an empty PATH and check the exit status of the bundled npm CLI.
  - Test image model migrations against OpenClaw's resolved configuration and schema. Cover an existing model inherited through `$include` and a `null` image setting alongside a valid legacy model.
  - Focused isolated SQLite and migration regression tests.
  - Communication replay and compare for changed Main/Gateway paths.
  - When changing the bundled runtime, exercise a direct 0.6.1 upgrade and a Windows scheduled launcher whose worker outlives its parent. Check natural completion, the original deadline, cancellation and Gateway shutdown, using a temporary local marker for completion.
  - Exercise explicitly awaited isolated cron exec in a non-default workdir with no migration record. Verify that the Windows Job stays supervised through completion and responds to timeout and cancellation.
  - In a partitioned cron database, select upgrade evidence from the active store before matching job IDs. Skip a relative store path when the snapshot lacks its original base directory. Verify worker completion under an existing custom deadline as well as a migrated startup deadline.
  - Scheduled-task upgrade coverage must distinguish shared and per-agent stores, primary and secondary test credentials, repeated startup, model catalog changes and credential replacement. Real local-model execution and extension cleanup and restoration require separate evidence from unit tests and chat-only upgrade probes. See `harness/reference/cron-inference-upgrade.md`.

Scheduled-task inference continuity:

  - Credential writes reconcile authorization lifetimes against the raw canonical stored credentials in the same transaction, using the bundled runtime writer. Identical credentials retain authorization; replacement, deletion and re-addition retain native revocation semantics. Caller-supplied authorization metadata is not proof of continuity.
  - Recover missing legacy inference bindings only from verified pre-migration task, model and account evidence, after credential projection and before scheduled dispatch. Use native authorization and conditional task updates; preserve task identity, history, enabled state, schedule, delivery, payload and model inheritance. Skip system jobs, existing bindings and runtime authorities. Never silently reassign an ambiguous or changed account. Gateway readiness and manually forced runs do not establish that asynchronous scheduler initialization has completed.
  - A trusted extension may continue a temporarily removed credential projection only with encrypted evidence tied to the same login session, API key and endpoints, proof that the previous binding was valid before removal, and an exact expected-binding check at native commit. Logout, expiry, fresh login and account replacement invalidate that evidence. Existing external Gateway attachment never runs this offline preparation.

Upgrade regression coverage must include intermediate/future schemas, new agents,
compressed messages, absent or stale JSONL, deletion/rename persistence, usage,
channel account discovery, plugin install records in both index formats, and
WAL-inclusive backup. Ordinary chat remains ACP-owned.

Validate official ClawX 0.6.1 (runtime 2026.7.1-2) and main/runtime 2026.10.5 separately when upgrading to 2026.10.10. Identify data by its real schema, not the app version. A version-specific snapshot must retain plugin payloads, configured external Agent/session persistence, private permissions and committed WAL data. Refuse missing/incomplete baseline contents rather than replacing them with migrated data. Offline restore must verify integrity, quarantine newer roots including SQLite sidecars, journal each rename and undo interrupted publication before retry. External stores need same-volume staging. See `harness/reference/openclaw-2026-10-10-upgrade.md`.

Windows recovery must preserve current data on sharing violations, support retry and use same-volume external staging. Recreate directory links as junctions without requiring Developer Mode; do not treat POSIX permissions or macOS simulations as Windows installation evidence.

For a Windows temporary SQLite cleanup failure, record file attributes and native
reader lifetime separately from schema integrity. Successful probes or a later
cleanup do not identify the holder of the original sharing violation. Validate
both package baselines and retain the observed limits, as described in
`harness/reference/windows-sqlite-upgrade-validation-20261109.md`.

Retained snapshot cleanup must drain readers, seal the snapshot against new
admission, and close the host's retained identity descriptors before a cleanup
worker deletes its files. A closed native SQLite connection does not prove that
the host admission descriptor has closed. Keep all bundled implementations in
sync, preserve cleanup failures, and verify descriptor closure even on platforms
that permit unlinking open files.
Temporary transcript import databases require the same descriptor retirement
after native close. A directory cleanup failure must not be mistaken for proof
that retained JSONL and SQLite transcript contents differ.

Missing deletion history must remain fail-closed unless the runtime's guarded
Doctor recovery recognizes a verified affected producer. ClawX main's native-first
provider save can create a stable OpenClaw 2026.10.5 schema 25 agent before shared
state initialization. Recognize only that exact additional producer pair, retain
unchanged creation/update metadata and all ownership, receipt, absent deletion-row,
authority and verified backup guards, and reject unrelated versions or schemas.

When a new runtime defers CLI exit, let its cleanup finish, drain output and propagate the exit from Electron utility processes. Cover both shared-state migration refusal and Agent-only schema refusal in the bounded Doctor/startup orchestration; never repair a competing live state owner.

For Windows scheduled Python launchers with separate stage timeouts, apply the worker deadline to the admitted execution only. Preserve the stored cron definition and exercise a native worker across the original deadline. See [the scheduler acceptance criteria](../tasks/retain-scheduled-worker-after-launch.md).

Cover an installed skill entry point that starts a worker through a second launcher. Run it from the default workspace with the saved timeout repeated in exec. Check for a worker receipt before accepting the tool result. See [the scheduled skill worker regression](../tasks/supervise-scheduled-skill-workers.md).
