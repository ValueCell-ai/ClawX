# Windows Gateway startup

## Scope and fallback

Packaged Windows builds ship a cache of bundled OpenClaw JavaScript. The
managed Gateway, selected workers, database inspectors and the bundled ACP
client can use it. Development, macOS and Linux builds skip cache generation.
The build machine collects the module list using a temporary profile.

The runtime checks the archive length, index digest and each compressed
block before use. If the archive is missing or a check fails, Node can load
the original files. These checks detect corruption. Package signing establishes
the publisher. Plugin discovery, credential checks, migration and database
admission still operate on live state.

At `sidecars.ready`, the current managed Gateway can wake one connection
retry. Main still verifies the handshake, RPC readiness and agent database
admission. The desktop keeps the cache available for seven more seconds
for early history and model reads. The standalone packaging probe releases it
at readiness. A 120-second timeout bounds a stalled Gateway's cache lifetime.

Some idle readers retire earlier, so the first request after an idle period
can take longer. ACP keeps its own short cache window. When the bundled Node
process uses `--max-semi-space-size=2`, default Worker arguments omit this
process-only flag and retain the compatibility preload.

ClawX checks shell completions about 40 seconds after CLI setup. It can reuse
the four generated files for up to 24 hours if the input and output digests
match. Missing or unverifiable inputs trigger the normal CLI command. Exiting
before the timer fires defers the check until the next launch.

## Build and verify

Run `pnpm run package:win` on Windows with the project's supported Node 24
toolchain. After runtime staging, `scripts/after-pack.cjs` invokes
`scripts/gateway-verify.mjs`. It starts the staged Gateway twice on loopback
with separate temporary profiles and credentials. The first run records
module paths and formats. The second run exercises the optimized package.

Both runs must pass `/readyz`, authenticated connection, `sessions.list`,
`chat.history`, `agents.list` and `health`. Compare plugin names, service
counts and advertised RPC methods. Packaging fails on plugin or service
errors, missing baseline modules, format changes, premature Gateway cache
release, observed corruption or fewer than 98% cache hits on eligible
requests. The build log should show `release=ready` and `fallbacks=0`.

Run the focused tests from the repository root.

```sh
node --test "tests/gateway-*.test.mjs" tests/desktop-startup.test.mjs tests/cli-completion.test.mjs tests/acp-worker-compat.test.mjs
```

For a desktop check, launch the packaged app with isolated fresh and upgraded
profiles. Verify existing history, first send, cancellation, model refresh,
scheduled tasks and a second launch. Repeat reads after idle workers retire.
Measure time to usable chat and first history separately from Gateway startup.
Include Electron and child processes in peak memory samples and observe at
least 60 seconds to capture delayed work.

## Maintaining the cache

Keep `resources/openclaw/clawx-startup.blocks`, `gateway-cache-runtime.mjs`,
`gateway-cache-plugins.mjs` and the original runtime from the same build.
Rebuild the full package after changing bundled code. When upgrading OpenClaw,
check the chunk selectors, exports, worker contracts and readiness trace in
`scripts/gateway-*.mjs`. Use `scripts/gateway-cache-profile.json` for bundled
entries that an empty profile cannot exercise. Exclude user plugins and data.
Resolve ambiguous matches before shipping and rerun both probes.

See the [startup task](../specs/tasks/windows-gateway-startup.md) and
[Gateway readiness policy](../specs/rules/gateway-readiness-policy.md).
