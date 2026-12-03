# Screenshot Studio

A code-first, open-source editor for creating App Store, Google Play, and Microsoft Store marketing
screenshots visually, from the CLI, or together with an AI coding agent.

Screenshot Studio keeps an entire campaign in one git-trackable JSON document. The visual editor and
CLI use the same browser renderer, so the preview you approve is the image you export at the exact
store size.

The application is local-first, works without an AI provider, and supports reproducible campaigns
across platforms, layouts, exact-size variants, locales, and RTL languages.

## Why Screenshot Studio

Store screenshots are rarely a one-image task. A complete campaign must stay visually consistent
across device sizes, platforms, locales, RTL languages, product revisions, and repeated exports.
Traditional design files are convenient to edit but difficult to automate and review in Git.
Code-only generators are reproducible but inconvenient for visual iteration.

Screenshot Studio combines both workflows:

- a responsive multi-artboard visual editor;
- one strict, portable, version-controlled project document;
- a CLI for repeatable editing, import, and export;
- exact store-size outputs produced by the same renderer as the editor preview;
- project-local instructions that let an AI agent work against explicit schema and workflow rules;
- no required cloud service, model, API key, or provider-specific project state.

## Current capabilities

- **One strict project document.** A complete strict schema v1 JSON file owns shared metadata and
  fonts plus ordered independent design layouts, locales, screens, backgrounds, elements, groups,
  crop/style literals, output-family policies, and store target variants.
- **One UI/CLI renderer.** Editor previews, exact exports, bundles, Web Share, and the packaged CLI
  use the same Konva stage through the Chromium render host. Store PNGs are exact-size and opaque.
- **Visual authoring.** Focus and Overview modes, isolated and connected canvases, multi-selection,
  one-level groups, snapping, guides, zoom, inline text editing, history, and schema-bounded
  inspectors work across layouts and locales. **Apply to** picks which exact-size screens an edit
  writes to, and **Issues** lists pre-export problems with Go to and Fix.
- **Complete creative surface.** Text, shapes, screenshots, decorative images, trusted vector icons,
  device frames, editable badge groups, solid/gradient/project-image backgrounds, media crop,
  shadows, gradients, and strokes share render/export parity.
- **Store and locale workflows.** Apple, Android, Windows, and responsive Web output families,
  explicit exact-size variants, synchronized or independent screen slots, complete locale sets, and
  baked RTL geometry use the same project model. Export bundles only the checked sizes and locales
  and previews their file paths.
- **Reusable local resources.** Built-in starters, Design Packs, and screen packs work alongside
  project-local fonts, themes, templates, assets, auto-crop, and flat-background removal.
- **CLI and agent workflows.** The `screenshots` CLI manages layouts, screens, imports, fonts,
  themes, locales, local assets, and exports. Generated project-local guidance and the optional
  [agent skill](skills/screenshot-studio/SKILL.md) operate on the same strict JSON and CLI contract.
- **Safe project lifecycle.** Local projects can be edited in place; browser imports create validated
  managed copies. Project archives, rendered exports, Close, Remove from recents, and permanent
  deletion remain separate, explicit operations.

## Example project

The screenshots below use the bundled [`connected-launch`](examples/README.md) example: one
connected campaign across App Store iPhone, Google Play phone, and Web desktop, with exact-size
output variants and element-level visual controls.

Start with a guided project or import an existing Folder, project ZIP, or complete JSON document.

![Screenshot Studio project launcher](docs/images/readme/project-launcher.png)

Return to recent projects without moving or rewriting their source files.

![Screenshot Studio recent projects](docs/images/readme/recent-projects.png)

Use Overview to edit a connected campaign across destinations, screens, and store sizes, then export
the same composition through the shared renderer.

![Screenshot Studio connected multi-artboard editor](docs/images/readme/editor-overview.png)

<details>
<summary><strong>See element, screen, and export controls</strong></summary>

Select a device frame to adjust its transform, screenshot content, and frame preset.

![Screenshot Studio device frame inspector](docs/images/readme/device-frame-inspector.png)

Add exact store sizes from the sizes bar, then select a screen to manage its synchronized structure
and background.

![Screenshot Studio screen and output variants](docs/images/readme/screen-variants.png)

Export the checked destinations, sizes, and locales as one store bundle, with a preview of its paths.

<img src="docs/images/readme/export-dialog.png" alt="Screenshot Studio export dialog" width="560">

</details>

## Quick start

Requirements: Node.js 22.13+.

```bash
npm install --global @screenshot-studio/cli @screenshot-studio/editor
screenshots setup
ss-studio
```

The editor is its own package, `@screenshot-studio/editor`, kept at the CLI's version. A machine that
only exports or checks projects (CI, an agent) can install `@screenshot-studio/cli` alone: every
command renders without the editor, and only `screenshots` or `ss-studio` without a command and
`screenshots dev` print the command that installs it.

On macOS with Homebrew, which installs Node.js 24 for the CLI, replace the first line with:

```bash
brew install vitaliideveloper/tap/screenshot-studio
```

`screenshots setup` downloads the Chromium headless shell that exact exports use (about 300 MB, once). To
skip the download, export with a Chrome or Edge you already have: the first interactive
`screenshots export` offers that choice, and `--browser chrome` or `--browser msedge` selects it
directly. The download stays the default because only it makes exports reproducible
([details](#installed-cli)).
`ss-studio` opens the project library at `http://localhost:4747`: choose **New project** and a
built-in starter, or use **Import** to create a managed copy of an existing Folder, project ZIP, or
complete `app-store-screenshots.json` project. `ss-studio .` opens the project in the current
folder, or offers to create one. [Installed CLI](#installed-cli) covers the flags, updates, and
where data is kept.

To try it without a global install, run the same commands through `npx`:

```bash
npx -p @screenshot-studio/cli -p @screenshot-studio/editor screenshots
```

That starts the editor; `npx @screenshot-studio/cli export --browser chrome` exports the project
in the current folder with an installed Chrome instead of the download, without fetching the editor,
and `npx @screenshot-studio/cli setup` downloads the pinned Chromium. Commands below that start with
`screenshots` work the same way with `npx @screenshot-studio/cli` in their place.

### From source

To work on Screenshot Studio itself, you need Node.js 22.13+ and pnpm 12.10.1, the version pinned in
`package.json`. Install pnpm once with `npm install -g pnpm@12.10.1`; an existing Corepack setup
also works.

```bash
git clone https://github.com/VitaliiDeveloper/Screenshot-Studio.git && cd Screenshot-Studio
./run.sh
```

`./run.sh` is the only command you need. It installs or refreshes the pinned dependencies and the
Playwright Chromium builds used for export when they are missing or outdated (a quick no-op
otherwise), then starts Screenshot Studio.

| Task | Command |
|---|---|
| Start | `./run.sh` |
| Update | `git pull && ./run.sh` |
| Prepare without starting | `./install.sh` |
| Recover from a stale build cache | `./clean.sh && ./run.sh` |

None of these scripts removes projects or exports.

Open [http://localhost:3000](http://localhost:3000), then choose **New project** and a built-in
starter, or use **Import** to create a managed copy of an existing Folder, project ZIP, or complete
`app-store-screenshots.json` project.

To open the bundled sample directly in place:

```bash
PROJECT_PATH="$PWD/fixtures/sample/app-store-screenshots.json" pnpm dev
```

The sample appears in **Recent projects** and opens directly in Workspace. Editor saves update the
fixture in place, so copy it to a separate directory before experimenting with changes you do not
want to keep.

Exact PNG export uses the Chromium builds that `./run.sh` installs. From the CLI:

```bash
pnpm screenshots export --project "$PWD/fixtures/sample/app-store-screenshots.json"
```

## How it works

```mermaid
flowchart LR
    P["app-store-screenshots.json"] <--> E["Visual editor"]
    P <--> C["CLI or AI agent"]
    E --> R["Shared browser renderer"]
    C --> R
    S["store-specs.json"] --> R
    R --> O["Exact store PNGs and bundles"]
```

`app-store-screenshots.json` is the single persisted project document. Store dimensions come from
[`store-specs.json`](store-specs.json). The visual editor and CLI both use the framework-agnostic
core and the same browser render stage; Web Share packages those rendered PNGs and never substitutes
another pixel path.

For contributors, [`docs/architecture-map.md`](docs/architecture-map.md) shows where each part of
the codebase lives, and [`docs/architecture.md`](docs/architecture.md) has diagrams of the package
structure, render/export parity, sessions and persistence, and trust boundaries.

[`docs/graph/index.html`](docs/graph/index.html) is an interactive graph of the same areas with the
imports and runtime links between them, generated from the code by `pnpm graph:architecture`. Open
it in a browser from a clone. The image below is a snapshot and may lag behind the code.

![Snapshot of the Screenshot Studio architecture graph](docs/images/readme/architecture-graph.png)

### Destinations, output families, sizes, and frames

These concepts are independent:

| Concept | Example | What it controls |
|---|---|---|
| Destination | App Store or Google Play | The publishing surface and its configured output families |
| Device family | iPhone or Android phone | A destination-scoped group of compatible export targets |
| Export size | 1206×2622 or 1080×1920 | The exact pixel dimensions of one rendered PNG |
| Visual frame preset | Modern Phone — Dark or Browser — Dark | Only the decorative device-frame element drawn inside an artboard |

Choosing a frame never changes a screen's destination, device family, or export size. Screenshot
Studio bundles brand-neutral vector frame styles rather than vendor product artwork; official Apple
device artwork is not bundled.

The sizes in [`store-specs.json`](store-specs.json) are a curated working set: accepted Apple sizes
and recommended presets within Google Play and Microsoft Store requirements. They are not a claim
that every historically accepted resolution is bundled. Store requirements change, so
`store-specs.json` remains the runtime authority for what this version exports, while the official
[App Store screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/),
[Google Play preview-asset requirements](https://support.google.com/googleplay/android-developer/answer/9866151?hl=en),
and [Microsoft Store screenshot guidance](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images)
remain the submission authority. Check the relevant store guidance before publishing.

Projects can be opened explicitly as local files or imported into app-managed storage. A browser
Folder, ZIP, or JSON selection is always treated as import input, validated, and copied before the
managed project becomes active. Detailed source, session, rendering, and persistence contracts are
in [`docs/architecture.md`](docs/architecture.md).

## CLI workflow

The monorepo CLI covers the common project lifecycle:

```bash
# Create a strict project with local agent guidance
pnpm screenshots init --dir ./my-app-screenshots

# Open its visual editor
pnpm screenshots dev --project ./my-app-screenshots/app-store-screenshots.json

# Print the project file's JSON Schema for editors and agents; it misses cross-field rules, so check stays authoritative
pnpm screenshots schema

# Check the preferred layout for Issues without exporting; exits 1 on any blocker
pnpm screenshots check --render --project ./my-app-screenshots/app-store-screenshots.json

# Export the preferred layout
pnpm screenshots export --project ./my-app-screenshots/app-store-screenshots.json

# Import organized PNG captures into a selected layout
pnpm screenshots import ./my-app-screenshots/screenshots \
  --layout "Feature campaign" \
  --project ./my-app-screenshots/app-store-screenshots.json

# After re-capturing, swap the new pixels into the screens that already use those captures
pnpm screenshots import ./my-app-screenshots/screenshots --refresh \
  --layout "Feature campaign" \
  --project ./my-app-screenshots/app-store-screenshots.json

# Add a starter screen, then change its copy, screenshot, and placement without editing JSON
pnpm screenshots template add iphone-starter --built-in --locale en --project ./my-app-screenshots/app-store-screenshots.json
pnpm screenshots element list --locale en --project ./my-app-screenshots/app-store-screenshots.json
pnpm screenshots element text <screen-id> <element-id> "Track every run" --project ./my-app-screenshots/app-store-screenshots.json
pnpm screenshots element media <screen-id> <element-id> assets/captures/01.png --project ./my-app-screenshots/app-store-screenshots.json
pnpm screenshots element set <screen-id> <element-id> --json '{"rotation":-6,"x":76,"y":524}' --project ./my-app-screenshots/app-store-screenshots.json

# Hand every headline to a translator as one flat file, then import the translated cells
pnpm screenshots copy export --locale de,ar --out ./copy.csv --project ./my-app-screenshots/app-store-screenshots.json
pnpm screenshots copy import ./copy.csv --project ./my-app-screenshots/app-store-screenshots.json
```

To get completion and inline errors while editing the JSON, save the schema to a file
(`pnpm screenshots schema > screenshots.schema.json`) and map it to `app-store-screenshots.json` in
your editor, for example with VS Code's `json.schemas` setting. Never add a `$schema` key to the
project document: the strict schema rejects it as an unknown key.

`copy export` writes one row per text layer of the base locale (the first locale in screen order):
`screen`, `element`, `source`, then one column per target locale. `--locale` takes a comma list
(`de,ar`); a repeated `--locale` keeps only the last value. `.csv` (written with a byte-order mark
for spreadsheets) or `.json` is picked by the file extension, a relative `--out` resolves against
the current directory, and an existing file is replaced only with `--force`. The file cannot be the
project document, its lock file, or anything under `assets/`.

`copy import` changes only text content, so geometry and RTL direction stay as they are. Every
non-empty cell overwrites the target text, so export only the locales being translated and do not
edit them in the editor meanwhile. Empty cells are left alone. A row whose `source` no longer
matches the project is skipped with a warning (`--force` writes it anyway), locked layers and
layers in locked groups are skipped, and an unknown row key aborts without writing anything. Target
cells are matched by name and position, never guessed: a locale is skipped when its screens were
reordered, renamed, added or removed, or when its layer structure differs. Both commands accept
`--layout` and `--json`.

Layout-aware mutations require `--layout <id-or-full-name>` when a project has multiple layouts.
`dev`, `screen`, `check`, and `export` accept `--store-specs <path>` for an explicit store specification.
Bundle export writes locale roots at their device lead target and all explicit persisted variants at
their own targets. A single-screen export resolves explicit `--size`, then its persisted `storeTargetId`,
then its device lead target. A default or `web-share` bundle writes every slide that renders, lists each
one that failed with its reason, and then exits 1; a missing image counts as a failure. A fastlane export
is all-or-nothing. An unfiltered default bundle deletes nothing and warns about generated PNGs it did not
write. `export --profile fastlane` writes the bundle in the folder layout
`fastlane deliver` and `supply` upload from, then removes generated images in that tree that the
export no longer produces; a filtered export (`--platform`, `--device`, `--locale`) removes nothing,
and a PNG it did not generate stays with a warning. `upload --store google` replaces the Google Play
screenshots directly from a service-account key named by `GOOGLE_PLAY_SERVICE_ACCOUNT_PATH`, and
`upload --store apple` replaces the App Store Connect screenshot sets of the app's editable version
from an API key named by `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`, and
`APP_STORE_CONNECT_KEY_PATH`; both are human-only commands, and
[Upload to a store](#upload-to-a-store) shows both ways to run them. `screen rm <id> --cascade` explicitly removes a primary screen together with
paired variants, and `screen fill-sizes <id>` fills its blank exact sizes from the primary screen.
`screen add-size`, `screen rm-size`, and `screen sync-sizes` manage the exact sizes of a platform,
device, and locale family.
After a device lead change, `screen migrate-lead --platform
<platform> --device <device> --from <previous-size>` moves primary screens onto the current lead and
keeps each original as a `<previous-size>` variant.

`check` reports the editor's Issues plus export preflight (unregistered or missing fonts, unknown
sizes, artboards that cannot scale) for the layout `export` would ship, or `--layout`. Without
`--render` it needs no browser and skips text overflow; `--render` measures text in the export's
render host. It exits 1 on any blocker, and `--strict` also fails on warnings, so CI can gate on it;
it exits 2 when the check itself cannot run. `--json` prints a stable report for scripts and agents.

The full command and export reference lives in
[`packages/cli/README.md`](packages/cli/README.md).

### Upload to a store

Upload from a terminal or from the editor; both run the same upload. Both replace the current
screenshots of every slot they touch, and an App Store Connect upload is not atomic: a failure can
leave a set half filled until you upload again.

#### From a terminal

No editor is needed. Set the app id once, look at the plan, then upload:

```bash
screenshots publishing set --apple-app-id 1234567890 --project ./my-app-screenshots
screenshots upload --store apple --project ./my-app-screenshots --dry-run
screenshots upload --store apple --project ./my-app-screenshots \
  --key-id KEY_ID --issuer-id ISSUER_ID --key-path ./AuthKey.p8
```

The dry run is offline and needs no key. For Google Play use `--google-package`, `--store google`, and
`--service-account <path>`. In CI, set the environment variables above instead of the flags. Keep the
key file outside the project, and do not export the variables in a shell profile: agents started from
that shell would inherit them.

To stop passing the key, save it once in the per-user data folder:

```bash
screenshots store-key save --store apple --key-id KEY_ID --issuer-id ISSUER_ID --key-path ./AuthKey.p8
screenshots upload --store apple --project ./my-app-screenshots
```

With a saved key, also one saved in the installed editor's **Stores**, `upload` renders, shows the plan,
and uploads only after you type `yes`. Without an interactive terminal it refuses the saved key.
`screenshots store-key remove --store apple` deletes it. See the
[CLI reference](packages/cli/README.md#saved-store-keys).

#### From the editor

The editor saves the store key for later uploads, its own and the command's.

1. Open the project: `ss-studio ./my-app-screenshots`.
2. Open **Stores** in the tool rail. Set the Google Play package name and choose the service-account
   `.json` key, or set the Apple ID and the App Store Connect key id, issuer id, and `.p8` key.
3. Export the store bundle, then choose **Upload to store** in the export dialog.
4. Review what will be uploaded and replaced per language and image slot or display type, and confirm.

Nothing changes in the store until you confirm, and a project edited after the review must be reviewed
again. For App Store Connect the review also shows the editable version of each platform and asks you
to pick one where there are several.

The key is saved in the editor's data folder (`<data root>/store-credentials/`, mode `0600`), never in
the project, and the dialog only shows whether a key is configured. The installed editor uses the
per-user data folder. An editor run from a repository checkout keeps its data under the folder it
starts in; if that is your project folder, set `SCREENSHOT_STUDIO_DATA_ROOT` to a folder outside it,
because the editor refuses to save keys inside the project. Agents started from the editor cannot
upload.

## In CI

The repository root is a composite GitHub Action. It runs `screenshots check --render`, so a pull
request fails with the readable issue list in the job log, and only when the check passes runs
`screenshots export` and uploads the export folder as a workflow artifact. Copy
[`examples/ci/screenshot-studio.yml`](examples/ci/screenshot-studio.yml):

```yaml
jobs:
  screenshots:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: VitaliiDeveloper/Screenshot-Studio@<commit-sha>
        with:
          project: screenshots/app-store-screenshots.json
```

Inputs: `project` (the JSON file or its folder), `layout` (default: the layout `export` ships),
`profile` (`default` or `fastlane`), `fail-on-warning` (`check --strict`), `out` (default
`screenshots-export`) and `artifact-name` (default `screenshots-<job id>`; artifact names must be
unique in a run, so a matrix or a job that runs the action twice sets one per entry). Outputs:
`out`, `check-log` and `cache-hit`.

The action installs `@screenshot-studio/cli` from npm at the version in `packages/cli/package.json`
at the ref you pin, so a commit between releases runs the last release's CLI, not that commit's
source, and a commit whose version is not on npm yet fails at the install step. A fork's CLI changes
do not reach the action until they are published.

The action lives at the root rather than in `action/` so the short `owner/repo@ref` form works. It
supports Linux runners only. The Playwright
Chromium is cached under a key that includes the Playwright version the CLI depends on; the
download happens only on a cache miss. On every run the action installs Playwright's system
packages and fonts, as this repository's E2E job does. While it installs them, it moves apt sources
from `packages.microsoft.com` aside and puts them back afterwards. The action sets up Node 22, which
stays active for the job's later steps; the CLI goes into a private temporary folder, not your
project.

## Use an agent in the editor

The **Agent** item in the editor's tool rail (⌘J) and the **Start with agent** starting point in New
project run an official agent CLI that you installed and signed in to with your own subscription.
On Windows the editor cannot start agents yet and the Agent panel says so; use
[your own agent](#work-with-your-own-agent) with the CLI instead.

<img src="docs/images/readme/agent-new-project.png" alt="Screenshot Studio New project dialog with the Start with agent starting point" width="640">

Describe the app, attach app screenshots or a logo, and pick the agent, model, and effort. The agent
creates the first screens on a blank project. Attached images are sent to the agent's provider with
your request.

![Screenshot Studio Agent panel after a run](docs/images/readme/agent-panel.png)

After a run the panel shows the agent's result, the screens it changed with **Go to**, and the
validation checks. **Undo run** restores the project file from the snapshot taken before the run;
**Keep changes** accepts it.

To drive a project from your own terminal instead, see the next section.

## Work with your own agent

You can let any coding agent you already use (Claude Code, Codex, Antigravity, Cursor, Copilot, and
others) change a project while the editor is open. Screenshot Studio does not start or wrap that
agent: you run it yourself, with your own account, in the project folder.

1. Create the project with `pnpm screenshots init --dir ./my-app-screenshots`. This writes the
   project's `AGENTS.md`, which tells the agent how to use the `screenshots` CLI on this project.
   Optionally install the [agent skill](skills/screenshot-studio/SKILL.md).
2. Open the project in place with
   `pnpm screenshots dev --project ./my-app-screenshots/app-store-screenshots.json`.
3. In a separate terminal, `cd my-app-screenshots` and start your agent there, for example
   `claude`, `codex`, or `agy`.
4. Ask for changes in plain words, and ask the agent to make them with the `screenshots` CLI
   rather than by editing the JSON by hand. The CLI validates every write and takes the project lock.

Example requests:

- "List the screens for the `en` locale and change the Hero headline to 'Track every run'."
- "Apply the `neutral-default` design pack, then add the `neutral-iphone-basics` screens."
- "Add a `de` locale and translate every headline and subline."
- "Use `assets/captures/01.png` as the screenshot in the Hero mockup."
- "Export the preferred layout and tell me where the PNGs were written."

Each change appears in the open editor within a few seconds, with no restart. If you edit in the
editor at the same moment, the editor never saves over the agent's change: it shows
**This project changed outside the editor.**, and **Load latest version** loads the agent's result.
Your unsaved edits from that moment are discarded. Projects imported in the browser from a folder,
ZIP, or JSON are managed copies. An agent in your original folder changes the original, not the
copy the editor shows, so open the project in place as in step 2.

## Design packs and screen packs

| Pack | Kind | Id | What it gives you |
|---|---|---|---|
| Neutral default | Design pack | `neutral-default` | A light slate-to-blue gradient background, dark high-contrast type, a blue accent, and white surfaces. |
| Neutral basics · iPhone | Screen pack (2 iPhone screens) | `neutral-iphone-basics` | A hero screen and a feature screen, each with a headline, a subline, and an empty mockup, styled with Neutral default. |
| Clean | Design pack | `clean` | White space, centered copy, and quiet semibold type. |
| Aurora | Design pack | `aurora` | A violet-to-pink gradient with soft glows and extra-bold type. |
| Midnight | Design pack | `midnight` | Deep navy, a cyan glow behind the device, and copy that alternates top and bottom. |
| Poster | Design pack | `poster` | Signal yellow, huge extra-bold headlines, and a device that runs off the bottom edge. |
| Sunrise | Design pack | `sunrise` | A warm peach gradient with a generated sun and light editorial type. |
| `<style>` · iPhone, `<style>` · Android phone | Screen packs (6 screens each) | `<style>-iphone`, `<style>-android-phone` | For each style above: hero, three features, social proof, and a call to action, laid out for iPhone 6.3″ or Android phone portrait. |
| `<style>` panorama · iPhone, `<style>` panorama · Android phone | Panorama screen packs (6 connected screens each) | `<style>-panorama-iphone`, `<style>-panorama-android-phone` | The same six screens over art that crosses every screen edge: Clean (one stage and a timeline), Midnight (orbit rings on each seam), Poster (a bold stripe and split discs), and Sunrise (one horizon, rolling hills, and a sun between the first two screens). Panorama layouts only. |
| Clean · iPad, Aurora · iPad, Clean · Android tablet, Aurora · Android tablet, Clean · macOS, Poster · macOS | Screen packs (6 screens each) | `clean-ipad`, `aurora-ipad`, `clean-android-tablet`, `aurora-android-tablet`, `clean-macos`, `poster-macos` | The same six screens laid out for iPad 13″, Android tablet 9:16 portrait, or Mac 2880×1800. |
| `<style>` showcase · iPhone, `<style>` showcase · Android phone | Screen packs (6 screens each) | `midnight-showcase-iphone`, `midnight-showcase-android-phone`, `poster-showcase-iphone`, `poster-showcase-android-phone` | The same six screens with a different composition on each: a large tilted hero device, two overlapping devices, copy under the device, a big-number rating proof, and tilted devices on the rest. Midnight and Poster only. |

Styled packs set type in the built-in Studio Display family, which covers Latin, Cyrillic, and Greek.
Arabic, Hebrew, and CJK copy needs a font registered in the project.

`theme list` and `template list` print the catalog that your installed version ships.

- A **Design pack** restyles screens you already have. **Apply pack** replaces the background of every
  screen in the layout and bakes color, font, size, line height, and letter spacing into its
  role-tagged text, shapes, and icons. It does not move or resize anything.
- A **screen pack** adds finished screens. **Add screens from pack** appends each one as an ordinary
  editable screen to the active layout and locale.
- A **panorama pack** needs a Panorama (connected) layout, where art draws across screen edges. Each
  shape belongs to the screen holding its left edge, so reordering or deleting screens shifts the art.
  Applying a Design pack with a diagonal background (Neutral default, Aurora) shows a seam at every
  screen edge. RTL locales are not supported yet: the strip always runs left to right, so mirroring
  moves each shape toward the previous screen, where it covers that screen's device.

To apply one manually, open the **Design packs** dialog (**Packs** in the editor tool rail), then use
**Apply pack** or **Add screens from pack**. Screen packs are listed for the active screen's output
family.

From the CLI, or for an agent, list the packs, apply one, then edit the copy:

```bash
pnpm screenshots theme list --project ./my-app-screenshots/app-store-screenshots.json
pnpm screenshots theme set neutral-default --built-in --project ./my-app-screenshots/app-store-screenshots.json
pnpm screenshots template list --project ./my-app-screenshots/app-store-screenshots.json
pnpm screenshots template add neutral-iphone-basics --pack --locale en --project ./my-app-screenshots/app-store-screenshots.json
pnpm screenshots element list --locale en --project ./my-app-screenshots/app-store-screenshots.json
```

### Your own packs

A project can carry its own packs in a `packs/` folder next to `app-store-screenshots.json`. Copy a
pack folder into another project to reuse a house style there. Each pack is `packs/<id>/` with one
manifest: `screen-pack.json` for a screen pack or `design-pack.json` for a Design pack, in the same
shape as the built-in packs. Screen pack images live inside the pack folder and are referenced by
paths relative to it. Paths that leave the folder, including through a symbolic link, are rejected.

Create a screen pack from a layout you already designed. It writes the manifest and copies every
image the screens use:

```bash
pnpm screenshots template export-pack default --out packs/house --project ./my-app-screenshots/app-store-screenshots.json
```

It exports the layout's main screens for one locale (`--locale`, default the first screen's) and one
output family. `--out` is relative to the project folder and must be `packs/<name>`. An existing pack
is overwritten only with `--force`, file by file: files the new export does not write are kept.
Pack images must be PNG, JPEG, or WebP files of 25 MB or less, like uploaded images.

Project packs appear next to the built-ins with a **Project** badge in the **Design packs** dialog,
and as `project-pack` lines in `template list` (screen packs) and `theme list` (Design packs). A pack
that fails validation is listed as an `invalid-pack` line, or a warning in the dialog, with the file
and the reason. Apply one the same way as a built-in pack:

```bash
pnpm screenshots template add house --pack --locale en --project ./my-app-screenshots/app-store-screenshots.json
pnpm screenshots theme set house-style --pack --project ./my-app-screenshots/app-store-screenshots.json
```

Applying a screen pack copies its images into `assets/packs/<id>/`, so the project keeps working
without the `packs/` folder. Packs do not carry fonts: register any custom font a pack uses before
you apply it.

## Project format and resources

A portable screenshot project commonly has this shape:

```text
my-app-screenshots/
├── app-store-screenshots.json   # the only persisted project document
├── AGENTS.md                    # generated schema and workflow guidance
├── assets/                      # screenshots, images, fonts, and processed assets
├── screenshots/                 # organized PNG captures for import
├── templates/<id>.json          # project-local screen templates
├── themes/<id>.json             # project-local themes
├── packs/<id>/                  # project-local screen packs and Design packs
└── export/                      # generated outputs
```

Built-in screen starters, Design Packs, frames, icons, and fonts are application resources and do
not become hidden project state. Applying a starter, template, or pack materializes ordinary strict
project fields that remain editable. Project-local resources stay beside the document and can travel
with its portable project archive.

The self-contained projects under [`examples/`](examples/README.md), a connected launch deck and an
RTL multi-locale delivery, are validated and exported as part of the repository's release surfaces.

## Installed CLI

```bash
npm install --global @screenshot-studio/cli @screenshot-studio/editor
screenshots setup
ss-studio
```

`ss-studio`, another name for `screenshots`, with no command starts the production editor from
`@screenshot-studio/editor` at `http://localhost:4747` and opens the project library in your browser; running it again reopens
the editor that is already running. `ss-studio .` opens the project in the current folder in that
editor, starting it first when needed, and offers to create one (in `./screenshot-studio` inside a
non-empty folder) when there is none. `--port <port>` and `--no-open` change that, `--app` opens a
Chrome, Edge, Chromium, or Brave window without tabs or an address bar instead of a tab (that
browser keeps its own editor settings), and Ctrl+C in its terminal stops it (closing the tab does not). The installed CLI
keeps managed projects, recent projects, and store keys in the per-user data folder
(`~/Library/Application Support/screenshot-studio` on macOS) unless `SCREENSHOT_STUDIO_DATA_ROOT` is
set. `screenshots dev --project` still starts an editor pinned to one project. Without the editor
package, or with one at another version than the CLI, these commands print the matching
`npm install --global @screenshot-studio/editor@<version>` command; export, check, and the other
commands do not need it.

`screenshots setup` downloads the Chromium headless shell (about 300 MB, in Playwright's shared per-user
cache) using the Playwright version the CLI depends on; it is safe to re-run. Without it,
`screenshots export` asks before downloading on first use; when Chrome or Edge is installed, it
offers a choice between the download (recommended) and exporting now with that browser, and the
summary then names the browser it used. In CI or other non-interactive runs it exits with the
install command instead of downloading or asking. Exporting from the editor without it shows both
options: `screenshots setup`, or `screenshots export --browser auto` in a terminal. On Linux, Chromium may also need Playwright's
[system packages](https://playwright.dev/docs/browsers#install-system-dependencies).

To skip the download, `screenshots export` can use a Chrome or Edge you already have installed:
`--browser chrome`, `--browser msedge`, or `--browser auto` (the downloaded Chromium if present,
otherwise installed Chrome, then Edge). `SCREENSHOTS_BROWSER` takes the same values and `--browser`
wins. The default, `chromium`, is the pinned Playwright build that `screenshots setup` installs.
System browsers are opt-in because exports are only reproducible against that build: they run full
headless Chrome rather than Playwright's headless shell, so output can differ from the default even
at the same Chromium version, and Chrome and Edge update themselves, so an update can change text
rendering between two exports of the same project.

Interactive runs of the installed package (not a source checkout, which updates with `git pull`)
also make one optional request per day to the public npm registry
(`registry.npmjs.org/@screenshot-studio/cli/latest`) and print a one-line notice when a newer
version exists. Nothing is sent but the request itself, and failures are ignored. Disable it with
`SCREENSHOTS_NO_UPDATE_CHECK=1` or `NO_UPDATE_NOTIFIER=1`; it is also skipped when `CI` is set or
output is not a terminal. Homebrew installs never check: `brew outdated` lists a new version once
the tap has it.

Upgrade both packages together with
`npm install --global @screenshot-studio/cli@latest @screenshot-studio/editor@latest` and remove
them with `npm uninstall --global @screenshot-studio/cli @screenshot-studio/editor`, or use
`brew upgrade screenshot-studio` and `brew uninstall screenshot-studio`; projects, exports, and the
Chromium cache stay.

The CLI package contains the built `screenshots` binary, shared store specifications, the render
page, and the built-in fonts; the editor package contains the prebuilt Next web host. To build and
install local packages from a checkout instead:

```bash
pnpm build:cli-package
pnpm --dir packages/cli/package pack
pnpm --dir packages/editor/package pack
pnpm add --global ./packages/cli/package/screenshot-studio-cli-0.1.2.tgz ./packages/editor/package/screenshot-studio-editor-0.1.2.tgz
```

Building or verifying a local package does not create an npm publication, Git tag, GitHub release,
or announcement. Publication requires explicit owner authorization under
[`docs/releasing.md`](docs/releasing.md).

## Repository structure

- `packages/core` — strict model, project operations, renderer mapping, export, resources, and store
  specifications.
- `packages/cli` — the `screenshots` command and its loopback render host.
- `packages/editor` — the published package that carries the built editor web host.
- `apps/web` — Projects, Project details, Workspace, API routes, and the shared `/render` target.
- `fixtures` — sample and behavior-specific regression projects.
- `examples` — portable connected and RTL living projects.
- `e2e` — focused Playwright/Vitest workflow and render-parity gates.
- `docs` — durable architecture, interaction, testing, safety, and release contracts.

## Documentation

- [Architecture](docs/architecture.md) — model, sources, sessions, rendering, export, and CLI.
- [Architecture map](docs/architecture-map.md) — where each package, folder, and area lives.
- [Architecture graph](docs/graph/index.html) — interactive graph of areas, imports, and runtime links.
- [Editor UI and UX](docs/editor.md) — durable interaction, navigation, and accessibility semantics.
- [Testing](docs/testing.md) — test ownership, focused browser groups, and CI policy.
- [Project mutation locking](docs/project-mutation-locking.md) — concurrent write and recovery contract.
- [Safe file publication](docs/safe-file-publication.md) — asset and output publication boundaries.
- [Releasing](docs/releasing.md) — candidate verification, publication, upgrade, and uninstall.
- [Changelog](CHANGELOG.md) — what changed in each release.
- [Contributing](CONTRIBUTING.md) and [Security](SECURITY.md) — contributor workflow and private
  vulnerability reporting.

## Development

```bash
pnpm test          # full unit suite
pnpm test:core     # core unit tests
pnpm test:cli      # CLI unit tests
pnpm test:web      # web unit tests
pnpm typecheck     # all packages
pnpm lint          # repository lint
```

Use focused browser files only for behavior that requires a real Next.js host, rendering, user
interaction, or persistence. Do not run the complete `pnpm test:e2e` gate locally; GitHub CI owns it
for the integration PR from `dev` into `main`. See [`docs/testing.md`](docs/testing.md) for the exact
matrix and release-surface commands.

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE). Contributions are welcome under the same
terms; see [CONTRIBUTING.md](CONTRIBUTING.md).
