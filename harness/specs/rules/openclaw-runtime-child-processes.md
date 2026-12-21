---
id: openclaw-runtime-child-processes
title: OpenClaw runtime child processes stay in Node mode, hidden, and junction-safe
type: ai-coding-rule
appliesTo:
  - gateway-backend-communication
---

Rules:
  - On Windows, launch offline `doctor --fix` through the embedded Node executable with the runtime compatibility preload, hidden window and the prepared environment. Both startup and Settings repairs must honor the child's completion status. Upgrade an official 0.6.1 profile through desktop startup, continue an existing conversation, and verify that an existing job runs at its scheduled time.
  - Construct Gateway launch environments with `CLAWX_CRON_MIGRATION_MANIFEST` absent when no current migration evidence exists. Remove inherited stale evidence before optionally injecting the current nonempty path; do not encode absence as an undefined environment property.
  - At the shared `forkOpenClawUtilityProcess` boundary, omit undefined environment entries before calling Electron. Preserve empty strings (including proxy overrides) and defined paths exactly, without mutating the input or restoring explicitly unset inherited values. Optional cron migration evidence must not prevent the process from spawning.
  - Every ClawX-launched OpenClaw process loads `openclaw-runtime-compat.mjs`. Utility-process launches go through `forkOpenClawUtilityProcess`. `child_process` launches (ACP, completion) preload it with `--import` from `ensureOpenClawRuntimeCompat`. Do not launch `openclaw.mjs` without the shim.
  - Do not run plugin-mutating OpenClaw CLI commands in prelaunch until the managed Gateway has become ready on the current OpenClaw version. Defer them without caching the attempt.
  - The shim defaults `windowsHide: true` for every `child_process` spawn, exec, and fork variant, including `promisify.custom`, and keeps an explicit `windowsHide: false`. On Windows, a console child of a console-less parent (the utility process, or a `windowsHide` fork of `node.exe`) otherwise opens a visible console window.
  - On win32, the shim makes recursive `fs.rmSync` unlink every symlink and junction in the tree before removal, because Node 24's native implementation deletes through junctions. Plugin captures junction `node_modules/openclaw` to the bundled runtime. ClawX Main-process code removes trees with `safeRmSync`, never with a recursive `rmSync`.
  - Keep the re-exec handling (`ELECTRON_RUN_AS_NODE=1` and the `--import` preload for `process.execPath`, `fork`, and `Worker`) separate from the window default, which applies to all commands.
  - Keep the Windows ACP process's V8 heap limit out of default Worker arguments. Preserve caller-supplied `execArgv` and the compatibility preload. A missing or damaged startup cache must leave the bundled modules usable.
Validation:
  - `tests/acp-worker-compat.test.mjs` exercises real Workers with inherited and explicit arguments. Follow [Windows Gateway startup](../../reference/windows-gateway-startup.md) for packaging and fallback checks.
  - `tests/e2e/gateway-launch-env.spec.ts` launches a real isolated Electron utility process with absent and present migration manifests, including an inherited stale manifest and empty proxy override.
  - `tests/unit/openclaw-utility-process.test.ts` records the options each original `child_process` call receives behind the shim.
  - `tests/unit/openclaw-utility-process.test.ts` simulates Node 24's Windows `rmSync` and asserts that junction targets survive a capture removal.
  - `tests/unit/openclaw-cli.test.ts` asserts the ACP fork spec preloads the shim.

See `harness/reference/openclaw-2026-10-5-upgrade.md` (Utility-process
bootstrap; Windows: capture cleanup deleted the bundled OpenClaw; Windows:
console windows from runtime re-execs).
