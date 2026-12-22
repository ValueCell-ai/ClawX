# AGENTS.md

## UI design contract (required)

- Before designing, implementing or reviewing any UI change, read and follow [DESIGN.md](DESIGN.md). It is the canonical project-wide visual contract for typography, layout, surfaces and shared interaction patterns.
- Choose text styles by their documented role and reuse existing tokens and shared components. Do not invent a per-page/component size scale, shrink important text to make a layout compact, or copy an existing inconsistency as a new standard.
- Select list, card, surface, color, radius, button and badge patterns by their documented purpose in DESIGN.md; reuse shared primitives and their variants. Similar content and actions must have consistent treatment across pages, without forcing different interaction purposes into the same layout.
- Review affected UI in context against the contract, including interaction states, light/dark themes, narrow windows and longer localized text as relevant. Record purposeful exceptions in the change description; do not treat a matching token or a screenshot alone as proof of compliance.
- When a design rule changes, update DESIGN.md and the affected shared implementation together, and remove superseded guidance from comments and specs. AGENTS.md and Harness rules link to the contract rather than maintaining competing visual values.

## Documentation

- Keep each README a short product introduction. Update affected translations when the product positioning, core capabilities, installation, first run or essential precautions change. Keep implementation notes, UI change logs and version history out of the README.
- Update the relevant guide in `docs/<locale>/` for user workflows and developer instructions. Keep durable runtime and compatibility details in `harness/reference/`, design guidance in [DESIGN.md](DESIGN.md) and release-specific changes in release notes. Prefer links over duplicate explanations.
- Follow the [documentation sync rule](harness/specs/rules/docs-sync.md) in the same PR. Test behavior and document structure where useful. Avoid assertions on exact README wording or translations.

## Windows signing and releases

For signing, packaging or publishing questions, read the [Windows signing and
release guide](harness/reference/windows-production-signing.md) and check the
selected workflow at the target commit. For code changes, see the
[signing scenario](harness/specs/scenarios/windows-code-signing.md) and
[release policy](harness/specs/rules/windows-signing-release-policy.md).

- For a candidate without publication, use **Windows Build Test** in
  `build` mode. For signed builds select the default branch after merge.
  Other branches can only build unsigned alpha or beta versions from `package.json`.
  Each stable x64 build currently uses seven eSigner requests. Check the
  [retry guide](harness/reference/windows-production-signing.md#signing-quota-and-retries)
  before rerunning a job. Use `lifecycle` to test an existing
  signed installer without signing again.
- For [public releases](harness/reference/windows-production-signing.md#publish-a-release),
  merge the version PR into `main` and tag the reviewed commit only when
  publication is intended. Confirm the version and channel first. The repository's
  `postversion` hook pushes the branch and tag. Even a manual **Release** run
  on a branch can replace the live OSS update feed. Keep these actions out of
  test builds and instructions-only requests.

## Cursor Cloud specific instructions

### Overview

ClawX is a cross-platform **Electron desktop app** (React 19 + Vite + TypeScript) providing a GUI for the OpenClaw AI agent runtime. It uses pnpm as its package manager (pinned version in `package.json`'s `packageManager` field).

### Quick reference

Standard dev commands are in `package.json` scripts and the [development guide](docs/en-US/development.md). Key ones:

| Task | Command |
|------|---------|
| Install dependencies and prepare bundled tools | `pnpm run init` |
| Dev server (Vite + Electron) | `pnpm dev` |
| Lint (ESLint, auto-fix) | `pnpm run lint` |
| Type check | `pnpm run typecheck` |
| Unit tests (Vitest) | `pnpm test` |
| Comms replay metrics | `pnpm run comms:replay` |
| Comms baseline refresh | `pnpm run comms:baseline` |
| Comms regression compare | `pnpm run comms:compare` |
| E2E tests (Playwright) | `pnpm run test:e2e` |
| Chat performance profiles | `pnpm run perf:chat` |
| Electron Main inspector | `pnpm run profile:main` |
| Build frontend only | `pnpm run build:vite` |

### Non-obvious caveats

- **Node.js floor**: OpenClaw 2026.10.10 hard-requires Node `>=24.16.0 <25 || >=26.1.0` (Node 22, 23, and 25 are unsupported). Electron 41 embeds Node 24.18.0 and Windows packaged builds ship Node 24.18.1, so packaged Gateway launches satisfy the floor; a developer shell running `pnpm dev` must also use Node 24.16+ or the embedded Gateway exits during startup.
- **pnpm version**: The exact pnpm version is pinned via `packageManager` in `package.json`. Use `corepack enable && corepack prepare` to activate the correct version before installing.
- **Electron on headless Linux**: The dbus errors (`Failed to connect to the bus`) are expected and harmless in a headless/cloud environment. The app still runs fine with `$DISPLAY` set (e.g., `:1` via Xvfb/VNC).
- **Performance profiling**: `pnpm run perf:chat` writes synthetic Renderer/Main CPU profiles and versioned metrics under ignored Playwright `test-results/`. For live Renderer CDP use `CLAWX_REMOTE_DEBUGGING_PORT=9223 pnpm dev`; for live Main inspection use `pnpm run profile:main` and port 9229.
- **E2E parallel isolation**: Functional Electron specs run concurrently with `CLAWX_E2E_WORKERS=2` by default. Keep tests parallel-safe and test-scoped; apply `E2E_EXCLUSIVE_TAG` from `tests/e2e/parallel-policy.ts` to tests that use the real clipboard or other OS-global state, and `E2E_PERFORMANCE_TAG` to host performance profiles. Extend `tests/unit/e2e-parallel-policy.test.ts` for recognizable new global APIs.
- **`pnpm run lint` race condition**: If `pnpm run uv:download` was recently run, ESLint may fail with `ENOENT: no such file or directory, scandir '/workspace/temp_uv_extract'` because the temp directory was created and removed during download. Simply re-run lint after the download script finishes.
- **Build scripts warning**: `pnpm install` may warn about ignored build scripts for `@discordjs/opus` and `koffi`. These are optional messaging-channel dependencies and the warnings are safe to ignore.
- **`pnpm run init`**: Installs dependencies and prepares uv, agent-browser and the computer-use driver on supported platforms.
- **Gateway startup**: When running `pnpm dev`, the OpenClaw Gateway process starts automatically on port 18789. It takes ~10-30 seconds to become ready. Gateway readiness is not required for UI development—the app functions without it (shows "connecting" state).
- **Local storage**: No separate database server is required. The app uses `electron-store`, OS credential storage and OpenClaw’s local SQLite databases.
- **Model access**: Configure a working model under AI Models before sending a chat message. Authentication depends on the provider. The rest of the app can be explored without a model.
- **Token usage history**: Read structured `message.usage` records from [local session storage](harness/reference/openclaw-upgrade-repairs.md#sqlite-consumers). See the [usage reader](electron/utils/token-usage.ts) for SQLite and legacy JSONL handling. Deleting a conversation permanently removes its local history and affects usage totals. Preserve [legacy transcript and trajectory cleanup](electron/utils/session-files.ts) when changing deletion.
- **Models page aggregation** follows the [model-management rule](harness/specs/rules/models-configuration-experience.md).
- **OpenClaw Doctor in UI**: In Settings > Advanced > Developer, the app exposes both `Run Doctor` (`openclaw doctor --json`) and `Run Doctor Fix` (`openclaw doctor --fix --yes --non-interactive`) through the host-api. Renderer code should call the host route, not spawn CLI processes directly.
- **UI change validation**: Choose the lowest layer that can reproduce the regression. Review visual and copy changes in context using [DESIGN.md](DESIGN.md). Cover rendering branches, locale variants, validation, state transitions and timers in unit or component tests. Check existing coverage before adding a case.
- **Electron E2E**: Reserve Playwright for workflows that depend on the real desktop or browser, such as navigation across screens, focus and dismissal, wheel scrolling, native integration and actions remaining reachable in a narrow window. Extend a representative flow and add locale, theme or platform variants only for distinct risks. Assert observable outcomes. Avoid pinning classes, CSS values, pixel positions or animation durations. Measure geometry or native styles only when needed to verify behavior such as dragging, clipping or hit testing.
- **Integration boundaries**: Test Main services and persistence with isolated fixtures and assert actual effects, including what remains unchanged on failure. A mocked IPC or Gateway response only verifies the caller. Use an isolated real Gateway smoke test when the claim depends on OpenClaw itself.
- **i18n & styling conventions**: New user-facing features must route all text through `react-i18next` with full locale coverage (`en` / `zh` / `ja` / `ru` under `shared/i18n/locales/<lang>/<ns>.json`) — never hardcode display strings. Follow DESIGN.md for visual roles and rules, copy and punctuation conventions (enforced by `tests/unit/i18n-locale-parity.test.ts`), `tailwind.config.js` for token definitions, and the *Component conventions* block in `src/styles/globals.css` for implementation substitutions.
- **Renderer/Main API boundary (important)**:
  - Renderer must use `src/lib/host-api.ts` and `src/lib/api-client.ts` as the single entry for backend calls.
  - Do not add new direct `window.electron.ipcRenderer.invoke(...)` calls in pages/components; expose them through host-api/api-client instead.
  - Do not call Gateway HTTP endpoints directly from renderer (`fetch('http://127.0.0.1:18789/...')` etc.). Use Main-process proxy channels (`hostapi:fetch`, `gateway:httpProxy`) to avoid CORS/env drift.
  - Transport policy is Main-owned and fixed as `WS -> HTTP -> IPC fallback`; renderer should not implement protocol switching UI/business logic.
- **Assistant lifecycle**: OpenClaw is the single source of truth. Use ready Gateway lifecycle RPCs through Main. Never fall back to roster edits, local cleanup or credential deletion. Follow [assistant workspace identity](harness/specs/rules/assistant-workspace-identity.md).
- **Comms-change checklist**: If your change touches communication paths (gateway events, runtime send/receive, delivery, or fallback), run `pnpm run comms:replay` and `pnpm run comms:compare` before pushing.
- **Spec-driven harness rule**: AI Coding tasks that touch backend communication must start from a task spec under `harness/specs/tasks/` and reference `gateway-backend-communication` when the change involves renderer/Main/host-api/api-client/Gateway/OpenClaw runtime paths. Run `pnpm harness validate --spec <task-spec>` before implementation review, and `pnpm harness run --spec <task-spec>` or `--dry-run` when checking the selected validation flow.
- **Spec/rule growth rule**: When adding a new feature, user-visible OpenClaw scenario, or recurring AI Coding constraint, add or update the relevant harness scenario spec and rule spec in the same PR so future AI work can validate the behavior instead of relying on tribal knowledge.
- **Harness CI/local parity**: Run `pnpm run harness:ci` to exercise the same baseline harness checks used by GitHub Actions. Real task specs should be validated without `--no-diff`; `--no-diff` is only for structural checks of checked-in examples.
- **Harness reference docs**: Keep durable, non-executable architecture and compatibility details under `harness/reference/`. Link them from the relevant scenario, rule, and task specs, but do not pass reference documents to `harness validate` or `harness run`.

## Dropdowns, selects, and floating UI

- Use the shared Radix wrappers in `src/components/ui/`: `dropdown-menu.tsx` for action/radio menus, `select.tsx` (`Select` / `SelectItem`, `value` / `onValueChange`) for single-value form choices, and `popover.tsx` for rich interactive panels such as searchable skill lists and time pickers.
- Do not add hand-written native `<select>` popups, conditional `{open && <div>}` dropdown panels, document-level outside-click/Escape listeners, or direct Radix imports in product pages. Hidden form controls owned by Radix are allowed. Let the shared Radix layer own presence, focus, keyboard navigation, dismissal, portals and collision handling.
- All dropdown/popover/select surfaces use `clawx-floating-surface` and the shared motion rules in `globals.css`: 140ms opacity/scale entrance, 90ms exit, transform origin from the relevant Radix CSS variable, and no animation under `prefers-reduced-motion: reduce`. Keep Content mounted through closing; do not conditionally remove it or duplicate animation timing in page code. Closed surfaces must not accept pointer input. The installed Radix Select needs its closing phase preserved by the shared Select adapter; finish on the CSS animation-end event (or immediately with no/reduced animation), never with page-specific timers.
- Preserve compact option density (`clawx-menu-item`) and four-pixel gaps (`clawx-menu-list`), with a light primary background and trailing primary dot for selection. Preserve raw skill names/descriptions and localized labels. Constrain popup dimensions to the available viewport, including inside dialogs and narrow windows.
- Validate opening and closing animation, reduced motion, keyboard/pointer selection, Escape/outside dismissal and focus return in Electron Playwright tests when changing this layer; cover empty/disabled values in component tests as well. Use combobox/listbox/menu semantics rather than native `selectOption()` assumptions in tests.
- When adding or upgrading a Radix primitive, keep its shared DismissableLayer and FocusScope dependencies compatible with the installed Dialog/DropdownMenu primitives so nested layers share dismissal and focus ownership.
