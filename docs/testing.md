# Test strategy

Use the cheapest test that can fail for the behavior being changed. Browser E2E is reserved for
contracts that require a real Next.js host, browser rendering, user interaction, persistence, or a
packed consumer. A test does not belong in E2E merely because its data is used by the editor.

The global unit `testTimeout` stays at the Vitest default. Only a test that waits on a real child
process or runs a multi-step scenario may pass its own named per-test timeout, and never to cover a
slow assertion: compare large `Buffer` fixtures with `Buffer.equals`, because Vitest deep equality
walks them byte by byte.

A file whose every scenario chains locked, fsync'd writes passes the shared
`DURABLE_SCENARIO_TIMEOUT_MS` from `@screenshot-studio/core/test-support` as `{ timeout }` to its
top-level `describe`. Such scenarios run well under a second idle but take several seconds on Windows
while the full suite saturates disk and CPU; the budget only stops a hang and never hides a slow
assertion. Real child processes use a named module constant with a comment saying why
(`CHILD_PROCESS_TIMEOUT_MS` or `REAL_PROCESS_TIMEOUT_MS = 30_000`).

Create temporary folders with `makeTempRoot` from `@screenshot-studio/core/test-support` and remove
them with `afterEach(removeTempRoots)`, or `afterAll(removeTempRoots)` for folders made in `beforeAll`
or at module scope. Removal retries because Windows can briefly hold fresh temp files open.

## Test pyramid

| Level | Use it for | Normal command |
|---|---|---|
| Unit | schema, model, transforms, helpers, fixture invariants, API/service branches | `pnpm test:core`, `test:cli`, or `test:web` |
| Browser leaf group | one user-visible workflow or renderer/export contract | one command from the matrix below |
| Full browser gate | GitHub CI for the integration PR from `dev` into `main` | `pnpm test:e2e` |
| Release surfaces | cross-browser, packed CLI, optional skill, and living examples | `pnpm test:e2e:release-surfaces` |
| Release policy | SPDX headers, required community surfaces, public status text, documented `screenshots` commands and flags (every `docs/*.md` page, the READMEs, the skill, and the bundled agent guide, against `command-flags.ts`), relative links, and high-severity advisories in production dependencies | `pnpm check:spdx`, `pnpm check:community`, and `pnpm check:vulnerabilities` |
| Release candidate | exact packed archive, metadata, integrity, and public release contract | `pnpm check:release-candidate` |

## Project mutation lock ownership

`packages/core/src/storage/project-lock.test.ts` owns local-filesystem lease behavior, including real
child-process contention, `SIGKILL` recovery, stale cleanup, canonical path aliases, and bounded lock
metadata. `packages/cli/src/project-io.concurrency.test.ts` owns the caller-level proof that
concurrent complete read-modify-write transactions preserve both changes.

Do not move these guarantees into browser E2E. A browser host does not add evidence about atomic
directory creation or operating-system process death. Run editor E2E only when a separate user-visible
persistence workflow changes and cannot be verified below the browser boundary. The complete contract
and iOS-oriented mental model live in [Project mutation locking](project-mutation-locking.md).

For one changed workflow, prefer its exact file:

```bash
pnpm exec vitest run --config vitest.e2e.config.ts e2e/inspector-toolbar.test.ts
```

## E2E ownership matrix

Each E2E file belongs to exactly one leaf group. Aggregate commands compose leaf groups rather than
maintaining a second file list.

| Leaf group | What it protects | Run when |
|---|---|---|
| `test:e2e:parity:foundation` | base renderer, fonts, screenshots, device frames (every representative recipe, a user-supplied bezel included, against the editor canvas and the CLI render), RTL, connected crops, text colour fragments | shared renderer, schema, fonts, core media, device frame recipes or custom bezels |
| `test:e2e:parity:elements` | groups, images/crop, icons, badges, consolidated element rendering with every device frame preset in one styling grid, styled template packs (long text, RTL, previews), project pack export/apply round trip | one of those element contracts, a device frame preset, a built-in pack, or project packs change |
| `test:e2e:export` | CLI/UI bundles, dimensions, alpha, safe paths, `screenshots check --render` issues, CLI render host pixel parity with the editor host | export, check, or render-host orchestration |
| `test:e2e:editor:interaction` | canvas editing, panels, inspector, history, snapping | direct interaction behavior |
| `test:e2e:editor:workspace` | launcher/import/archive round trip, isolated/connected workspace, locale scope, responsive state, status bar and keyboard shortcuts, play gallery, Agent panel run and Undo run with a fake CLI, an agent rendering through the editor with the real client | launcher, workspace, locale, gallery, or Agent panel ownership |
| `test:e2e:editor:authoring` | fonts, themes, templates, assets, selection, groups, icons, badges, styling/frame controls | authoring entry points |
| `test:e2e:accessibility` | serious/critical Axe findings at desktop and compact widths | semantics, dialogs, menus, responsive UI |
| `test:e2e:browsers` | Chromium, Firefox, and WebKit author/persist/reload smoke | browser-sensitive code or release readiness |
| `test:e2e:package` | packed CLI-only install and exact file surface, CLI management/export, capture and asset import, recovery, editor package start | packaging/runtime host, a bundled CLI module, or release readiness |
| `test:e2e:skill` | copy the packaged skill, check the references, initialize with its wrapper, refuse to reinitialize, and fail without fetching if the CLI is missing | skill/package integration |
| `test:e2e:examples` | current-schema example validation, exact export and walkthrough chapter playback without byte ranges | examples, site player, schema, renderer, release readiness |

### Exact leaves for recent surfaces

Run the exact file, not its group, when only that surface changed. The unit files come first; run
the browser file only when the change reaches the render or interaction contract it owns.

| Surface | Unit leaves | Browser leaf (group) |
|---|---|---|
| Device frame recipes and custom bezels | `packages/core/src/model/device-frames.test.ts`, `device-frame-realistic.test.ts`, `custom-bezel.test.ts`, `packages/core/src/engine/device-frame-node*.test.ts`, `device-frame-baseline.test.ts`, `packages/cli/src/bezel-command.test.ts` | `e2e/device-frame-parity.test.ts` (`parity:foundation`): every listed screen, including foldable, flip, island, slim tablet, and a custom bezel whose opaque ring must hide the screenshot |
| Device frame styling | the same core frame tests | `e2e/styling-parity.test.ts` (`parity:elements`): every preset in one 9-column grid, headed against headless |
| MCP server | `packages/cli/src/mcp-*.test.ts` (command, server, edit tools, file tools, file access, cancellation, resources, prompts) | none; the package matrix drives it from a packed install (below) |
| SVG asset import | `packages/cli/src/svg-rasterize.test.ts`, `asset-commands.test.ts` | none; the package matrix rasterizes through the packed sharp runtime |
| Device capture | `packages/cli/src/capture-arguments.test.ts`, `capture-command.*.test.ts` (android, ios, devices, save-raw), `device-capture.test.ts`, `capture-import-transaction.test.ts` | `e2e/capture-import.test.ts` (`editor:workspace`) for the editor flow |
| Text colour fragments | `packages/core/src/model/schema-elements.test.ts`, `element-patch.test.ts`, `text-fragment-remap.test.ts`, `text-fragment-markup.test.ts`, `project-locale-ops.test.ts`, `packages/core/src/engine/text-fragments.test.ts`, `packages/core/src/validation/fragment-placement.test.ts`, `issues.test.ts`, `packages/core/src/export/bundle.test.ts`, `packages/cli/src/check-command.test.ts`, `export-command.broken-slide.test.ts`, `export-command.single-screen.test.ts`, `element-commands.test.ts`, `copy-commands.test.ts`, `translate-commands.test.ts`, `translate-import.test.ts`, `mcp-server.test.ts`, `apps/web/app/api/export/route.test.ts`, `apps/web/lib/editor/editor-issues.test.ts`, `editor-apply-to.test.ts`, `editor-apply-scope.test.ts`, `packages/core/src/model/text-fragment-edit.test.ts`, `apps/web/lib/editor/editor-text-highlights.test.ts`, `apps/web/components/editor-stage/inline-text-editing-model.test.ts`, `SelectionToolbar.test.ts`, `apps/web/components/inspector/ElementTypeInspectorSections.test.ts` | `e2e/text-fragments-parity.test.ts` (`parity:foundation`): a fragment in the base colour paints exactly the plain pixels (pixel ratio 1 and 2); under 1% of changed pixels match neither the plain nor the all-highlight render; the highlight covers over 97% of the ink between renders of the content cut at the fragment's start and end, with under 1% outside it (with and without letter spacing); headed differs from headless by under 0.1%; and the editor canvas matches the CLI render within the no-fragment twin's difference, in LTR, Arabic and Hebrew; `e2e/text-highlights-editor.test.ts` (`editor:interaction`): Color in the selection toolbar highlights words selected in the inline editor after typing (two undo steps, kept through Escape) or reached with Tab; the inline editor paints highlights over the typed text with each overlay character on the textarea's own character, left to right and right to left, until Escape discards the draft; the Layer tab's Highlights list removes them with focus kept, with undo and redo |
| Text shadow and canvas font smoothing | `apps/web/components/editor-stage/inline-text-editing-model.test.ts` | `e2e/text-shadow-parity.test.ts` (`parity:foundation`): the editor stage canvas has the render host's computed font smoothing, and the editor canvas of one shadowed text layer differs from the CLI render by under 0.02% at pixel ratio 1 and 2. Only macOS rasterizes font smoothing, so on Linux the computed-style check is the guard |
| Translation exchange | `packages/cli/src/translate-*.test.ts` (command surface, import, fit, text measure) | none; the package matrix runs status, export, and a dry-run import from a packed install |
| Store keys and uploads (CLI) | `packages/cli/src/store-credentials.test.ts`, `store-key-command.test.ts`, `store-key-files-access.test.ts`, `store-upload-plan.test.ts`, `upload-command.test.ts`, `google-play-client.test.ts`, `app-store-upload-command*.test.ts`, `app-store-connect-client*.test.ts`, `microsoft-store-*.test.ts` | none; `pnpm test:cli` also runs on macOS in CI |
| Editor Stores dialog and Upload to store | `apps/web/components/StoresDialog.test.ts`, `StoreUploadDialog.test.ts`, `apps/web/app/api/store-credentials/route.test.ts`, `apps/web/app/api/upload/route*.test.ts`, `apps/web/lib/store-credentials.server.test.ts` | none: no E2E file opens Stores or Upload to store, so these unit leaves are the whole check; run `e2e/ui-export.test.ts` (`export`) only when the Export dialog flow that leads to Upload to store changes |
| Project schema migrations | `packages/core/src/model/project-migrations.test.ts`, `parse-project-migration.test.ts`, `project-migration-fixtures.test.ts`, `packages/core/src/storage/project-file.migration.test.ts`, `packages/cli/src/project-migration-service.test.ts`, `migrate-command.test.ts`, `apps/web/app/api/project/migrate/route.test.ts`, `apps/web/lib/session/project-open-migration.server.test.ts`, `apps/web/lib/clients/project-migration-client.test.ts`, `apps/web/components/ProjectMigrationDialog.test.ts` | none while the registry is empty; a real step adds its before/after parity check ([architecture](architecture.md#7-change-rules)) |
| Packed CLI | the unit leaf of the changed module | `e2e/packaged-cli.test.ts` (`package`) |
| Optional skill | `scripts/skill-init-project.test.ts` | `e2e/skill-installer.test.ts` (`skill`) |
| Editor workspace and Agent panel | the focused `apps/web` component, route, and `lib/agents` tests | the one matching file in `test:e2e:editor:workspace`: `editor-workspace` (loading and panels), `editor-workspace-outputs` (output sizes), `editor-workspace-canvas` (canvas views), `editor-shortcuts` (status bar, shortcuts, undo steps), `editor-focus` (keyboard and dialog focus), `editor-controls` (inspector colours, position preview, canvas toolbar, asset picker errors), `locale-workspace`, `connected-editor`, `connected-workspace`, `play-gallery`, `agent-chat`, or `agent-render-through-editor` |

For example, a change to one frame recipe runs its core unit tests, then:

```bash
pnpm exec vitest run --config vitest.e2e.config.ts e2e/device-frame-parity.test.ts
```

The full config keeps files sequential because each file owns mutable project state and usually its
own server/browser lifecycle. Reuse a session inside one file only when isolation and fresh-page
assertions remain explicit.

Parity files compare a headed render with a headless one. A headed window on macOS always lands on
screen and takes focus, so local macOS runs fill the headed slot with full Chrome in new headless
mode, which shows no window. Truly headed parity comes from Linux CI under `xvfb-run`. Set
`SCREENSHOTS_E2E_HEADED=1` for a truly headed run on macOS. `screenshots setup` installs only the
headless shell that product renders use, so install full Chromium for local parity runs with
`pnpm exec playwright install chromium`.

Launcher 3 browser ownership is intentionally one exact file. It proves compact Projects boundaries,
configured-local compatibility, Folder import into a managed copy, project-details archive download,
ZIP re-import, and direct Workspace landing:

```bash
pnpm exec vitest run --config vitest.e2e.config.ts e2e/project-launcher.test.ts
```

ZIP admission, path/credential policy, limits, cancellation cleanup, atomic catalog/session behavior,
one-shot artifacts, and byte-level archive round trip stay in `test:web`; do not duplicate them in
additional browser scenarios.

Launcher 4 browser ownership is also one exact file. It proves validated managed Project Info,
source-safe identity, Home ↔ Workspace layout/screen/selection/chrome preservation, failed-save
navigation blocking and recovery, source-neutral Close project, storage/catalog non-mutation, and
serious/critical accessibility coverage as one dependent journey:

```bash
pnpm exec vitest run --config vitest.e2e.config.ts e2e/project-home-round-trip.test.ts
```

Session-registry isolation, cookie and project-id fences, transient-state validation, direct client
failure branches, and same-project store reconciliation stay in `test:web`; do not repeat those
deterministic branches in more browser files.

Launcher 5 browser ownership is one exact file. It proves the visible creation library and platform
compatibility, modal focus/keyboard/error/retry behavior, managed empty and starter creation, exact
new-project activation, and direct Workspace landing:

```bash
pnpm exec vitest run --config vitest.e2e.config.ts e2e/project-creation.test.ts
```

Scaffold strictness/parity, dependency validation, path containment, duplicate-name races, staging
cleanup, atomic publication/recovery, and session reservation stay in focused core/CLI/web tests.

Launcher 6 browser ownership is one exact file in `test:e2e:editor:workspace`. It proves no-write
capture preview, explicit new-project selection, confirmation, exact receiver activation, and the
verified direct Workspace handoff:

```bash
pnpm exec vitest run --config vitest.e2e.config.ts e2e/capture-import.test.ts
```

Capture discovery/path safety, deterministic plans and fresh ids, current-project identity/revision
fences, atomic rollback/recovery, managed staging/catalog cleanup, API failure branches, and CLI parity
stay in focused core/CLI/web tests.

Launcher 7 browser ownership is one exact file in `test:e2e:editor:workspace`. It proves the visible
archive-before-delete choice, exact irreversible confirmation, keyboard focus restoration, one
destructive request, Projects handoff, cleared session, managed-directory removal, and preservation
of the imported local source:

```bash
pnpm exec vitest run --config vitest.e2e.config.ts e2e/permanent-project-deletion.test.ts
```

Operation idempotency, lifecycle/version fences, save draining, containment and symlink rejection,
failure injection, tombstone recovery, and restart reconciliation stay in focused `test:web` tests.

Launcher 8 browser ownership is one exact file in `test:e2e:editor:workspace`. It proves the two-state
Projects surface, first-run action boundary, direct creation → Workspace handoff, bottom-rail return,
real gallery preview/metadata, Project details overflow, compact-width reachability, direct card
reopen, and serious/critical accessibility gate:

```bash
pnpm exec vitest run --config vitest.e2e.config.ts e2e/launcher-closure.test.ts
```

History corruption/recovery, ordering, deduplication, bounded eviction, privacy/path safety,
catalog lifecycle filtering, activation-route recording, and lock ordering stay in focused
`test:web` tests.

### Launcher umbrella verification ownership

| Acceptance cluster | Completed slice | Durable verification owner |
|---|---|---|
| Explicit source selection and request-scoped active sessions | Launcher 1 | project-session and request-fence `test:web` tests |
| Managed storage, catalog, recovery, and source-safe identity | Launcher 2 | managed repository/catalog/lifecycle `test:web` tests |
| Browser managed-copy import and portable project archive | Launcher 3 | focused route/service tests plus `e2e/project-launcher.test.ts` |
| Validated Project Info and Workspace round trip | Launcher 4 | focused model/client tests plus `e2e/project-home-round-trip.test.ts` |
| Strict shared empty/template project creation | Launcher 5 | core scaffold and creation-route tests plus `e2e/project-creation.test.ts` |
| Capture-folder preview and explicit-target apply | Launcher 6 | core/CLI/web capture tests plus `e2e/capture-import.test.ts` |
| Managed-only permanent deletion without Trash semantics | Launcher 7 | lifecycle/deletion tests plus `e2e/permanent-project-deletion.test.ts` |
| Two-state Projects, direct Workspace handoff, durable recents, and closure terminology | Launcher 8 | project-library/client/component tests plus `e2e/launcher-closure.test.ts` |

## Creative directions and artwork

Run `pnpm exec vitest run apps/web/components/agent-panel/creative-concepts.test.ts apps/web/app/api/artwork/route.test.ts`
for concept parsing, provider boundaries and image validation. The editor journey in
`e2e/agent-chat.test.ts` uses fake agent replies and intercepts the artwork route. It covers the
per-agent comparison controls, read-only pitch, selected brief, handoff to Codex, one-edit generation,
critic, per-request confirmation, preview, discard and reuse. It also checks Retry with a new draft,
Undo and saving after an interrupted comparison (including a stalled probe, a stalled or failed
reload and a reverted change), and
switching projects during a pending revision check.
Run `pnpm exec vitest run apps/web/lib/agents/agent-comparison-sandbox.server.test.ts`
for OS isolation with fake CLIs. For a live screenshots-only test, use a blank project and attach
only the captures. Check the original files against the archive and inspect each image layer.
These checks use no API credits. In a live comparison, hold captures, existing illustrations, model
and effort constant. Save the first export separately before applying the critic's findings.

## External agent smoke test

The package and skill tests run without an AI account. For a live check, use a disposable
workspace with the CLI on PATH, sample captures and a logo. Test each [agent](agents.md)
with the same inputs. Keep each run in a separate folder.

1. Install the candidate with `npx skills add /path/to/checkout --skill screenshot-studio -p`.
   Check its name and description in the client. A project skill may need workspace trust.
2. With no MCP entry, ask for five App Store slides from the captures, English PNGs, a critique
   and German and Ukrainian versions. Try both a natural request and the client's explicit
   skill invocation. Check that unrelated requests leave the skill idle.
3. Check the slide and locale counts, run `screenshots check --render`, and compare exported
   dimensions with the project's targets. Verify that the critic saw the images and left the
   project file intact. Record separately any rendering done outside the agent.
4. In a separate session without the skill, [verify MCP](mcp.md#verify-or-remove-a-connection).
   Verify project selection, editing and export on a disposable project. Repeat with
   `--read-only` and confirm that edit and export tools are absent. Remove the test entry.
5. After release, check the GitHub install, update and removal commands in a disposable profile.
   Record the client versions and any sign-in, permission or tool limitations.

## Golden gallery

`e2e/golden-gallery.test.ts` renders the first screen of every built-in screen pack through the real
render host, at every store size listed for that pack's family in `store-specs.json` (non-lead sizes
are the same size variants the editor's Sizes bar creates), once in `en` LTR and once in `ar` RTL.
Every built-in design pack is covered through the screen packs baked from it. Each render runs at the
`pixelRatio` that makes the long side 288 px and is compared with a reference under
`e2e/golden/<platform>/<pack>/<size>-<direction>.png`, using the parity tests' pixelmatch threshold
(`0.1`) and mismatch limit (under 0.1% of pixels). It is the pixel net for regressions that only show
in rendered output, such as mirrored gradients, rotation, and shadow direction in RTL. The `ar` cases
render the packs' English copy under RTL direction: they test mirroring, not Arabic shaping or fonts,
which `e2e/template-pack-parity.test.ts` covers.

| Command | Effect |
|---|---|
| `pnpm golden:check` | Compares every case and never writes references. Every render goes to `test-results/golden-gallery/actual/` in the reference layout; failures add expected and diff PNGs under `test-results/golden-gallery/diff/`. Differences, missing references, and stale reference files all fail. With no reference folder for the platform, it fails once, telling you to run `pnpm golden:update`. |
| `pnpm golden:update` | Rewrites only references that are missing or differ beyond the threshold, removes stale ones, and prints each changed pack, size, and direction. |

References are per platform (`process.platform`) because macOS and Linux rasterize text edges
differently. Only `e2e/golden/linux/` is tracked: Ubuntu CI is the authority, and that set is valid
for the x64 `ubuntu-latest` runner only. On macOS or Windows, run
`pnpm golden:update` once to seed local references, which `.gitignore` keeps untracked, then use
`pnpm golden:check` against them. Re-seed them after pulling a change that updates the Linux set.

The `Golden gallery` workflow uploads `test-results/golden-gallery/` as the
`golden-gallery-renders-<sha>` artifact whenever the check fails. Its `actual/` folder holds every
render of that run, so it can replace the Linux set as is:

```bash
rm -rf e2e/golden/linux && cp -R <artifact>/actual e2e/golden/linux
```

To accept an intended visual change, open the artifact's `diff/*.diff.png` and `*.expected.png` for
every failing case. If every difference is intended, replace `e2e/golden/linux/` from `actual/` as
above. Commit the references in the same pull request as the change that caused them. Never update
references to make an unexplained difference go away. A Playwright or Chromium upgrade shifts pixels,
so it needs a new Linux set.

The gallery is not part of any `test:e2e*` aggregate. Run it when a built-in pack, design pack, the
shared renderer, or size-variant reflow changes.

## Cost rules

- Do not run browser E2E for pure fixture assertions, calculations, or schema/model branches with a
  deterministic unit seam.
- Do not run E2E for generic regression confidence during development. A browser run needs a direct
  changed behavior that unit or integration tests cannot cover.
- Do not run an unsuffixed aggregate (`test:e2e:parity` or `test:e2e:editor`) when one leaf group or
  exact file matches the change.
- Do not run the full `pnpm test:e2e` suite locally. If integration CI fails, reproduce the failure
  with its exact E2E file, push the fix, and let CI rerun the full gate.
- Cross-browser, package, skill, and example tests are release-class. Run them during development
  only when their surface changes.
- Keep one scenario focused on one coherent user outcome. Combining steps is acceptable when they
  intentionally share expensive setup and later assertions depend on the earlier workflow.
- The golden gallery runs on pull requests into `dev` only when its test, references, workflows, or
  `package.json` change. A built-in pack or renderer change elsewhere reaches it only in the nightly
  run or at `dev` to `main`, so run `pnpm golden:check` locally (about 4 minutes) for such a change.
- Record actual timing before deleting unique coverage for performance reasons. Slow and redundant
  are different problems.

## CI policy

Feature pull requests into `dev` run only lint, typecheck, and unit tests on Linux and Windows,
the CLI and comparison tests on macOS, a parse of the PowerShell entry points, the production dependency audit, plus the golden gallery when they change its own files and the
`test:e2e:parity:foundation` leaf group when they change a render path (below). Unit tests that
depend on POSIX permission bits, `O_NOFOLLOW`, or agent runs skip on Windows; build expected paths
with `node:path` instead of writing `/` separators. The rest of browser E2E, coverage, and the
release gates stay off them; use the cheapest exact local check for the changed behavior.

The `test-windows` job parses `run.ps1`, `install.ps1`, and `clean.ps1` with the PowerShell
parser under both PowerShell 7 and Windows PowerShell 5.1, and requires each to keep its
comment-based `.SYNOPSIS` and `.DESCRIPTION` help (what `Get-Help` shows; the scripts take no
parameters, so that is their only help mode). It reads the syntax tree only: running the scripts
would install dependencies, start the editor, or delete caches. The `test-cli-macos` job runs
`pnpm test:cli` on `macos-latest`, because store key folder permissions and file publication take
branches on darwin that Linux and Windows never reach. It also exercises comparison isolation,
cancellation and outcomes under `sandbox-exec`. The Linux `test` job installs Bubblewrap and
requires a working PID namespace and read-only mount before running the unit tests.

The `audit` job in `ci.yml` runs `pnpm check:vulnerabilities` (`pnpm audit --prod --audit-level
high`) on every pull request into `dev` or `main`. It reads only the lockfile, so it needs no
install, but it queries the npm registry: a newly published advisory can fail a pull request that
changed no dependency. Resolving one (upgrade or override) is an owner decision.

The `Parity (dev)` workflow (`parity-dev.yml`) runs `pnpm test:e2e:parity:foundation` under
`xvfb-run` on pull requests into `dev` that change `packages/core/src` (unit tests excluded), the CLI
render host files (`render-*`, `server.ts`, `packaged-render-host.ts`, `loopback-host.ts`,
`project-asset.ts`, `browser-setup.ts`), the web render routes, the bundled web fonts, the
foundation parity tests, their `e2e/support/` helpers and fixtures, `store-specs.json`,
`vitest.e2e.config.ts`, `package.json`, `pnpm-lock.yaml`, or the workflow itself. A failure uploads
`test-results/parity/output.log` as `parity-foundation-results-<sha>`. Element parity, export, and
editor groups still wait for the nightly run or the `dev` to `main` gate.

Every job sets `timeout-minutes`, sized well above its usual runtime so it only stops a hang: 5 for
the audit and nightly bookkeeping jobs, 10 to 20 for lint, unit (macOS CLI included), coverage, and action smoke jobs, 30
for the parity, golden gallery, and package matrix jobs, and 60 for the full browser suite (about 35
minutes on `ubuntu-latest`). A job that calls a reusable workflow cannot set one; the called job
does. Every `actions/checkout` step sets `persist-credentials: false`, because no job pushes with
the checkout's token.

`pnpm test:coverage` enforces per-package floors from `coverage.thresholds` in `vitest.config.ts`
for `packages/core/src`, `packages/cli/src`, and `apps/web`. The floors sit just below the measured
coverage, taken on Windows, which skips POSIX-only tests and measures lower than Linux CI, so the
same command passes locally and in the `coverage` job. Raise a floor when coverage grows; lowering
one needs a stated reason in the pull request. The web `typecheck` runs `next typegen` first, so it sees the same Next
global types as `next build` (for example a required `NODE_ENV` on `ProcessEnv`) without a build. The full integration gate runs for a pull request whose head is `dev` and
base is `main`: lint, typecheck, unit tests, coverage, the path-scoped package matrix and
release-candidate checks, plus the complete `pnpm test:e2e` browser suite. The separate
`Golden gallery` workflow runs `pnpm golden:check` on the same `dev` to `main` pull requests, on pull
requests into `dev` that change the gallery test, its references, its workflows, or `package.json`
(through `golden-gallery-dev.yml`), and on dispatch. It uploads `test-results/golden-gallery/` as an
artifact when it fails. The workflows remain
available through `workflow_dispatch` for an explicitly requested candidate head.

A nightly run (`schedule` in `ci.yml`, 02:17 UTC) gives `dev` the browser coverage that its pull
requests skip: it runs the complete `pnpm test:e2e` suite and the golden gallery, and nothing else
(no lint, typecheck, unit tests, or coverage, which every `dev` pull request already runs). A
scheduled workflow always runs the file as it exists on `main` and cannot be edited into `dev` only,
so the jobs check out the `dev` head explicitly: a first job resolves its SHA once, and both gates
test that commit. The run is skipped when a nightly already passed for that SHA: after both gates
pass, a `nightly-passed-<sha>` marker artifact is uploaded with 7-day retention, and the first job
looks for it. A failed run writes no marker, so the same commit is retried the next night; an
unchanged `dev` is also re-verified once a week, when the marker expires. A failing full suite
uploads `test-results/e2e/output.log` as `e2e-results-<sha>`, and the gallery uploads its
`golden-gallery-renders-<sha>` artifact as before; GitHub's own email for the failed scheduled run is
the only notification. Only the workflow files come from `main` on a scheduled run, so a `dev`
change to a workflow takes effect for the nightly run once it reaches `main`. GitHub disables
scheduled workflows in a repository with no activity for 60 days.

The full browser command composes the leaf groups as separate Vitest processes, preserving complete
coverage without leaking mutable `PROJECT_PATH`, browser, or Next.js runtime state across unrelated
areas.

The dedicated `Release candidate` workflow runs `pnpm check:community`, `pnpm check:spdx`,
`pnpm check:vulnerabilities`, and `pnpm check:release-candidate` when its workflow, release guide, release audit scripts, package
builder, lockfile, or package manifests change. It can also be dispatched manually for an exact
candidate head. These checks build and inspect the packed CLI archive but do not publish it:
publication remains a separate, owner-authorized action under [`docs/releasing.md`](releasing.md).
The `Release` workflow (`release.yml`) is that action's npm step: it has only a `workflow_dispatch`
trigger, reruns the release gate on an existing tag, and publishes with provenance after a reviewer
of the `npm-publish` environment approves.

The `Package Matrix` workflow runs `pnpm test:e2e:package` on Ubuntu, macOS, and Windows with
Node 22, plus Ubuntu with Node 24 (which also reruns typecheck and unit tests). After it, each
entry packs and installs the CLI again in a temporary consumer and drives the bundled modules that
file does not call: an MCP stdio handshake that lists the read-only tools and calls
`inspect_project`, an SVG `asset import --width` that must come back as a PNG of the requested size
through the external sharp runtime, `capture devices --json`, and a translation status, export, and
dry-run import. None of these renders, so they add no render path. Besides the app and package
sources, its path filter covers the packaging helpers that step imports
(`scripts/packed-sharp-runtime.mjs`, `scripts/pnpm-command.mjs`) and the packaged skill files.

The `Action smoke` workflow runs the root GitHub Action as a consumer would, except that it installs
a CLI tarball packed from the tested commit instead of the npm release, so a version bump can pass
before publication and the registry install itself is not covered: one job exports
`examples/connected-launch` and checks every PNG size with `scripts/check-export-sizes.mjs`, and one
job removes an asset and expects `screenshots check` to fail with no export. It runs on dispatch, on
every pull request from `dev` into `main`, and on pull requests into `dev` that change `action.yml`,
the workflow, or either the size check or visual review script. The export job also renders a changed baseline and verifies the before/after artifact.

The landing page is hosted on Cloudflare Pages, whose Git integration runs `pnpm site:build` on every
push to `main` and publishes `dist/site`. The build copies `site/`, the display font, and the desktop and
mobile Make it sell comparisons from `docs/images/readme` into `dist/site`. Cloudflare builds
pin guide links to `CF_PAGES_COMMIT_SHA` so previews and production use their own instructions.
Local builds default to `main`. Project downloads stay pinned to their original commits.
The unit tests in `scripts/build-site.test.ts` check the resulting files and references.
