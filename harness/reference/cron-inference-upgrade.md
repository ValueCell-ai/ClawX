# Scheduled-task inference continuity across upgrades

The 2026-11-10 drink-water incident exposed a gap in upgrade coverage. The old
task completed with the configured model before migration, then failed after
Doctor and credential restoration with `Automation has no recorded inference
account`. Its retained definition had no `inferenceBinding`; a newly created
task captured an account and succeeded. This establishes missing legacy account
attribution, not a missing model catalog or proof that Doctor deleted a binding.
Earlier chat-only upgrade probes do not establish scheduled-task compatibility.

## Migration contract

ClawX verifies the pre-migration snapshot and identifies eligible old task,
model and profile evidence. Host and extension credential projections
complete before scheduled dispatch. The native runtime captures a
current authorization and conditionally updates only the missing binding.
Task IDs, history, enabled state, schedule, message, delivery and inherited
model selection remain unchanged. System jobs, existing bindings and runtime
authorities remain authoritative. Missing or ambiguous evidence, changed
credentials, deletion and concurrent task edits must not pick another owner.
Repeated startup is idempotent; external Gateway attachment is excluded.

The Gateway can accept connections while a secondary agent's database is still
under inspection. Cron starts in a detached execution context. For each eligible
task, the migration uses the Gateway's preparation handle for the task's owner.
Ready agents can migrate while another owner waits. Once the database is ready,
the migration reads the live task and configuration again and verifies the
credential before the conditional update. Pending agents share the host's
50-second database admission budget. After a timeout, their original task
definitions and snapshot evidence remain available on the next startup.

Remote model removal follows the configured fallback chain within the bound
provider and account, including when the task explicitly preferred the removed
model. The runtime preserves the task's model declaration and inherited defaults.
Explicit model locks, an explicitly empty fallback list and model policy denials
remain authoritative; fallback must not silently select another account.

The ordering guarantee covers scheduled dispatch. Gateway `/readyz` and manual
`cron.run` may be available while asynchronous scheduler initialization is still
in progress. A readiness response alone is not proof that binding recovery has
completed; isolated probes must observe the repaired binding before forcing a
manual run. This change does not claim to remove that manual-start race.

Canonical credential stores also contain `authorizationLifetimes`. Shared and
per-agent writers reconcile raw stored metadata through the native writer inside
the transaction. Identical credentials preserve authorization; replacement or
deletion revokes it. Incoming JSON cannot claim trusted lifetime continuity.

## Restoring credentials after a restart

An extension that removes temporary credentials on exit must verify the same
account before asking ClawX to restore a task binding. Capture the previous
binding after the Gateway stops and before removing credentials. Restore
credentials first on startup. ClawX buffers the matching entries until every
startup preparation succeeds. The runtime compares the saved task definition
and binding with the current values before writing.

A new login, logout, expired session or account change invalidates the evidence.
Failed capture must still allow credential cleanup and leave a diagnostic.
A model catalog refresh alone does not authorize a different account.

## Validation boundaries

See the [scheduled-task migration specification](../specs/tasks/preserve-cron-inference-on-upgrade.md).
Cover shared and per-agent stores, explicit and inherited models, disabled jobs,
stable task definitions and histories, repeated startup, revoked or replaced
accounts, concurrent edits, cancellation and login boundaries.

Run the native probe with synthetic profiles and a loopback inference server.

```sh
node scripts/test-cron-upgrade.mjs
```

The optional profile restoration check requires a trusted local test module.
Use `--continuity-module <file>` to supply it. The module must export
`captureCronContinuity(config, syntheticKey)` or an equivalent function named
by `--capture-export <name>`. The function must return one
[`CronInferenceContinuityEntry`](../../electron/gateway/cron-inference-continuity.ts)
for the secondary fixture's inherited task, including its previous authorization.
The probe bundles and executes this code locally. Use only reviewed test code.

To exercise an automatic account selection, supply the same module and add
`--reuse <fixture-directory> --auto-continuity`. Use the isolated evidence
directory printed by the first run. A run without the module skips both
credential removal and restoration and cannot establish continuity after exit.

## Validation on 2026-11-10

On Windows with Node 24.20.0 and the patched OpenClaw 2026.10.10 runtime,
three synthetic tasks ran successfully across two Gateway starts. Both
inherited models and one explicitly selected, removed model resolved to the
current model. Both attempts at the removed model received HTTP 404 from the
loopback server before fallback succeeded. The main agent database was
initially absent. Disabled state and payloads were preserved.

The original probe used a local capture helper. Between starts it removed and
restored the secondary profile with the same key. Only the authorization ID
changed. A separate run with the binding source set to `auto` preserved the
source, provider and profile while renewing that ID. The task ran successfully.

These probes used Doctor-prepared fixtures. They established local inference
after binding recovery. They did not exercise an installer upgrade, a packaged
app restart or live authentication.

## Install-lifecycle correction on 2026-11-11

CI exposed a delivery defect after those runtime probes: the patch added
`dist/clawx-cron-inference-migration.mjs` without adding it to OpenClaw's
`dist/postinstall-inventory.json`. The native postinstall cleanup removes files
outside that inventory. Consequently, both migration test suites could not
import the helper, and the patched-runtime syntax check reported the same
missing file. Those failures correctly detected a real installation defect.

The earlier manually prepared runtime and isolated Gateway probes did not
validate the full dependency installation lifecycle. New runtime files must
survive the native cleanup as well as work when present. The correction updates
the inventory and exercises the actual pruning implementation in an isolated
package, preserving the migration helper while still removing a stale file.
The syntax check continues to cover every patched JavaScript chunk; JSON
inventory data is validated as JSON instead of being passed to `node --check`.

Validation of this correction:

- The original patch's isolated package contained the helper before the native
  postinstall, then lost it after that script exited successfully. The script
  explicitly reported the helper as a pruned stale file.
- With the corrected patch, normal preinstall/postinstall hooks completed, all
  54 patched files matched, and the helper passed `node --check` and loaded all
  four exports. The top-level Windows pnpm process did not finish its remaining
  bookkeeping, so this is lifecycle evidence, not a claimed successful full
  repository install. Fresh CI installation remains the final end-to-end check.
- The three affected suites passed all 86 tests with file parallelism disabled,
  including the native registered/unregistered pruning controls. ESLint, task
  validation/dry run, and communication replay/comparison also passed.
