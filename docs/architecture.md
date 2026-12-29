# Architecture & Technical Contract

This document describes durable technical boundaries: data, rendering, persistence, resources, and
the interfaces that connect them. It is the technical source of truth when a summary disagrees with
the implementation. [`docs/editor.md`](editor.md) owns UI/UX semantics, shared UI primitives, and
accessible interaction patterns; neither document is a delivery history or a roadmap.

## 1. System shape

Screenshot Studio is a pnpm workspace with one rendering model shared by its interactive editor and
CLI:

```text
packages/core  → strict model, rendering, validation, export, fonts, assets, storage contracts
packages/cli   → project management and headless render-host orchestration
apps/web       → Next.js editor, API routes, and the shared browser render target
```

```mermaid
flowchart TB
    WEB["apps/web<br/>Next.js editor · /api routes · /render"]
    CLI["packages/cli<br/>commands · render-host orchestration · store upload"]
    CORE["packages/core<br/>model · engine · validation · export · fonts · assets · storage"]
    SPECS[("store-specs.json")]
    WEB -->|"@screenshot-studio/core/&lt;domain&gt;"| CORE
    CLI -->|"@screenshot-studio/core/&lt;domain&gt;"| CORE
    WEB -->|"export, upload, capture import, fonts"| CLI
    CLI -.->|"runtime: dev/launch start the web host; export drives its own /render host"| WEB
    SPECS --> CORE
```

Solid arrows are package imports; the dashed arrow is a runtime process relationship, not an import.
Where each folder sits inside these packages is in the [Architecture map](architecture-map.md).

The layers point one way. `core` imports neither surface. `cli` is the Node services and command
layer: the editor's server routes import its public `@screenshot-studio/cli/<service>` subpaths
(export, check, upload, capture import, fonts, themes, templates, safe file publication), and `cli`
never imports `apps/web`. Two non-import edges point back. The first is the process that `dev` and
`launch` start, and `packaged-render-host.ts` alone decides where that host comes from: an
installed CLI finds the version-matched `@screenshot-studio/editor` package through Node
resolution; a source checkout runs
the workspace's `@screenshot-studio/web` app, accepted by its manifest name at `apps/web` beside
`packages/cli`, because a dependency cannot resolve the package that depends on it. A packaged CLI,
which carries `runtime/render-page.js`, never takes the source-checkout branch. The built-in
renderer fonts are not such an edge: core owns the files in `packages/core/assets/fonts`, and
`@screenshot-studio/core/fonts/files` is the one helper that locates and reads them. The editor's
`/fonts/[file]` route, which `next build` prerenders, and the CLI render host
(`render-host-server.ts`) both answer `/fonts/<file>` with the same `builtInFontResponse`, and
`pnpm build:cli-package` copies the same directory into the packaged CLI's `runtime/fonts`, so the
editor, its `/render` page, and CLI export load identical bytes at identical URLs.

`core` is framework-agnostic and does not depend on Next.js, HTTP, or a particular project picker.
The web shell owns selection and UI; the CLI owns command parsing and process orchestration. Both
surfaces use core model and rendering helpers rather than maintaining parallel implementations.
Inside `core`, dependencies between top-level domains use the package's public
`@screenshot-studio/core/<domain>` subpaths; relative imports remain local to one domain. This keeps
the internal dependency graph aligned with the contracts available to web and CLI.
Inside `apps/web`, dependencies outside the importing file's directory use the stable `@web/*`
alias; relative imports are reserved for modules in the same directory. ESLint enforces this boundary
so moving editor, component, or API files cannot silently reintroduce fragile parent traversals.
Root-owned E2E tests consume core and CLI through the same `@screenshot-studio/*` public subpaths as
runtime code; they never reach into `packages/*/src` by filesystem traversal.

| Concern | Contract |
|---|---|
| Model validation | Zod strict schema in `packages/core/src/model/schema.ts` |
| Render engine | Konva through one shared NodeConfig mapping |
| UI and CLI export | The same browser `/render` stage, driven by Playwright for CLI export |
| Output catalog | `store-specs.json` owns destination/family metadata and exact dimensions; TypeScript only decodes and selects it |
| Fonts | File-backed browser `FontFace` loading |
| Editor state | Zustand with persistent Project content separated from transient UI state |
| UI system | Local editor primitives, Tailwind, Lucide; no package-level design system until a second consumer exists |

## 2. Project model and ownership

`app-store-screenshots.json` is the only persisted Project document. It is versioned, strict,
git-trackable JSON: unknown fields fail validation and a new persisted field needs explicit schema,
renderer, fixture, and parity work.

Persisted `platform` and `device` values are technical identity, not user-facing copy. The strict
schema owns which pairs are valid. The unified `store-specs.json` catalog owns their shared
presentation and creation metadata together with every exact output target. Its vertical structure
is `platforms → families → targets`, so one family contains its labels, creation policy, lead target,
legacy replacement, and complete size list. `packages/core/src/export/specs.ts` strictly decodes that
document and rejects missing schema families, duplicate identities or dimensions, invalid
recommendations, unsafe replacement references, and lead IDs that do not resolve inside their
family. A platform is presented as a **destination** (for example, Google Play), and a
platform/device pair is presented as an **output family** (for example, Google Play · Android phone).
These catalog values are runtime configuration and are not persisted project fields.

The enforced schema is the authority for exact members and bounds. At a high level, a Project owns
metadata, file-backed fonts, a preferred export layout, ordered layouts, and optional publishing
identifiers. A layout owns ordered
screens; each screen owns its artboard, background, locale/direction, optional explicit store-target
variant identity, and ordered elements. Array order is meaningful for layout, screen, and z-order.

Layouts are independent authoring alternatives with an explicit `isolated` or `connected` mode.
Elements stay owned by one screen even when connected rendering lets decoration cross a crop boundary.
Only strict v1 element types and literals are valid. Workspace selections, viewport state, open panels,
history, source locators, recents, credentials, and server lifecycle metadata never enter Project JSON.

`meta.schemaVersion` names the schema a document was written in. The strict readers (`parseProject`,
`readProjectSnapshot`, and every command and route built on them) accept only the current
`SCHEMA_VERSION`: a newer version fails with advice to update the CLI, and an older one fails with
`ProjectMigrationRequiredError`, which points to `screenshots migrate`. Projects are never migrated on
load. An upgrade is an ordered list of pure steps over raw JSON, each from version N to N + 1, in
`packages/core/src/model/project-migration-registry.ts`; the steps run before strict validation. Two
writers persist a migration, both through `migrateProjectFile` in
`packages/cli/src/project-migration-service.ts`: `screenshots migrate` (`--dry-run` prints the same
steps and field diff and writes nothing) and the editor's update dialog (`POST /api/project/migrate`,
fenced by `X-Project-Id` and `If-Match` like a save). The transaction runs under the project mutation
lock and writes with `writeProjectConditionalAtomic`, so the file keeps its bytes until the person
confirms and the write commits, and a project already at the current version is not rewritten. Paths
that only show or manage a project (the Projects gallery, session activation, managed lifecycle reads)
use `readMigratableProjectSnapshot`, which migrates in memory only. `GET /api/project` answers an
older project with `422` and code `project-migration-required` instead of a document, so the editor
never holds or autosaves a migrated copy before confirmation. Import and archive export stay strict.
While version 1 is the only version, the registry is empty and tests drive the pipeline with an
artificial step.

The optional `publishing` block holds store app identifiers and nothing else:
`publishing: { apple?: { appId }, google?: { packageName }, microsoft?: { storeId } }`. `appId` is the
numeric App Store Connect Apple ID; `packageName` is a dotted Android application id; `storeId` is the
12-character uppercase Microsoft Store ID. The schema validates `packageName` and `storeId` because
they become store API path segments. The renderer and export never read it, so it cannot change pixels.
`screenshots publishing set|clear` edits it through the ordinary validated project write, and an empty
block is dropped so a project without identifiers keeps its bytes.

Store credentials never enter the project document, git, logs, CI artifacts, or the environment of
agents. The CLI reads them from environment variables
(`GOOGLE_PLAY_SERVICE_ACCOUNT_PATH`; `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`, and
`APP_STORE_CONNECT_KEY_PATH`; `MICROSOFT_STORE_CREDENTIALS_PATH`) or the matching flags
(`--service-account <path>`; `--key-id`, `--issuer-id`, and `--key-path <path>`; `--credentials
<path>`), which carry key file paths and key identifiers; key material, including the Microsoft Store
client secret, is never a command-line argument or an environment value. When none of a store's are given, `screenshots upload` reads
the per-user key store that the editor's Stores dialog and the human-only `screenshots store-key` write
through one implementation (`packages/cli/src/store-credentials.ts`). `store-key` needs an interactive
terminal, refuses the agent marker, and refuses a key folder inside a project. Only the CLI
entry point supplies that fallback, so the editor's upload route never reaches it. A saved key uploads
only after a person types `yes` to the plan in an interactive terminal, after rendering and before the
first store change; no flag skips the question and a partial explicit key is never completed from it. The repository GitHub Action does not
upload.
Text elements persist horizontal alignment and an optional vertical alignment; the shared renderer
treats an omitted vertical value as `top` so existing strict documents keep their pixels unchanged.
Text elements may also persist up to eight colour `fragments`: `{ start, end, color }` ranges of
`content` in UTF-16 code units, sorted by `start`, not overlapping, ending within the content, with
no edge inside a surrogate pair. They carry colour only, because a different weight would change
glyph advances that stock line breaking cannot measure. The field is optional, so a document without
it is unchanged and no `SCHEMA_VERSION` step exists for it. Every write that changes a layer's
content goes through `writeTextContent` (`model/text-fragment-remap.ts`): `applyElementPatch` (editor
inline editing, the inspector, Apply to, copy and translate import), `element text` with or without
`--all-sizes`, and `element set`. Its `remapFragments` takes the edit as the span between the common
prefix and suffix of the old and new text, widened to grapheme boundaries. A fragment before the
span keeps its offsets, one after it shifts, and one that contains it grows or shrinks with it. An
insertion at a fragment's edge stays outside it, so typing right after a highlighted word does not
extend the highlight. A fragment with an edge strictly inside the span is dropped, because nothing
says which part of the new text it covers, so no write keeps offsets that index the old text. A full
rewrite such as a translation therefore keeps only highlights that lie entirely inside the prefix or
suffix it leaves unchanged. The prefix is matched first, so when the old text repeats, the edit is
placed after the earliest match. Deleting the first "ab" of "abab" keeps the first "ab"'s highlight
and drops the second's, although the text that remains was the second; the result is valid, only the
colour can be the wrong one. Locale clone and copy-to-locale copy each layer whole, text and fragments
together. Text leaves the document with its highlights only as bracket markup
(`model/text-fragment-markup.ts`): `Track every [run]`, with `\[`, `\]` and `\\` as literals. Copy
and translation files use it in every cell of a row whose base-locale layer has fragments, and in no
other row, so literal brackets in existing copy and older files keep their meaning. Staleness
compares the serialized source, fit counts the text without brackets, and import replaces the
target's fragments with the cell's instead of remapping them. Markup carries no colour: the n-th
highlight takes the target layer's n-th fragment colour, else the base layer's, else the last of
those, so an unedited round trip writes nothing and reordered highlights of different colours swap
colours. `element text --markup` reads the same markup with the layer's own colours, then the
addressed layer's under `--all-sizes`, then those of its `highlightCounterparts`, or `--color`.
The `missing-highlights` Issues warning reports a text layer without fragments whose base-locale
counterpart, or else primary-size counterpart, has some. Both go through `highlightCounterparts`,
which pairs through `localeCounterpartScreen` and `slotCounterpart` as copy import does, so the
`--markup` fix the warning names takes the colours of the layer it reports.
The editor sets fragments from words selected in the inline editor. `snapFragmentRange`
(`validation/fragment-placement.ts`) first widens the selection to the nearest edges
`fragmentPlacementReasons` accepts, in each target screen's direction, so the editor never writes
an edge that export would refuse. `colorFragmentRange` (`model/text-fragment-edit.ts`) then cuts
overlapped fragments back, merges touching ones of one colour, treats the layer's own colour as
removal, and refuses a ninth. While a highlighted layer is edited inline, a DOM overlay paints the
draft's fragments as `remapFragments` carries them, the same result the commit writes. The overlay
is editor-only and never reaches the renderer or export.
Screenshot and decorative-image elements may persist a bounded Gaussian blur radius. Device-frame
elements use the same field for screenshot content only, leaving the bezel sharp. The editor and
browser export renderer apply that effect through the same cached Konva filter contract.
Screenshot elements (not images, device frames, or backgrounds) may persist `fit: "native"` (1:1)
with optional `nativeInsets: { top, right, bottom, left }` in whole source pixels; the project
schema rejects insets on any other fit. The shared mapping draws the inset source rect from the
box's top-left at exactly its source size, clipped to the box and never resampled, and ignores
`crop`. A store-size scale (synchronized variants, `fitElementsToArtboard`) moves a native shot's
centre but keeps its box and insets.

Screen-slot behavior is a layout-local output-family policy keyed by persisted platform, device, and locale.
New project scaffolds and the first primary screen for a platform/device normally persist `synchronized`.
When adding or importing the first primary screen for a new locale, it inherits `synchronized` only if all
existing locales for that platform/device use it. Standalone exact-size templates and promotion targets
keep their separate policy. An omitted policy means `independent` for backward compatibility with existing
v1 documents. A primary-size screen has no
`storeTargetId`; an exact-size screen has one. In independent mode an exact-size screen may use
`variantOf` to pair with a compatible primary slot, or remain standalone when that size has more
screens. Removing a primary slot in independent mode preserves its exact-size composition by
detaching any paired exact screens; an explicit force-cascade operation may remove the whole pair.
In `synchronized` mode every exact target has the same ordered logical slots as the primary
size and every exact screen references its primary slot. Core mutation helpers mirror slot add,
delete, and reorder across those rows without sharing element identity or content. Enabling
synchronization reconciles to the longest existing row, preserves existing content, and materializes
fitted counterparts only for missing slots. Editor and CLI mutations consume this core policy rather
than implementing their own platform- or size-specific rules. Removing an exact output target removes
the complete size row; it is distinct from deleting one independent screen slot.

A primary-size screen persists no target and exports at its family's current catalog lead, so the
lead implicitly binds every saved primary screen. The iPhone family leads with its Dynamic Island · Medium target (id `6.3`)
because App Store Connect requires a screenshot in that display class, which makes a lead-only export
submittable. iPhone target labels name the App Store Connect display group (Dynamic Island or
Face ID, Large or Medium) instead of inches, because one inch size spans several upload groups
(6.1" is both iPhone 16 and 17e); the persisted ids keep their inch form. Each iPhone target also
lists the `devices` whose store listing shows that upload, newest first, identically on its landscape
twin. The list is display data only and is updated when Apple adds a phone to a group; the git
history of `store-specs.json` is the record of past lineups. The Android tablet family leads with a 9:16 portrait target because Google Play's
large-screen guidance and recommendation eligibility name only 16:9 and 9:16; its former 10:16 lead
stays in the catalog as the migration source. Changing a family's lead is therefore a breaking
catalog change that requires the explicit core `migrateLeadTarget` operation (CLI
`screen migrate-lead`); projects are never migrated on load. Per layout and locale it moves a family
whose primary screens all fit the previous lead:
each root takes over its existing current-lead variant's content, or is fitted in place through
`fitElementsToArtboard`, and its original content stays unchanged as a previous-lead variant. Screen
ids, slot order, and other variants' pairing are preserved. Families already compatible with the lead
are left alone, ambiguous families are refused rather than guessed, and exporting an unmigrated
family fails with a pointer to the command.

`store-specs.json` is the single runtime authority for configured Apple, Android, Windows, and Web
destinations, output families, creation policy, and exact dimensions. The catalog is deliberately
curated, not an archive of every size a
store has accepted historically: Apple entries cover selected accepted sizes, while Google Play and
Microsoft Store entries are recommended presets within their broader requirements. Store rules can
change independently of an application release. Before submission, compare the runtime catalog with
the official [App Store screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/),
[Google Play preview-asset requirements](https://support.google.com/googleplay/android-developer/answer/9866151?hl=en),
and [Microsoft Store screenshot guidance](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images).
Documentation may explain policy, but it must not duplicate the dimensions or become a competing
source of runtime truth.

Device frames are presentation elements only: they neither select a destination/device family nor
determine an export size. Bundled presets use renderer-owned, brand-neutral vector geometry; official
Apple device artwork and other vendor frame assets are not bundled. A persisted frame preset id
therefore selects visual treatment inside the artboard, not a claim about the exported target or a
specific hardware model. Realistic phone and tablet presets (`phone-island-*`, `phone-pinhole-*`,
`tablet-slim-*`, `tablet-widescreen-dark*`) are authored in millimetres for a generic device class
(`packages/core/src/model/device-frame-realistic.ts`) and normalized into the same box-relative
recipe; their screen slots match the native capture proportions of that class. Each `-landscape`
id is derived from its portrait geometry by a rigid quarter turn (`landscapeGeometry`), so its slot
matches the class's landscape capture and it needs no renderer vocabulary of its own. Their side buttons
sit in an optional recipe `bodyInset` gap between the element box and the body, so every painted
pixel stays inside the element box. Recipe additions are additive: a recipe without `bodyInset` or
`buttons` produces exactly the node configs it produced before, which
`packages/core/src/engine/device-frame-baseline.test.ts` locks for every earlier preset, including
the portrait realistic ones. Official
vendor bezels are user-supplied project images composed with a screenshot in an ordinary group, not a
frame preset or a new schema field ([device frames](device-frames.md)). `screenshots element bezel`
detects the bezel's enclosed transparent screen area in core (`custom-bezel.ts`) and adds that group;
`screenshots asset import --width` rasterizes SVG artwork to PNG because the renderer draws only
raster project images. Non-device targets such as the Android Play Feature Graphic live alongside
device sizes in their owning family's `targets` list and are identified by target metadata rather
than by a fake device or frame. Play Feature Graphic is an exact `kind: "promotion"` target in the Android phone output
family. The creation starter materializes it as a standalone exact-target screen in an independent
set, so its default bundle contains no structural phone portrait. `ensureStoreTargetVariant` refuses a
promotion target in a synchronized family, which would need one per slot, and a second one in any
family; the editor and CLI keep **Sync sizes** off while a family has one, and export preflight warns
(`duplicate-promotion`) about a project that already repeats it. Landscape iPad and Android tablet
templates materialize their exact target as an ordinary `variantOf`/`storeTargetId` screen beside the
family lead root, so export never falls back to a portrait lead target with a different aspect ratio.
When no explicit `STORE_SPECS_PATH` is configured, the web runtime resolves this authority from the
invocation/workspace root even when a package runner changes its process directory to `apps/web`.
The exporter validates configured targets, exact dimensions, opaque output, and safe paths; it does
not validate store-listing copy, count, or portal metadata.

## 3. Rendering and export parity

Render/export parity is the primary invariant. The editor preview, static render route, UI export,
and CLI export all traverse the same core mapping and browser Konva stage. `screenshots export` and
`check --render` drive Playwright against the CLI's own loopback render host
(`render-host-server.ts`), which serves only the shared `/render` document, the render page bundle,
project assets, and the built-in fonts; `dev` and `launch` still start the web host. No path
substitutes a Node canvas, Cairo, or a second text layout path.

The web host ships apart from the CLI. `@screenshot-studio/cli` carries the render page and fonts, so
export and check need nothing else; `@screenshot-studio/editor` carries only the prebuilt standalone
web host (`runtime/web.zip`). `packaged-render-host.ts` finds that package through Node resolution
from the CLI, refuses one whose version differs from the CLI's, and names the install command when it
is missing; a source checkout runs `next dev` in its `@screenshot-studio/web` app instead (§1).

```mermaid
flowchart LR
    P["Project snapshot"] --> ENG["core engine<br/>renderScreen · elementToNodeConfig"]
    S[("store-specs.json<br/>exact target size")] --> ENG
    ENG --> ED["Editor preview<br/>EditorStage"]
    ENG --> RR["/render host<br/>shared render page"]
    UIX["Editor export<br/>POST /api/export"] -->|"pinned Chromium"| RR
    CX["screenshots export / check --render"] -->|"Playwright"| RR
    RR -->|"Stage.toDataURL(pixelRatio)"| PNG["Opaque PNG per target"]
    PNG --> BUNDLE["PNG bundle"]
    BUNDLE --> WS["web-share profile"]
    BUNDLE --> FL["fastlane profile (CLI and MCP)"]
    BUNDLE --> UP["screenshots upload<br/>Google Play · App Store Connect · Microsoft Store"]
```

The `/render` document and the browser page it loads are one framework-free module,
`packages/cli/src/render-host.ts` and `render-page.ts`. `render-page-build.mjs` bundles the page with
esbuild into one script; the editor serves that bundle at `/render-page.js` through
`render-page-loader.mjs`, so no host compiles its own copy of the render page. The built-in
`@font-face` rules live in `packages/core/src/fonts/built-in-fonts.css`, imported by the editor and
bundled into the render page. The packaged CLI ships that bundle as `runtime/render-page.js` and the
built-in fonts as `runtime/fonts/`; a source checkout builds the bundle with the same function and
serves the fonts from `packages/core/assets/fonts`.
`e2e/cli-render-host-parity.test.ts` holds the CLI host to the editor host pixel for pixel.

Every Konva stage in this picture runs in a browser and gets its node configs from the same core
mapping. Profiles and upload package or send finished PNGs; none of them renders pixels.

Every output is rendered at the selected exact target with `Stage.toDataURL({ pixelRatio })` and
flattened to an opaque PNG. Equivalent files need not be byte-identical because metadata and
compression may differ, but dimensions and visual output are verified by targeted parity coverage.
New render-affecting fields must extend the shared mapping and parity tests together.
Validation that depends on rendered geometry, such as text overflow, measures the same
`elementToNodeConfig` text config with Konva's own layout in the browser; it never estimates metrics
on a separate path. `screenshots check --render` reads the core Issues engine from the `/render` host
(`window.__collectIssues`, set with the stage's fonts and images), so the CLI reports the same issues
as the editor; without `--render` it runs the same engine in Node and skips text measurement.

Colour fragments keep Konva's stock line breaking. For a text element with `fragments`, the shared
mapping adds only a draw-only `sceneFunc` (`engine/text-fragments.ts`) to the same `Konva.Text`
config, so wrapping, Fit text and overflow measure exactly the node they measure without fragments,
and text without fragments maps to the config it always did. The `sceneFunc` repaints each wrapped
line the way `Konva.Text` draws it, in clip passes: the base colour outside the fragment columns,
each fragment colour inside its column, and any shadow once beforehand so a colour edge never cuts
it. A column comes from the canvas width of the line's logical prefix. That is a visual position
only when the edge is not inside a grapheme cluster, a word of a joining script such as Arabic, or a
run of the other writing direction, so the core Issues engine reports a `fragment-placement` blocker
for those edges, from a reduced Unicode bidi resolution of the paragraph, in the editor and
`screenshots check` alike. Export enforces the same rule without consulting Issues:
`validateBundleFragments` refuses such a screen before rendering in CLI export, the editor export
route, and upload, naming the screen and the layer. Highlighting a whole embedded run, such as a
product name in Hebrew copy, is exact.

A `native` screenshot is verified in the export itself, not only in tests. `renderStoreReadyPng`,
which CLI export, the editor export route, and upload all reach through `exportBundle`, decodes the
finished PNG and the source file (stored values, ICC ignored) and fails the file unless the box
region holds exactly the cropped source's RGB values; decoded pixels are compared because the PNG is
re-encoded. It needs an export scale of 1, a whole-pixel box equal to the cropped source on the
artboard, and an opaque 8-bit PNG source, and names the screen, layer, and first differing pixel
otherwise, with a hint when the source carries a color profile the browser converted. Before export,
the core Issues engine reports a `native-placement` blocker per layer for everything it can see
without pixels (scale, fractional position, rotation or opacity on the layer or its group, radius
or blur, box versus cropped size, artboard edges, later layers overlapping it), for the editor and
`screenshots check` alike; the export check stays the authority.

Parity coverage runs against the pinned Playwright Chromium; `screenshots export --browser
chrome|msedge|auto` can launch an installed system browser, which is outside that coverage.

Connected mode is still one project model: each exact platform/device/locale/store-target group is
rendered as a gapless strip while elements retain owner-local coordinates. Export always takes one
requested artboard crop; it never stitches a separate image or slices a finished PNG. An RTL group
runs right to left in project order, so a direction change, which mirrors each screen in its own
artboard, mirrors the whole strip and keeps seams continuous without reordering exported or uploaded
screens: the first screen sits at the strip's right end.

Export profiles are separate from platforms. The default `store-bundle` profile (PNG bundle in the editor)
and `web-share` use PNGs from the shared browser renderer. Web Share packages those outputs
with local HTML, CSS, metadata, and an Open Graph image. The
`fastlane` profile, available through the CLI and MCP, renames the same PNGs into the `fastlane deliver`/`supply`
tree and skips sizes fastlane cannot upload. An unfiltered fastlane export then removes generated
images the new set no longer contains, inside the same publication guard
(`packages/cli/src/fastlane-prune.ts`).

Every export renders with `requireImages`, so a screen whose image is missing or does not decode fails
instead of shipping the placeholder. The page answers with core's `missingImagesOnScreen`, which filters
the Issues engine's `missing-image` results for the images that stage loaded; in a connected strip a
neighbour's layer counts where it reaches the exported artboard. `renderScreenToPng` alone still draws
placeholders, for parity tests.

`screenshots export` isolates a bad slide: a default or `web-share` bundle reports each screen with an
unknown size, an artboard that cannot scale, or a failed render, publishes the rest, and exits 1; it
writes nothing when every screen failed. Unresolved fonts, a missing font file, and fastlane mapping
errors still stop the whole bundle, because they are not one slide's problem. This is
`runExportCommand`'s `skipFailedScreens` option, set only for `screenshots export` (terminal and editor
run) and kept out of the dependencies that store uploads pass through, so an upload stays
all-or-nothing. The `fastlane` profile reports every failed screen too, but then writes and removes
nothing, because its tree exists to be uploaded. `web-share` lists only the files it holds. An
unfiltered default bundle never deletes: it warns about generated-looking PNGs in the tree that it did
not write (`packages/cli/src/stale-bundle-files.ts`). `export --screen` writes
`<platform>-<device>-<size>-locale-<locale>.<screen id>.png`, so two screens never share a file.

`screenshots upload --store google` renders through the same bundle export into a temporary folder,
laid out by the shared store upload plan (`packages/cli/src/store-upload-plan.ts`), which also owns
the store locale and Android slot mapping the fastlane profile uses. The plan replaces each touched
Play slot as a whole in project screen order, leaves other slots and locales alone, and enforces the
8-screenshot and single-Feature-Graphic limits before anything is rendered. The Google Play client
uses `fetch` and `node:crypto` only: a service-account RS256 JWT is exchanged for an OAuth token, and
one androidpublisher v3 edit is opened, every planned locale is checked against the existing listings,
the touched slots are listed, deleted, and refilled, and the edit is committed once. Any failure
before the commit abandons the edit; requests time out after 60 seconds and are never retried. Production endpoints are constants in code;
tests inject a loopback mock through the command's dependencies, never through the environment.
`--dry-run` is offline and opens no edit.

`screenshots upload --store apple` uses the same plan module and render path. Which App Store Connect
screenshot set a target fills is catalog data: every App Store target in `store-specs.json` carries
`appStoreConnect: { displayType }` (an API `ScreenshotDisplayType` value, validated against the enum)
or `appStoreConnect: { unsupported: "<reason>" }`, which the plan reports as skipped. Landscape
targets share their portrait twin's display type; iPhone Duo targets are unsupported because the API
has no display type for them. The data is optional so custom catalogs stay valid; an unmapped App
Store target is skipped. The plan groups sets by App Store platform (Mac, Apple TV, and Vision Pro
display types belong to their own platform's version, everything else to iOS), locale, and display
type in export order, and enforces 10 screenshots and one size per set: where two sizes share a
display type, the family lead's size (then a root screen's) is kept and the rest are skipped. The client signs an ES256
JWT over the `.p8` key with `node:crypto` (15-minute lifetime, reissued a minute before expiry) and
calls the v1 API with `fetch`. Version selection and localization lookup run before rendering. App
Store Connect has no atomic commit, so execution is set by set: delete, then reserve, upload the
parts (sent to Apple's presigned URLs with only the headers Apple returns, never the token), commit
with the MD5 checksum, and poll `assetDeliveryState` with a bounded wait. The first failure stops
the run and the report records each set as replaced, partial, failed, or untouched; the exit code is
non-zero unless all are replaced. The API root is a constant overridable only through the command's
dependencies.

`screenshots upload --store microsoft` uses the same plan module and render path through the
Microsoft Store submission API (`packages/cli/src/microsoft-store-client.ts` and
`microsoft-store-upload-command.ts`, `fetch` and `jszip` only). The plan maps the Windows `desktop`,
`xbox`, and `holographic` families to the listing image types `Screenshot`, `XboxScreenshot`, and
`HoloLensScreenshot`, keeps one size per screen (the family lead, then the root screen), enforces 10
desktop and 8 other screenshots per listing, and matches project locales to the app's existing
listing keys. Azure AD client credentials (`tenantId`, `clientId`, `clientSecret` in one JSON file)
are exchanged for a token before rendering; an app with an in-progress submission or without a
published one is refused, and the last published submission is read so a missing listing stops the
upload before rendering. After rendering, one submission is created (a copy of the last published
one), the touched slots' images are marked `PendingDelete` and the new ones appended as
`PendingUpload` in the otherwise unchanged submission resource, the ZIP archive goes to the SAS URI
as `Put Block`/`Put Block List` (never with the Azure AD token), and the submission is committed once
and polled out of `CommitStarted` with a bounded wait. Any failure before the commit, a rejected
commit, and `CommitFailed` delete the submission; a commit without a response or a timed-out poll is
reported as unknown. Endpoints are constants overridable only through the command's dependencies.
The editor offers this store through the same routes as the others (below).
[Microsoft Store upload](microsoft-store-upload.md) is the user-facing contract and lists the
documented API limits.

The editor uploads through the same command, not a second implementation. `POST /api/upload/plan`
reads one project snapshot and builds the plan with the CLI plan module (the whole layout's Android
screens; the export dialog's size and locale checks do not narrow it). Its `planHash` is the SHA-256
of `{ store, projectId, revision, layoutId, identifier, plan }`, where `plan` is the projection the
CLI's `--json` report prints, and the server keeps the last 8 issued hashes per project, so two tabs
reviewing different layouts can each confirm. `POST /api/upload` takes `{ store, layout, planHash }`
under the project mutation guard and `If-Match`: it consumes that issued hash (one confirmation
allows one attempt), recomputes the plan, and answers `409` when the hash is missing, not the one
issued (`plan-not-confirmed`), or no longer matches the project or store (`plan-stale`). For Google
it then calls `runUploadCommand` with `--service-account` set to the key store's file, a
`startWebServer` stub that renders through the running Next host like `/api/export`, the same pinned
Chromium session `/api/export` opens (not `SCREENSHOTS_BROWSER`), and an `exportBundle` wrapper that
refuses a revision other than the reviewed one and reports rendering and then an indeterminate
`uploading` phase through the export progress registry. The response is the CLI's JSON report plus
its preflight warnings; CLI errors are already sanitized and are returned as `502`.

For `store: "apple"` the plan route builds the plan with `appStoreUploadPlan(entries, catalog)` from
the same snapshot and the active store catalog, and, when the key store has an App Store Connect
key, reads each touched platform's editable versions with the CLI's App Store Connect client (the
key is read from its `.p8` file on the server; nothing about it reaches the response). The plan
request takes an optional `version`: a platform with one editable version uses it, platforms with
several use `version`, which must be a string all of them list (`422` `unknown-version` otherwise),
and a platform with none sets `blocked`. The hash input adds `versions` (platform, editable version
strings and states, selected version) and `version`, so a picked version is confirmed like the rest
of the plan and a changed remote version state makes the recomputed plan `plan-stale`. The plan
route holds the agent-run fence (`423`) because it uses the key, and App Store Connect failures are
`502`. `/api/upload` for Apple refuses a plan without a key (`not-configured`), with `blocked`
(`version-unavailable`), or without a picked version (`version-required`), then calls
`runAppStoreUploadCommand` with `--key-path` set to the key store's `.p8`, `--version` when a
version was picked, the key id and issuer id in the command's `env` dependency (never `process.env`,
which editor-started agents inherit), and the same render, Chromium, progress, and error seams as
Google. A run that stops part-way returns `201` with the per-set report, and the operation's
progress ends as failed.

For `store: "microsoft"` the plan route builds the plan offline, like Google, with
`microsoftStoreUploadPlan` over the layout's Windows entries; the hash input is the same projection
`screenshots upload --store microsoft --json` prints. Listing keys and the published submission are
read by the CLI at upload time, after the confirmation. `/api/upload` refuses a plan when the key
store has no readable Microsoft Store credentials (`not-configured`), then calls
`runMicrosoftStoreUploadCommand` with `--credentials` set to the key store's `microsoft-store.json`
and the same render, Chromium, progress, and error seams as Google; the run commits once or throws.

The UI export route renders into a unique request-owned staging directory, copies the finished ZIP
into the one-shot artifact store, and removes the unpacked staging tree before responding. Its `201`
`no-store` ticket exposes only `downloadUrl`, `filename`, `expiresAt`, preflight warnings, and the
`written`/`total` counts, `failures` (screen id, bundle-relative path, reason), and `stopped`; server
filesystem paths are not client metadata. A missing artifact returns `404`, an expired artifact
returns `410`, and clients must not buffer, reuse, or retain an export artifact after download.
Optional `sizes` (`platform/device/targetId`) and `locales` lists filter the full `buildBundleEntries`
list, so the selected files keep the paths an unfiltered bundle gives them. The UI route skips a file
that fails to render and reports it, and fails only when no file renders.
An optional opaque export operation id exposes short-lived, bounded progress snapshots while that
same request retains its normal lifecycle and project-mutation guards. Progress reports attempted
outputs plus packaging/finalization phases; it is auxiliary status, not artifact authority.
`POST /api/export/progress?operationId=…` asks that running export to stop (`202`; `404` once it is
not running). `exportBundle` checks the stop before each file and reports `attempted`, `written`, and
`stopped` once rendering ends; files rendered so far are packaged and published as usual, and a stop
before the first file returns the `201` result with `written: 0`, `stopped: true`, and no artifact
ticket. Unlike the export `POST`, the stop request carries no project session or revision fence: the
unguessable operation id is its only guard, which is acceptable for the localhost-only host.

## 4. Project sources, sessions, and persistence

An active project is a request-scoped session, not one process-global filesystem path. A source
adapter opens a local file, managed project, or future provider into a validated Project snapshot,
revision evidence, capabilities, and the resource services needed for that source. Browser clients
receive only safe descriptors; server-only locators and filesystem paths are not project fields.
The canonical Workspace route is `/editor/[entryId]`, where `entryId` is an opaque managed
`project_*` or local-history `recent_*` Project Library identity. That route activates the named
entry before editor resources mount and fails closed when the entry is invalid or unavailable; it
must never render a different cookie-selected project as a fallback. A local session's SHA-256
`projectId` remains a request fence and is not interchangeable with its `recent_*` entry identity.
The legacy `/editor` route remains a session-based compatibility entry and may canonicalize only
when the active selection already exposes an exact managed entry identity.

Every `/api/*` request first passes `apps/web/proxy.ts`: it answers `403` to a non-loopback `Host`
(DNS rebinding) and to any non-GET/HEAD request whose `Origin` host differs from `Host` or whose
`Sec-Fetch-Site` is `cross-site` or `same-site`. Requests without `Origin` (CLI, Playwright) pass.
`GET /api/asset` also refuses a foreign `Sec-Fetch-Site` and sends `Cross-Origin-Resource-Policy:
same-origin`, so a page the user visits cannot probe for local images.
Route-level loopback checks stay as defense in depth.

The installed CLI opens a project folder (`ss-studio .`) through `POST /api/instance/open`, the one
route that takes a filesystem path from a client. It refuses with `403` a request that carries an
`Origin` header (every browser POST does), lacks `X-Screenshot-Studio-CLI: 1`, or has a non-loopback
`Host`. The host opens the absolute project path as a local session, records it in recent projects,
and returns its `recent_*` entry id; the CLI opens `/editor/<entryId>`, so the path never appears in
a URL.

Every project-bound operation resolves one active context and sends its `X-Project-Id`; a missing
identity returns `428` and an inactive identity returns `409`. Versioned operations such as save,
interactive resource mutation, and export additionally send exactly one strong quoted `If-Match` ETag.
A missing revision returns `428`, a malformed ETag returns `400`, and a revision conflict returns `412`
with the current ETag. Routes use request-fence helpers or equivalent direct validation. Identity-only
lifecycle operations, such as Close project, require the project identity but not a revision. A failed
open or save preserves the last known-good active state rather than silently targeting another project.

```mermaid
flowchart LR
    BR["Editor in browser"] --> PX["apps/web/proxy.ts<br/>loopback Host · same-origin writes"]
    PX --> FENCE["Request fence<br/>X-Project-Id: 428 / 409<br/>If-Match: 428 / 400 / 412"]
    FENCE --> SES["Project session<br/>source adapter → snapshot + revision"]
    SES --> LOCK["Mutation lock<br/>read → calculate → atomic write"]
    CLIW["CLI or agent in the project folder"] --> LOCK
    LOCK --> DOC[("app-store-screenshots.json")]
    GEN["Exports and imported files"] --> PUB["Safe file publication"]
    BR -.->|"GET /api/project + If-None-Match<br/>every 2 s and on focus"| DOC
```

Other writers, such as the CLI or an agent the user runs in the project folder, change the file
without telling the editor. While its Workspace is visible, the editor sends `GET /api/project` with
`If-None-Match` set to its revision every 2 seconds and on window focus. These checks wait for the
editor's own queued saves to finish first, so its own write is never mistaken for an external one. The
route answers `304` while the revision is unchanged. A `200` for the same `X-Project-Id` at another
revision reloads the project through the normal resource load, the only render path. A `422`
half-written file is ignored until it validates. A save the user started is never cancelled for an
external change: it fails its `If-Match` with `412`, the bytes on disk stay untouched, and the user
resolves the conflict ([`docs/editor.md`](editor.md)). Only `app-store-screenshots.json`
is compared, so a change to an asset file alone is not detected.

The core `StorageAdapter` owns loading/saving the Project document and explicitly submitted asset
bytes. Resource services own fonts, templates, themes, imports, processed assets, and export
artifacts. This separation keeps storage extensions from accidentally claiming ownership of every
file in a project.

Local read-modify-write operations use the core mutation-lock adapter around the complete
read → calculate → atomic-write transaction. The coordinator is for one local filesystem, not a
distributed lock. See [Project mutation locking](project-mutation-locking.md) for lifecycle,
recovery, defaults, and tests.

Generated files use a separate fail-closed publication boundary with path containment, no-follow
checks, owned staging, and identity-aware cleanup. See [Safe file publication](safe-file-publication.md)
for the exact contract and its local-filesystem limitations.

## 5. Resources and trust boundaries

Project assets and fonts are project-relative, local files. Asset discovery and serving enforce both
lexical and canonical containment; symlink escapes and unsafe paths are rejected. The browser never
treats a selected Folder, ZIP, or JSON input as a trusted server path: browser transfer validates a
bounded input and publishes a managed copy before activation.

Interactive image import accepts bounded PNG, JPEG, or WebP bytes, derives the stored extension from
the content, and publishes a collision-safe file under project-local `assets/imported/` while holding
the project mutation lease. Import itself does not rewrite the Project document; the ordinary editor
mutation assigns the resulting project-relative path to a screen element or background.

Capture import adds each capture as a primary screen whose artboard is the capture size, with one
full-bleed `screenshot` leaf. Export refuses an aspect change, so a capture taller than its family's
lead size cannot export that way; for Android phones (20:9 captures against Google Play's 2:1 cap)
`captureFraming` instead gives the screen the lead size from `store-specs.json` and puts the capture
whole into a `phone-pinhole-dark` `device-frame` leaf with `fit: "contain"`, inset from every edge.
Other families keep the capture size and the `unexportable-capture-size` warning.

Capture import names every capture resource `assets/imports/<capture-key>-<digest12>.png`, where the
capture key is `slugify(platform-device-locale-stem)` (`captureImportKey`) and the digest prefix is
the SHA-256 of the bytes. That filename is the persisted refresh identity, so its derivation must not
change: `import --refresh` repoints every raster reference in the selected layout (image backgrounds,
screenshot, image, and device-frame leaves, including group children) whose `assetUrl` is exactly
that key with any digest to the new bytes. Refresh never adds, removes, reorders, or resizes screens
or elements; a capture nothing references is reported, not added. Because a key has one owner, add
mode refuses (`duplicate-capture-key`) a capture whose key repeats in the input or is already
referenced in the layout. Replaced files stay on disk,
unreferenced. Captures imported before the key naming (resources named after a suffixed screen id)
are not matched.

Device capture (`screenshots capture ios|android`, see [capture.md](capture.md)) reads screens
from booted iOS Simulators (`xcrun simctl io <udid> screenshot`, macOS only) or adb devices and
emulators (`adb -s <serial> exec-out screencap -p`, any OS) and hands the PNG bytes in memory to the
same discovery, plan, and transaction as `import`, each as the input path
`<platform>/<device>/<locale>/<name>.png`. A capture therefore has exactly the capture key and refresh
identity of an imported file at that path; there is no capture-specific project state. A run may list
several names (captured in turn after a `--delay`) and several devices (each resolved to a distinct
output family before the first capture); the whole batch is one import transaction. `--save-raw`
publishes each original at its import path through the create-only safe file publisher as soon as it
is taken, outside the project's managed `assets/`. Tools run from
argument arrays without a shell, under a timeout and an output cap; `simctl` writes into a fresh
private temporary folder that is removed afterwards. The project, layout, and store specs load before
any device is touched, and nothing reaches the project except through the import transaction.

Custom fonts are registered project assets under `assets/fonts/`. The shared renderer also ships a
small versioned built-in font catalog so text authoring works before a project adds font resources.
Built-in identities resolve to local renderer-owned bytes in both editor and CLI export. Operating
system fallbacks remain rejected because they make output depend on a machine. Google-font requests
may occur only at add time; later editor rendering and CLI export use local bytes.

The catalog holds five families. Studio Sans (Noto Sans, Latin and Latin-1, weight 400) stays the
default text font, so existing documents and new text keep their metrics. Studio Display (static
Inter Display 4.1 at 400, 600, and 800, covering Latin Extended-A, Cyrillic, and Greek) gives built-in
Design Packs and screen packs headline weights and those scripts. Studio Serif (Fraunces),
Studio Condensed (Barlow Condensed) and Studio Rounded (Nunito) each ship Latin and Latin Extended
cuts at 800 and reuse Inter Display 800 for Cyrillic and Greek. Built-in packs and templates cannot
carry font files, and registering a font at apply time would need the network and copy files into the
project, so the renderer ships these bytes instead. Each built-in identity is a composite family:
`built-in-fonts.css` adds Noto Sans Arabic and Noto Sans Hebrew faces of the same weight under the
same family name, limited by `unicode-range` to those scripts, and gives Studio Sans, whose primary
face stops at Latin-1, the Noto Sans Latin Extended, Cyrillic, and Greek subsets the same way. The
browser draws those scripts from bundled bytes while every other character keeps its primary-face pixels. `BUILT_IN_FONT_FACES`
in core mirrors those rules, and `registerProjectFonts` loads each identity with a sample that reaches
every face, because `FontFaceSet.load` fetches only faces whose range meets its text. CJK is not
bundled (one weight of one CJK locale is several megabytes against the CLI's 4 MB package budget): a
CJK locale registers its Noto Sans SC/TC/HK/JP/KR font through the ordinary font flow, template and
Design pack materialization set that locale's built-in text in it when it is registered, and
`screenshots font apply <family> --locale <l>` moves existing text. The core Issues engine warns
(`missing-glyphs`) when visible text in a built-in identity has characters that identity's bundled
faces cannot draw, using code point coverage generated from the font files
(`built-in-font-cmaps.ts`), because those characters would fall back to a machine-dependent system
font. Project fonts are not checked; core cannot read their files. The editor's Issues row offers a
Fix that reads the live layer: the locale's recommended script font (for example Noto Sans JP) when
the project registers it, at the closest registered weight; otherwise a built-in identity that draws
every character (for example Studio Display for Vietnamese set in Studio Sans, which lacks Vietnamese
tone letters), at the closest weight. Either way it changes one layer as one undo step and never
registers a font; when neither applies, Go to is the only action. See `docs/typography.md`.
Importing an installed font copies the chosen file into the project as an ordinary `uploaded` font,
so it does not make the operating system a dependency of the project.

Themes and project templates are project-local inputs that produce ordinary strict Project literals.
The application also ships global read-only built-in template, screen pack, and Design Packs
catalogs, defined in code and never read from disk; a project may add its own packs in the same
shapes (see Project packs below). Selecting a built-in template materializes an
ordinary editable root or root/target-variant pair. A built-in screen pack (`TemplatePack`: id, name,
platform, device, style tag, and an ordered list of `ScreenTemplate`s) appends each of its screens the
same way, in one project update; the style tag names the Design pack its literals were baked from and
is not persisted. Five styles (Clean, Aurora, Midnight, Poster, Sunrise) each pair a Design pack with
a six-screen pack (hero, three features, social proof, call to action) for iPhone 6.3″ and Android
phone portrait. iPad 13″ and Android tablet portrait carry Clean and Aurora, and macOS 2880×1800
carries Clean and Poster. A landscape artboard keeps the copy in a phone-width column beside the
device, so it wraps as on a phone, and draws no style art, which is laid out around a portrait stack.
Each pack derives its geometry from the exact store artboard, sets type in Studio
Display, and draws generated art from shapes, because a global pack cannot carry image assets. The
picker previews in `apps/web/public/template-previews/<pack>/<screen>.png` come from the same renderer
and are static files; templates without one show a static placeholder, never a second render path.
`GET /api/templates` returns project `templates`, starter `builtIns`, and the full built-in `packs`.
A single pack screen is a built-in template too: `POST /api/templates` with `source: "built-in"` and
CLI `template add <id> --built-in` accept a pack screen id (`clean-iphone-hero`) and append only that
screen, while `source: "built-in-pack"` / `--pack` still append the whole pack. Panorama packs
reuse those six screens for the four styles whose background has no horizontal component, and add
shape art drawn once across the pack's strip. Each shape belongs to the screen holding its left edge
and leads that screen's elements, so connected rendering draws it behind every later screen's copy
and device. In an RTL locale each screen mirrors in its own artboard and the strip runs right to left,
so the art mirrors as one strip: each shape then holds its owner by its right edge and still reaches
only screens drawn after it. A panorama pack is added only whole and only to a connected layout; its screens are not
single templates, because each carries just its share of the art. Showcase packs (Midnight and Poster on both phones)
reuse the same six-screen stack but stage each slot differently through `SHOWCASE_SLOTS`: text above
or below, a device tilted about its centre (stored as a literal `rotation` with the top-left `x`/`y`
Konva needs), a second smaller `device-frame` behind the first on Feature 1, and a stat headline on
Social proof. Every device's rotated bounds stay inside the artboard width and clear of every text box. Applying a Design pack writes its solid or linear-gradient background to every
screen of the target layout, including exact-target variants, and bakes palette and typography into
role-tagged element literals, replacing a role-tagged shape's gradient with its solid palette color. Typography sizes are fractions of each screen's artboard short side,
and letter spacing is a fraction of the baked size, so one pack fits artboards from 384 to 3840 px.
Applying a pack does not move or resize elements; the pack id is not persisted. No global template,
screen pack, or Design pack definition is copied into a project, and no catalog becomes hidden
renderer state. Asset preprocessing is explicit and non-destructive;
results are new local files that a user may deliberately assign to an element.

### Project packs

A project may carry its own packs in `packs/<id>/` next to `app-store-screenshots.json`, so a team
can copy a house pack between projects. Each folder holds exactly one manifest:
`screen-pack.json` is a `TemplatePack` and `design-pack.json` a `DesignPack`, validated by the same
strict schemas as the built-in catalogs (`packages/core/src/templates`, `packages/core/src/themes`),
so there is no second format or validator and no project field. The folder name must equal the pack
id, and an id that repeats a built-in pack of the same kind is rejected, so lookup by id is never
ambiguous.

The trust boundary matches other project resources. `@screenshot-studio/core/packs` reads packs on
the server or in the CLI only; the browser receives parsed packs from the fenced `GET /api/themes`
route. Screen pack asset URLs are `ProjectRelativePath`s, which rejects `..`, absolute paths, and
schemes, and they resolve against the pack folder. Every manifest and asset must be a regular file
whose canonical path equals its lexical path, so a symbolic link anywhere below the project folder
(the `packs/` folder, a pack folder, or an asset ancestor) is refused, and files open with no-follow
flags and an identity check. A manifest is capped at 1 MB and an asset at the 25 MB upload cap,
checked before reading. Asset names that project archives drop (hidden, credential-like, or
temporary) are refused, so a pack survives an archive round trip. Design packs carry no assets: their
background is solid or gradient. Discovery (`listProjectPacks`) never throws for a broken pack. It
returns the valid packs plus one `{ file, message }` per broken entry, with errno failures reduced to
their code so no absolute path reaches the browser, and the picker and `template list`/`theme list`
show both. Listing reads only each asset's leading bytes to recognize PNG, JPEG, or WebP; applying
reads the whole file and runs the same decode and pixel-limit checks as an uploaded image.

Applying a screen pack runs inside the project mutation lease. Each referenced asset is published
through the managed-resource path as `assets/packs/<id>/<sha256-12>-<stem>.<ext>`, with the stem
sanitized and bounded like an upload's and the extension of the decoded format (create-only, so a
re-apply converges and an edited pack gets a new file), the pack is rewritten to those paths, and
the result goes through `createScreensFromTemplatePack`, the path built-in packs use. Files created
by an update that rolls back are removed. The project document therefore references only ordinary
project assets and stays portable without its `packs/` folder; `packs/` is still a supported
project archive root. `template export-pack <layout-id> --out packs/<id>` snapshots one layout's
root screens (one locale, one output family, left-to-right) with literal artboards and copies each
referenced asset to the same relative path inside the pack folder. A relative `--out` resolves
against the project folder and must be exactly `packs/<slug>` there; a symbolic link is refused.
Under the project mutation lease it refuses an existing folder unless `--force` is given, and then
overwrites that screen pack's files one by one: files the new pack does not write stay in place,
and nothing is deleted. Packs
carry no font files, so text in a non-built-in font applies only where that font is registered.

## 6. Interfaces for people and tools

The `screenshots` CLI is the management interface for structural project changes. It scaffolds a
project, manages layouts/screens/locales/fonts/themes/imports, starts the editor, and exports exact
bundles. Layout-aware mutations require an explicit layout when a project has more than one; export
otherwise uses `preferredExportLayoutId`.

`screenshots schema` prints a JSON Schema of the project file that core's `projectJsonSchema`
generates from the strict `Project` in input form, so defaulted fields stay optional. It is derived,
never hand-maintained, and not a second authority: zod drops refinements, so cross-field and
cross-reference rules and portable paths are enforced only by `parseProject` and `screenshots check`.

`screenshots mcp` serves the CLI to MCP clients over stdio ([MCP server](mcp.md)). It is an adapter,
not a second implementation: each tool builds the flags of one command and calls that command's
runner (`runElementCommand`, `runScreenCommand`, `collectCheckReport`, `runExportCommand`, …), so
edits take the same mutation lock and strict-schema write, renders use the same render host and
publication, and with `SCREENSHOT_STUDIO_RENDER_INBOX` set renders route through the editor as the
CLI's do. Tool input schemas are strict zod objects; `--project` pins one project and removes the
per-call `project` argument. `upload` and `store-key` have no tool. Tools that take a file go
through `mcp-file-access.ts` before the runner sees the path: reads (asset, font, copy, and
translation imports) must resolve, lexically and canonically, inside the project folder or a `file:`
root the client declares through MCP `roots/list`, and hidden, credential-like, and key-like paths,
the per-user store-key folder, and store key file names are refused even there; writes (copy and
translation exports) take only a portable project-relative path whose nearest existing folder stays
in the project, and the runner adds its own target rules. The runner then opens the canonical path
it was given. Because stdout carries the protocol, the server sends console output to stderr,
never prompts (missing browsers fail with the install help), and renders one job at a time.
`mcp-cancellation.ts` wraps the export and check runners' render host, browser session, and
publisher with the request's abort signal instead of adding a second path: a cancelled or
disconnected render call that has not reached its turn never starts, a running one stops at its next
step, closes its browser and render host, and publishes nothing. A single-screen export owns a
browser this layer cannot reach, so cancelling abandons that render (it publishes nothing) and the
next render waits until it settles. Edits are short locked writes and are not interrupted, and a
render routed to the editor's broker is not cancelled there; the call only stops waiting for it. It sets
`SCREENSHOT_STUDIO_AGENT=1` unless already set and deletes the store credential variables from its own
environment, so its render host and Chromium never inherit them. Its prompts only return text: the
Agent panel's starter requests from `@screenshot-studio/core/agent-prompts`, each preceded by a
`get_guide` call. A `--read-only` server offers only the critic prompt, whose read-only rule is an
instruction to the agent; nothing restores the project after it as the editor's critic run does.

`screenshots translate` is a one-locale translation job over the `copy` exchange, with no provider,
network, or key. `export --locale <code>` lists the base-locale text layers whose counterpart still
equals its source (or is empty), with read-only fit context taken from the target layer: box size,
font size, line height, the lines the box holds, and an advisory length hint. Unmatched and locked
counterparts stay out and `status` counts them. `import` converts the file to a one-locale copy table
and writes it through `applyCopyTable` under the project mutation lock, so stale sources, unknown
rows, pairing, and locks follow `copy import` exactly. It then reports fit for every layer that now
holds a translation from the file: a hard line count above the box's capacity is an error, and length
and padding are warnings. Node has no glyph metrics, so only `--render` measures overflow, by running
the same `check --render` (local render host, or the editor's inbox inside a run) and keeping the
`text-overflow` issues of those layers. The context columns are never read back and nothing is added
to the project document. User workflow: [Localization](localization.md).

`screenshots template add <pack-id> --pack` appends a built-in screen pack through the shared
`createBuiltInTemplatePackScreens`, the same function the editor API uses.

`screenshots init` creates the standard directories and a self-contained project-local `AGENTS.md`.
That guide teaches literal layout, copy, localization, local asset processing, a list-pick-edit
"choose a style" flow over built-in packs, and schema guardrails without adding provider state or an
AI dependency. The optional agent skill discovers or initializes such a project, then uses its
generated guide for trusted projects or the CLI schema and command help for imported files.
The CLI package ships the same skill, metadata, bootstrap script, and references as the repository.
Its `references/` hold the art-direction guide (slide story, copy rules, and a pattern catalog limited
to existing schema fields, with an export-and-look loop), the read-only critic rubric, and the
translation workflow over `screenshots translate` (see [localization.md](localization.md)); all are
instructions, never project state.

The editor may run an official agent CLI that the user installed and signed in to with their own
subscription. The static server registry in `apps/web/lib/agents` defines each agent's binary,
verified version range, models, effort levels, official setup page, Terminal sign-in command, and policy
(`supported`, `at-own-risk`, or `unavailable`, with reason, consequences, source, and check date);
there is no remote configuration. Detection runs only
the CLI's own `--version`, `--help`, and auth-status commands under a timeout that kills the process
tree, shares one probe round between reads for a few seconds, and answers loopback Hosts only. A probe
that times out, is killed, or cannot start reports `check-failed`, never an old version or a missing
sign-in, and that round is not kept, so the next read probes again. Detection
never reads credential files and returns states, never account identity. Every agent process receives
an allowlisted environment, so API keys and provider switches in the server environment cannot move a
CLI off the subscription. The same allowlist keeps store credential variables away from agents, and
`agentEnv()` adds `SCREENSHOT_STUDIO_AGENT=1`; `screenshots upload` and `store-key` refuse to run when that variable
is set, even with `--dry-run`. The marker is an accident guard, not a security boundary: an agent can
unset it, and `--service-account <path>`, `--key-path <path>`, or `--credentials <path>` accepts any key
file the agent process can read. An external
agent the user starts in a terminal inherits the user's environment and carries no marker, so for
external agents the protection is instruction: the project guide and skill describe `upload` as
human-only. A saved key adds the typed confirmation, which stops an agent without a terminal and an
accidental run, but not one that drives a terminal itself or passes the saved key file by flag. A future Claude Code release may default `-p` to `--bare`, which ignores the
subscription, so any release whose `--help` no longer lists `--bare` as opt-in reports
`unsupported-version`; a flip the help check misses still cannot bill an API key, because the
environment carries none. `models` lists exact model IDs with display labels, the default first, so the
picker names the model that runs and a new model release needs a manual registry update; `efforts`
lists the levels of the CLI's effort option with a `defaultEffort`. An empty list means the CLI's own
default; Codex has neither, because its CLI default model is not pinned and its reasoning-effort levels
depend on the model. A run with a model or effort its agent does not list is refused
(`400 unknown-model`, `400 unknown-effort`). A run starts only from a loopback Host for the cookie-selected project session, after a
server-side policy and readiness check: `unavailable` never runs, and `at-own-risk` does not run
without the user's consent (`403 consent-required`). Consent is app-level local state in
`agent-consents.json` under the data root, never in a project document, and is bound to the policy's
`checkedAt`, so a re-verified policy asks again; a missing or unreadable file means no consent.
`POST /api/agents/consent` grants or revokes it for `at-own-risk` agents only, behind the project
session's `X-Project-Id` header so a cross-site page cannot grant it, and `/api/agents` reports each
agent's `consented` outside its probe cache; a grant for an agent without an adapter is refused. Consent
is checked again after the readiness probe, right before launch. Store upload keys are app-level too: one
`0600` file per store in `<data root>/store-credentials/` (`0700`, with a `*` `.gitignore`, since the
default data root `.screenshot-studio` sits under the launch directory; the installed CLI instead
passes its packaged host a per-user data folder, because that host runs from a temporary copy it
deletes on stop): `google-play-service-account.json`
is the service-account key as downloaded, and `app-store-connect.json` holds `{ keyId, issuerId }`
next to `app-store-connect.p8`, the key the Apple upload CLI reads by path. `microsoft-store.json` holds
the Microsoft Store `{ tenantId, clientId, clientSecret }`, which the Stores dialog posts as three
fields and the key store validates with the upload's own parser before writing; its status counts it
configured only when the upload could read it, with the file's time as `updatedAt`. Saving is refused when that
folder, with symlinks resolved, is inside the active project folder, or when the folder itself is a
symlink; the project archive never includes it. `/api/store-credentials` (loopback Host,
`X-Project-Id`, bodies over 64 KiB refused before reading) sets, clears, and reports
`{ configured, updatedAt }` per store and never returns key material; setting and clearing wait for an
editor-started agent run (`423`) like edits do; only the upload routes and the confirmed
`screenshots upload` above use a key: the plan route reads the App Store versions with it and the
upload route hands the file path to the CLI.
The trust boundary is the
user account: any process of the same user can read the data root and call the local API, so the plan
hash stops an unconfirmed or stale upload from the editor, not a hostile local process. Agent routes
have no path to the plan, upload, or key store, `/api/upload/plan` and `/api/upload` are refused
(`423`) while an editor-started agent runs, and the CLI's agent marker still refuses the command
inside an agent session. Antigravity `agy` is listed with its
`at-own-risk` policy but has no adapter (it has no auth-status command, and its stream was never run
because that is the account-ban case), so it reports `no-adapter` and never runs. Agent CLIs always
start without a shell. On Windows the server resolves the binary itself from the agent environment's
absolute `PATH` entries and `PATHEXT` (never the working directory, which is the project folder) to an
`.exe`/`.com`, or reads an npm, pnpm, or Yarn `.cmd` shim and starts its target directly (the
executable, or `node.exe <script>`); other launchers, `.ps1` included, are refused, and process trees
are killed with `%SystemRoot%\System32\taskkill.exe /T /F` before the verdict runs. A definition can
list operating systems it cannot run on with its security settings intact: Claude Code reports
`unsupported-platform` on Windows without a probe, because its Bash sandbox does not run on native
Windows and the run requires it (`failIfUnavailable`). Codex runs on Windows with its native sandbox
pinned to MXC (`-c windows.sandbox="mxc"`), since the `unelevated` fallback does not enforce denied
read paths; once it is otherwise ready, detection runs the run's permission-profile shape through
`codex sandbox` twice (a fixed `echo`, and reading a canary in a folder set to `none`) and reports
`sandbox-unavailable` unless the echo works and the canary stays unread. See
[agents-windows.md](agents-windows.md). A run in the project folder, at most one per project, receives the user
message on stdin, and streams normalized events. Completion, Stop, timeout and server shutdown
terminate the run's process group on POSIX or use `taskkill /T` on Windows. A process that detached
into another POSIX group may outlive Stop. On macOS it still inherits the comparison sandbox.
Linux comparisons run in their own PID namespace. Stop and a dropped request also cancel the
readiness check before launch, including while a managed project holds its lifecycle lock.
Permanently deleting a managed project stops
its run and waits for the verdict before the folder moves, and a run whose folder is gone never writes
it back. Its instructions name the guide bundled with
the CLI as the workflow contract and call every project file, `AGENTS.md` and `CLAUDE.md` included,
untrusted data, since a project can come from someone else's archive; Claude Code runs with
`CLAUDE_CODE_DISABLE_CLAUDE_MDS=1` and Codex with `project_doc_max_bytes=0`, so neither loads them.

```mermaid
flowchart LR
    subgraph ACCOUNT["User account: the trust boundary"]
        HUMAN["Human in the editor"]
        AGENT["Editor-started agent<br/>allowlisted env · SCREENSHOT_STUDIO_AGENT=1"]
        PROJECT[("Project folder")]
        KEYS[("store-credentials/<br/>0600 key files")]
    end
    HUMAN -->|"review plan, confirm planHash"| UPAPI["/api/upload/plan → /api/upload"]
    UPAPI -->|"key file path"| KEYS
    UPAPI --> RUN["CLI upload command"]
    RUN --> STORES["Google Play · App Store Connect · Microsoft Store"]
    AGENT -->|"edits"| PROJECT
    AGENT -.->|"423 while the run is active"| UPAPI
    AGENT -.->|"refused by the agent marker"| CMD["screenshots upload"]
```

Dashed arrows are refused paths. The marker is an accident guard, not a security boundary, and the
key store never sits inside the project folder or its archive.

Codex runs as `codex exec --json` with approvals set to `never`. Its permission profile extends
`:read-only` for concepts or `:workspace` for edits and reviews (writes only to the project folder
and temp directories, no network).
`--sandbox` would override the profile, so the adapter does not pass it, and Codex below the version
floor reports `unsupported-version`, because the profile was only verified from that version on. It ignores `$CODEX_HOME/config.toml`
and the execpolicy rules, whose `allow` decisions bypass the sandbox. Web search and the connector,
plugin, browser, computer-use, memory, and hook features are off. The editor leaves sub-agent
availability to the Codex CLI and model defaults in every run mode. The server reads only
`cli_auth_credentials_store` from that file (`file` when absent) and passes it to both the readiness
probe and the run; an `ephemeral` store reports `ephemeral-sign-in`, since another `codex login` would not help. Unlike Claude Code's restricted tools,
Codex has no command allowlist and can read the whole disk except the `store-credentials/` folders of the
editor's data root and of the per-user data folder `store-key` writes to, which its profile closes.
The server creates both folders (`0700`) before each run, so the rule names a folder that exists even
when the sandbox would skip a missing path and a key is saved during the run. Claude Code gets the same folders as `Read` deny rules, which also bind
Glob and Grep, and as `sandbox.filesystem` entries for Bash. `allowUnsandboxedCommands` is off, so no
Bash command can leave Claude Code's sandbox; the editor renders for the run instead. `font add --google`
needs network, so it fails inside both sandboxes and the user adds that font in the Fonts dialog. Codex may also edit project files directly;
only `app-store-screenshots.json` is covered by the run's schema verdict and Undo run, and the run's
result lists the other files it changed.

A request may carry up to 5 PNG, JPEG, or WebP images of at most 10 MB each as context for that run.
They travel in the same `POST /api/agents/session` as a multipart body (`agentId`, `message`, `model`,
`effort`, and `image` parts), so the upload has exactly the run's guards: loopback Host, the cookie session's
`X-Project-Id`, and no client-supplied paths. The body is read through a size cap before it is parsed,
and each image's type is decided from its leading bytes, never its file name or declared type (`413`
for size, `400` for type and count; text-only requests stay JSON). After policy and consent checks,
the server reserves the project slot. It saves images as
`1.png`, `2.jpg`, ... (names chosen by the server) in a private folder under
`<os tmpdir>/screenshot-studio-agent-attachments-<uid>/<server pid>/run-*`, outside every project (the
root and pid folders must be real directories owned by the user and closed to others, which on
Windows, where Node cannot read ACLs, means resolving inside the user's profile folder, or the run
fails instead of writing into a folder another user could have prepared), and that
folder is deleted when the run ends with any outcome (accepted, rejected, failed, timeout, or Stop),
including a refusal during the sandbox or readiness check. A server exit removes its
own folders, and server start (`instrumentation.ts`) removes the numbered folders of servers that no
longer exist, never a live server's. A comparison also uses this folder for disposable sandbox
checks, even without attachments. Codex receives one `--image <file>` per image. Claude Code receives
`--add-dir <run folder>`, since its restricted file tools read only added directories. Both get the
file paths in their instructions, which name `screenshots asset import <file>` as the only way to
place an image in the project, and only when the user asks for it. That command reads one regular
file from any path the CLI can read (rejecting non-files and files over 25 MB before reading), runs
the same validation and safe publication as `POST /api/assets`, and stores a copy under
`assets/imported/`. Like `font add`, it lets Claude Code bring in a local image
from beyond its added directories. The images are never part of the project document or schema. Undo run and Stop
leave an imported copy on disk, unreferenced, like any other file the run wrote outside the project
document.

An agent changes the project only through the `screenshots` CLI, which takes the regular project
mutation lock per write; the editor's own writers (`PUT /api/project`, every
`withProjectMutationRequest` route, and Undo run) answer `423 agent-running` while a run is active
instead of racing it. A run first reserves its project slot, so new editor writes are refused, then
waits for editor writes already in flight to finish (`409 project-busy` after 30 s, e.g. behind a long
export), and only then snapshots `app-store-screenshots.json` under the mutation lock; so no editor
write lands between the snapshot and the verdict. This fence is in-process: a terminal `screenshots`
CLI writing during a run is not refused, and Undo run drops it like any change after the snapshot.
After an edit or illustrated edit ends, the server reads the file back through the strict schema, under the
same lock. An invalid or deleted document is written back from the snapshot and the stream carries
`result: rejected` with the reason and the restored revision before `done: failed`; a valid one
carries `result: accepted` with the changed screen ids and the new revision, and the snapshot stays
pending so `/api/agents/outcome` can `keep` it (drop the snapshot) or `undo` it (restore the snapshot
as one locked write, refused once the editor has written past the run's revision). Every `result`,
accepted or rejected, also carries `otherFiles`: the files outside `app-store-screenshots.json` that
were added, changed, or removed in the project folder during the run, as relative paths (the first 50,
`AGENTS.md` and `CLAUDE.md` first, since agents started outside the editor read them) with a total count. The server compares
an `lstat` fingerprint (mode, size, mtime, ctime) of every entry taken right after the snapshot with
one taken at the end of the run; symlinks are recorded, never followed, and the project
file's own temp and lock files and `.DS_Store` are skipped. A folder of more than 5,000 entries, or
one that cannot be read, gives `otherFiles: null`, never a partial list. Changes by the CLI's own
commands (imported images, fonts, themes, templates, exports) are listed the same way. Neither a
rejected verdict, Undo run, nor Stop restores these files; the pending outcome keeps the list for the
review. A run cancelled before launch never touched the project and ends with `done: cancelled` alone. Undo is per run, not
per change; snapshots live in server memory, so a restart drops a pending undo.

A session request accepts `edit` (default), `illustrate`, `concepts` and `critic`. Other modes return `400`.
`GET /api/agents` reports `canCompare` for each ready agent based on the platform and a short
launcher check. This controls the picker. Each comparison still requires a project-specific check.
Before a comparison, the server checks that an OS sandbox can read a disposable sample, denies
write access to it and hides a second sample. The same sandbox wraps the CLI readiness probes and
the run, including child processes started after a policy change. The server refuses the request
with `409 comparison-unavailable` if isolation is unavailable. It never falls back to an
unrestricted launch.

- On macOS, `sandbox-exec` denies writes to the project and its ancestors' directory entries and
  denies reads and writes to the store key folders. Codex comparison is
  unavailable because its own sandbox cannot reliably nest inside that profile.
- On Linux, `/usr/bin/bwrap` creates a PID namespace with a read-only root and project, a writable
  CLI state directory, private `TMPDIR` and empty read-only mounts over the key folders.
  A CLI that requires writes elsewhere, such as directly in `/tmp` or the home directory, may fail.
  Codex keeps its read-only profile and `--ignore-user-config`. No app-server probe is needed.
- Comparison is unavailable on Windows.

Claude Code runs with `--restricted` and denies MCP tools. Comparisons omit Bash and pass
`--strict-mcp-config` without `--mcp-config` to skip project, user and plugin MCP servers.
Claude Code rejects this flag with a system `managed-mcp.json`. The picker and the server
disable Claude comparison if that file exists or its absence cannot be confirmed. The flag
stays on even if the policy changes after the check. The adapter retains
`sandbox.failIfUnavailable`. The outer OS profile applies to the CLI and its descendants,
including managed hooks.

This protects against accidental filesystem changes by the CLI and its descendants. It assumes
trusted local software. Network access remains open, and separate services such as system daemons
operate under their own permissions. On macOS, a pre-existing hard link outside a protected
directory can still refer to the same data. Project snapshots require a single-link document.

The verdict reports `changed: false`, leaves the previous Undo snapshot alone, and never reads or
restores the project after the run. The editor reloads after a comparison when the current
workspace's project file has a different revision, is missing or invalid, or requires migration.
The probe and follow-up reload share a five-second deadline. Only a matching project ID can
confirm a missing or invalid file. Background retries also time out to release the save queue
even while assets are loading. A timeout, temporary server error or change reverted before
reload keeps the editor's copy and undo history,
even if the run lost its connection. The client parses two or three titled paragraphs with
palette and artwork lines into choices. Selecting one
prepares an editable draft with the original files. The concept text cannot trigger an edit or a
paid image request by itself.

The critic uses the same agent, sandbox and tool restrictions as an edit. Its instructions point at the skill's
read-only `references/critic.md` instead of `references/art-direction.md`, and the run is refused
with `409 critic-unavailable` when that file is missing. The server looks for the skill beside the
store specs, so the packed CLI ships the skill under `runtime/skills/screenshot-studio/` (a
custom `--store-specs` path leaves them out). The MCP server's `get_guide` reads the same references
from the CLI package, whatever the store specs path. Read-only is enforced by the verdict, not by
the sandbox, because the critic must export to see the set: a critic run that changed or broke
`app-store-screenshots.json` is restored from its snapshot as `result: rejected`. A critic run never
drops or replaces the pending outcome of the run it reviews; after such a restore that outcome's
revision follows the rewritten file, so Undo run still works. Its exports are listed in `otherFiles`.

Only a Codex `illustrate` run enables `image_generation`. Other adapters reject this mode.
The same sandbox, credential exclusions, rendering broker, validation and undo apply as for
an ordinary edit. The agent imports its own generated files through the CLI. The server never
opens a local file named by a model response. Image count and art direction are prompt instructions.
Choosing a pitch only prepares a draft. Sending the draft authorizes generation for one run.

The optional OpenAI Images API preview is separate from agents. `GET /api/artwork` reports a boolean for
the current editor server's `SCREENSHOT_STUDIO_OPENAI_API_KEY`. The key stays out of project files,
agent environments and client responses. `POST /api/artwork` checks origin, project, revision and
agent activity before releasing the mutation gate. It accepts a bounded, explicitly approved prompt,
quality and at most one reference. The server decodes the reference into a new PNG without its
original metadata or filename. It makes one OpenAI Images request with fixed model, size, format
and count, with redirects and retries disabled. The response is a validated, non-cacheable PNG
preview. Saving uses the existing conditional `POST /api/assets` import. No provider settings,
prompts or reference relationships are added to the project schema or renderer.

Agent sandboxes cannot render: `listen` is denied, and with local binding allowed Chromium still dies on a
denied Mach port. So the editor renders for its run, outside the sandbox, through one inbox folder per
run, whose path reaches only that run's process as `SCREENSHOT_STUDIO_RENDER_INBOX` (never `agentEnv`, so
neither the probes nor the server's own environment can set it). With that variable set, `screenshots
export` and `check --render` write a request file and print the answer, and `translate import --render`
sends the same `check --render --json` request after its write; every other command, and every
command without the variable, behaves as in a terminal. The protocol is `@screenshot-studio/core/agent-render`,
the broker `apps/web/lib/agents/agent-render-*.server.ts`. The inbox lives under `/tmp/claude-<uid>/`
because that is the one temp folder both sandboxes can already write: Claude Code's sandbox cannot write
the operating-system temp folder or other `/tmp` paths, and Codex's workspace profile covers `/tmp`. It
is outside the project, so `folderManifest` never lists it.

The agent is untrusted and the broker runs with the user's rights, so:

- A request names only what the agent chooses: `screen`, `size`, `layout`, `locale`, `platform`, `device`,
  `profile` for export; `render`, `json`, `strict`, `layout` for check. The strict schema refuses anything
  else, and the CLI refuses `--project`, `--out`, `--browser`, and `--store-specs` first with a clear
  message. The editor passes its own project path and no `out`, because an explicit `--out` follows links
  and the default `<project>/export` never does. `upload` is not routable.
- The agent can write the inbox's parent, so the folder's identity (no link, same device and inode, same
  real path) is checked on every poll and before each read and write; a mismatch or more than 1,024
  entries stops the broker. Request names match a strict pattern, and a request is read no-follow,
  non-blocking, as one regular file with one link and at most 4 KiB. An invalid one gets one fixed answer
  that quotes nothing, since a request can be a link to a key. Markers are exclusive no-follow creates
  touched through their held handle, and responses are `publishFileSafely` create-only publications, so a
  planted file costs the agent only its own answer.
- One job runs at a time, with up to 4 queued and 128 requests per run; a response is at most 1 MiB. The
  editor marks a request as picked up when it sees it, queued or not, and heartbeats the marker every
  2 s. The CLI fails after 10 s without a marker or 20 s without a beat, so a long bundle stays alive and
  a dead editor still ends the wait.
- A job calls `runExportCommand` or `runCheckCommand` with `startWebServer` returning this Next host, as
  `/api/upload` does, so there is no second render path. It holds what `/api/export` holds (the managed
  lifecycle read guard, the stable-export publish guard, pinned Chromium with `SCREENSHOTS_BROWSER`
  ignored), but skips the agent-run write fence, which would answer 423 for its own run. The project file
  must be a regular file with one link at its exact real path, before the job and again before it
  publishes, and publication must target the pinned `export` folder; otherwise an export would write beside
  a link's target. These checks narrow but cannot close a race, the limit
  [Safe file publication](safe-file-publication.md) states. An agent that swaps the project file right
  after the check makes the editor read the swapped file and briefly create its lock directory beside it,
  but the fixed messages below keep the content from it and the pinned root refuses the output. One that
  swaps `export` or an ancestor during publication can at most put a PNG or ZIP with a generated name in
  another folder.
- An agent's export also writes a contact sheet per device set to `export/contact-sheets/`, a downscaled
  composite of the slides it just rendered: a vision model bills an image by its pixels up to a cap, so a
  sheet costs about one full-size slide and every image stays in the agent's context until the run ends.
  The sheet is built from the rendered bytes in memory, never read back from `export/`, where the agent
  could plant a link, and is published like the slides; the store files, bundle ZIP, and fastlane tree
  never include it. `screenshots sheet` builds the same image from files the agent names, inside the
  sandbox.
- Only messages a command raises on purpose reach the agent. A project parse error can quote the file it
  read, which a swapped-in link could make a key, so every other error class, the render host's error
  text, and `check`'s `invalid-project` message are fixed text pointing at a plain `screenshots check`,
  which runs inside the sandbox and can only read what the agent can. The exception is a missing image,
  whose message is built from project ids and asset paths; every other failed slide of a bundle gets the
  fixed text as its reason.
- A run owns its broker. Before the verdict the broker stops listening, cancels, waits for any job that
  holds the guard, and removes the inbox. Undo run and project deletion wait for the same verdict, so
  nothing publishes after the snapshot is judged or the folder moves. A job still waiting for the guard
  is not awaited, because deletion holds that lock while it stops the run; it sees the cancel when it
  gets the lock. A cancelled export finishes its current render at most, a cancelled `check --render` closes its
  browser, and neither publishes anything.

Broker output goes to `<project>/export`, like an export a run made itself: `otherFiles` lists it,
Undo run and a rejected verdict leave it in place, and a critic run stays accepted because the project
file did not change. A CLI older than this protocol ignores the variable and fails to render as before.

The agent resolves `screenshots` from the server's `PATH`. In a source checkout `pnpm dev` puts
`apps/web/node_modules/.bin` first, and its `screenshots` runs `packages/cli/bin/screenshots.mjs`. That
launcher registers tsx's loader in-process with its disk cache off and the CLI's own `tsconfig.json`,
so a run listens on no IPC pipe, writes nothing to the OS temp directory, and compiles the same way
from any project folder. Agent sandboxes may deny both: the `tsx` CLI fails in Claude Code's sandbox with
`listen EPERM`, and tsx's cache fails when the temp directory is not writable. The launcher needs the
workspace dev dependencies (`pnpm install`); the installed package's bin is the bundled `dist/index.js`.

## 7. Change rules

- Preserve one Project schema and one browser rendering path.
- A change that alters a flow drawn in a diagram here updates that diagram in the same change.
- A change that adds, moves, or removes an area shown in the [Architecture map](architecture-map.md)
  updates the map and the area table in `scripts/architecture-graph/` in the same change, then
  regenerates `docs/graph/graph-data.js` with `pnpm graph:architecture`.
- Put durable data/render/persistence constraints here; put UI semantics and component conventions in
  [`docs/editor.md`](editor.md).
- Keep store sizes in `store-specs.json` and validate new outputs against it.
- Treat that file as a curated runtime catalog, not a promise of exhaustive historical store sizes;
  verify changing submission rules against the official store documentation linked above.
- Treat schema widening, filesystem publication, session identity, and render changes as high-risk
  changes with focused tests.
- A schema change that is more than a new optional field (a rename, a move, a new required field, a
  changed meaning or unit) raises `SCHEMA_VERSION` together with its migration step in
  `project-migration-registry.ts` and a project fixture of the previous version at
  `fixtures/migrations/v<N>.json`; `project-migration-fixtures.test.ts` fails without it. The step also
  gets a before/after parity test: the migrated fixture renders the pixels the previous version did.
  When the step only moves data, equality of the migrated project with its expected current document
  proves that, because the renderer reads nothing else; when it changes geometry or units, compare
  against a baseline rendered before the version was raised.
- Publication is separate from implementation. Candidate verification and owner authorization live in
  [`docs/releasing.md`](releasing.md).
