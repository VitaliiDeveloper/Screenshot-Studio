# Architecture Map

Where each part of Screenshot Studio lives and what it owns. This page is orientation only; the
contracts live in [`architecture.md`](architecture.md), which also has the flow diagrams (render
parity, persistence, trust boundaries). Nodes are folders or groups of files with one
responsibility, not individual files.

[`graph/index.html`](graph/index.html) shows the same areas as an interactive graph with the imports
and runtime links between them. Its areas are defined in `scripts/architecture-graph/areas.mjs`
(`web-areas.mjs` and `package-areas.mjs` hold the per-package lists), which must assign every source
file to exactly one area; `scripts/architecture-graph.test.ts` fails when a file
has no area or the committed `docs/graph/graph-data.js` misses an area or link. File counts on the
edges are not checked and refresh whenever the graph is regenerated. Run `pnpm graph:architecture`
after moving code between areas.

```mermaid
flowchart TB
    subgraph REPO["Repository root"]
        direction LR
        SPECS[("store-specs.json<br/>output catalog")]
        SKILL["skills/screenshot-studio<br/>agent skill"]
        EX["examples/<br/>CI, connected, RTL"]
        FIX["fixtures/<br/>sample + regressions"]
        E2E["e2e/<br/>browser + CLI tests"]
        OPS["scripts/ · .github/workflows<br/>build, release, CI"]
    end


    subgraph CORE["packages/core"]
        direction LR
        MODEL["model/<br/>strict schema, project ops"]
        VALID["validation/<br/>Issues engine"]
        ENGINE["engine/<br/>Konva node mapping"]
        FONTS["fonts/ · assets/<br/>built-in font files, browser loading"]
        EXPORT["export/<br/>specs, bundle, profiles"]
        CATALOG["templates/ · themes/<br/>packs/ · scaffold/"]
        STORAGE["storage/<br/>project file, lock"]
        CAPT["capture-import/<br/>plan and apply"]
        AREND["agent-render/<br/>sandbox render protocol"]
    end


    subgraph CLI["packages/cli"]
        direction LR
        ENTRY["index · command-dispatch<br/>command-flags · cli-runtime"]
        CMDS["*-commands · init<br/>project edits"]
        SVCS["*-service · project-io<br/>resources, locked writes"]
        RPAGE["render-host · render-page<br/>shared /render page bundle"]
        HOST["server · packaged-render-host<br/>render-driver · browser-setup"]
        EXP["export · check · web-share<br/>fastlane-*"]
        UPL["upload · store-upload-plan<br/>Play + ASC + Microsoft Store clients"]
        MCP["mcp-*<br/>stdio MCP server"]
        CIMP["import-command · capture-command<br/>capture-import-* · device-capture"]
        PUB["safe-file/ · *-publisher<br/>managed-resource-file"]
    end


    subgraph WEB["apps/web"]
        direction TB
        subgraph WSRV["Server lib: lib/"]
            direction LR
            GUARD["proxy.ts · api-request-guard<br/>JSON and ETag helpers"]
            SESS["session/<br/>sessions, request fence"]
            MANAGED["managed-projects/<br/>catalog, lifecycle"]
            AGSRV["agents/<br/>registry, adapters, run guard,<br/>render broker"]
            OUTSRV["export-* · store-upload<br/>store-credentials"]
            SRVRES["project-asset(s) · system-fonts<br/>storage-lock"]
        end
        subgraph WAPI["API: app/api/ + proxy.ts"]
            direction LR
            APROJ["project · project-session<br/>instance · recent-projects<br/>project-library"]
            ALIFE["project-create · -import<br/>-delete · -archive"]
            ARES["artwork · asset(s) · fonts · system-fonts<br/>templates · themes<br/>capture-import · store-specs"]
            AOUT["export · upload<br/>store-credentials"]
            AAG["agents/"]
        end
        subgraph WSTATE["Client state: lib/"]
            direction LR
            STORE["editor/<br/>Zustand store, history, save"]
            CLIENTS["clients/<br/>typed /api callers"]
        end
        subgraph WUI["UI: components/"]
            direction LR
            SHELL["editor-shell · toolbar<br/>ToolRail · LeftPanel"]
            CANVAS["canvas-viewport · editor-stage<br/>EditorStage"]
            INSP["inspector/"]
            DIALOGS["*Dialog.tsx<br/>export, stores, upload, fonts, themes…"]
            AGUI["agent-panel/"]
            LAUNCH["project-launcher/"]
            PRIM["editor-ui/<br/>local primitives"]
        end
        subgraph WPAGES["Pages: app/"]
            direction LR
            HOME["home/<br/>project launcher"]
            EDITOR["editor/[entryId]<br/>workspace"]
            RENDER["render/<br/>shared render target"]
        end
    end
```

The map shows placement only. How the packages depend on each other is in
[System shape](architecture.md#1-system-shape): `apps/web` imports `cli` and `core`, `cli` imports
`core`, and at run time the CLI serves `/render` from its own render host for export and check, and
starts the web host for `dev` and `launch`; `cli` never imports `apps/web`. `packages/editor` has no
source: it is the separately published package that carries the built web host, which
`pnpm build:cli-package` stages beside the CLI package.

## Areas

### `packages/core`

| Area | Owns | Contract |
|---|---|---|
| `model/` | Strict Zod schema (`schema.ts`, composed from `schema-*.ts`), schema version migrations (`project-migration-registry.ts`, `project-migrations.ts`), Project ops, device frames and custom-bezel composition ([device frames](device-frames.md)), built-in font identities and their generated code point coverage (`built-in-font-cmaps.ts`, `built-in-font-coverage.ts`) | [§2](architecture.md#2-project-model-and-ownership) |
| `validation/` | Issues engine shared by editor and `screenshots check` | [§3](architecture.md#3-rendering-and-export-parity) |
| `engine/` | `elementToNodeConfig`, `renderScreen`, text fit: the one Konva mapping | [§3](architecture.md#3-rendering-and-export-parity) |
| `fonts/`, `assets/` | Browser `FontFace` registration and image preloading before render; the built-in `@font-face` rules (`built-in-fonts.css`) and `@screenshot-studio/core/fonts/files` (`built-in-font-files.mjs`), the one helper that locates the bundled font bytes in `packages/core/assets/fonts/` for every host | [§5](architecture.md#5-resources-and-trust-boundaries) |
| `export/` | Decoding `store-specs.json`, bundle entries, profiles, PNG flattening | [§3](architecture.md#3-rendering-and-export-parity) |
| `templates/`, `themes/`, `packs/`, `scaffold/` | Built-in starters, screen packs, Design packs, project packs, new-project scaffold | [§5](architecture.md#5-resources-and-trust-boundaries) |
| `storage/` | Project file read/write, mutation lock, no-follow open flags | [Locking](project-mutation-locking.md) |
| `capture-import/` | Capture discovery, plan, fingerprint, apply; framing of captures too tall to export | [§5](architecture.md#5-resources-and-trust-boundaries) |
| `agent-render/` | File protocol for a sandboxed agent's render requests | [§6](architecture.md#6-interfaces-for-people-and-tools) |
| `agent-prompts/` | Starter requests shared by the Agent panel suggestions and the `screenshots mcp` prompts | [§6](architecture.md#6-interfaces-for-people-and-tools) |
| `test-support/` | Test-only temp-folder lifecycle (`makeTempRoot` / `removeTempRoots`), exported as `@screenshot-studio/core/test-support`; never imported by production code | [Testing](testing.md) |

### `packages/cli`

| Area | Files | Owns |
|---|---|---|
| Entry | `index.ts`, `command-dispatch.ts`, `command-flags.ts`, `cli-runtime.ts`, `update-check.ts` | Parsing and routing `screenshots` commands |
| Project commands | `init.ts`, `*-commands.ts`, `bezel-command.ts`, `svg-rasterize.ts`, `schema-command.ts`, `migrate-command.ts`, `csv.ts`, `direction.ts` | Structural edits: layouts, screens, elements, locales, copy, assets, fonts, templates, themes, publishing ids; printing the project JSON Schema; schema version migration |
| Resource services | `*-service.ts`, `project-io.ts`, `project-media-file.ts`, `font-validation.ts`, `system-fonts.ts`, `managed-definition-store.ts` | Resource files and locked project writes |
| Shared render page | `render-host.ts`, `render-host-server.ts`, `project-asset.ts`, `loopback-host.ts`, `render-page.ts`, `render-page-build.mjs`, `render-page-bundle.ts`, `render-page-loader.mjs` | The framework-free `/render` document, the one browser render page bundle every host serves, and the CLI's loopback host for it |
| Render host | `server.ts`, `packaged-render-host.ts`, `render-driver.ts`, `render-host-readiness.ts`, `browser-setup.ts`, `render-through-editor.ts`, `launch-command.ts`, `dev-command.ts` | Finding and starting the web host (editor package or the checkout's web app) and driving `/render` with Playwright |
| Export | `export-command.ts`, `export.ts`, `check-command.ts`, `web-share.ts`, `fastlane-*.ts`, `stale-bundle-files.ts`, `store-ready-png.ts`, `native-pixel-check.ts`, `contact-sheet.ts`, `sheet-command.ts` | Bundles, profiles, `check --render`, 1:1 pixel verification, downscaled contact sheets for agents |
| Store upload | `upload-command.ts`, `app-store-upload-command.ts`, `microsoft-store-upload-command.ts`, `store-upload-plan.ts` (entry point over `store-upload-plan-core.ts`, `store-locales.ts`, `google-play-upload-plan.ts`, `app-store-upload-plan.ts`, `microsoft-store-upload-plan.ts`), `google-play-client.ts`, `app-store-connect-client.ts` (both over `store-request.ts` and `signed-jwt.ts`), `microsoft-store-client.ts`, `store-credential-env.ts`, `store-key-command.ts`, `store-credentials.ts`, `store-key-files.ts`, `saved-store-keys.ts` | Human-only upload to Google Play, App Store Connect, and the Microsoft Store |
| MCP server | `mcp-command.ts`, `mcp-server.ts`, `mcp-tool-support.ts`, `mcp-edit-tools.ts`, `mcp-file-tools.ts`, `mcp-file-access.ts`, `mcp-cancellation.ts`, `mcp-resources.ts`, `mcp-guide.ts`, and the test-only `mcp-test-support.ts` | `screenshots mcp`: stdio [MCP server](mcp.md) whose tools call the CLI runners, the file-access fence for tools that read or write files, render cancellation, read-only resources, and the skill guides; no upload or store keys |
| Capture import | `import-command.ts`, `capture-import-transaction.ts`, `capture-import-recovery.ts`, `capture-command.ts`, `capture-arguments.ts`, `capture-device-listing.ts`, `capture-sources.ts`, `capture-target.ts`, `capture-batch.ts`, `device-capture.ts`, and the test-only `capture-command-test-support.ts` | Import transaction, crash recovery, and Simulator and adb capture ([capture.md](capture.md)): argument parsing, device listing, device selection, project and `--save-raw` checks, and the capture-then-import batch |
| File publication | `safe-file/`, `safe-file-publisher.ts`, `bundle-publisher.ts`, `managed-resource-file.ts`, `read-capped-body.ts` | [Safe file publication](safe-file-publication.md) |

### `apps/web`

| Area | Paths | Owns |
|---|---|---|
| Pages | `app/home/`, `app/editor/`, `app/render/`, `app/render-page.js/`, `app/fonts/` | Launcher, Workspace route, routes serving the shared render page and the built-in renderer fonts |
| UI | `components/` | Editor shell, canvas, inspector, dialogs (including `StoresDialog.tsx` for store ids and keys and `StoreUploadDialog.tsx` for the Google Play, App Store Connect, and Microsoft Store upload review), agent panel, project launcher, primitives ([editor.md](editor.md)) |
| Client state | `lib/editor/`, `lib/clients/` | Zustand store and history, typed API callers |
| API | `app/api/`, `proxy.ts` | Loopback-only routes for projects, resources, [optional artwork previews](agents.md#optional-artwork), export, store keys (`store-credentials/`), upload (`upload/`, `upload/plan/`), agents |
| Request guard | `proxy.ts`, `lib/api-request-guard.server.ts`, `lib/api-error-response.server.ts`, `lib/bounded-body.server.ts`, `lib/json-*.ts`, `lib/http-etag.ts`, `lib/project-ids.ts` | Loopback and same-origin guard, bounded streams, JSON, ETag, and project id helpers ([§4](architecture.md#4-project-sources-sessions-and-persistence)) |
| Sessions | `lib/session/` | Active session, request fence, Project Library, recents ([§4](architecture.md#4-project-sources-sessions-and-persistence)) |
| Managed projects | `lib/managed-projects/` | Managed catalog, lifecycle, archive, import |
| Server resources | `lib/project-asset*.server.ts`, `lib/system-fonts.server.ts`, `lib/storage-lock.server.ts`, `lib/private-json-document.server.ts` | Asset serving, system fonts, storage lock, private JSON documents |
| Agents | `lib/agents/`, `instrumentation.ts` | Agent registry, adapters, run guard, render broker ([§6](architecture.md#6-interfaces-for-people-and-tools)) |
| Output | `lib/export-*.ts`, `lib/store-upload*.ts`, `lib/store-credentials.server.ts`, `lib/store-key-folder.server.ts` | Export artifacts and progress, upload plans for all three stores, key store and its per-store status |

### Repository root

| Area | Owns |
|---|---|
| `store-specs.json` | Output destinations, families, exact sizes |
| `skills/screenshot-studio/` | Optional agent skill that discovers or initializes a project |
| `fixtures/`, `examples/` | Sample and regression projects, usage examples |
| `e2e/` | Browser, parity, and packed-CLI tests ([testing.md](testing.md)) |
| `scripts/`, `.github/workflows/` | Build, package, release audit, CI ([releasing.md](releasing.md)) |
| `site/` | Static landing page; `pnpm site:build` copies it with the display font and the desktop and mobile agent examples into `dist/site` ([testing.md](testing.md#ci-policy)) |
