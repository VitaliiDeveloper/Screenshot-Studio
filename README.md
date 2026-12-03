# Screenshot Studio

A code-first, open-source editor for creating App Store, Google Play, and Microsoft Store marketing
screenshots visually, from the CLI, or together with an AI coding agent.

**For app developers and small teams** who want store screenshots they can keep in git, re-export at
exact store sizes after every release, and edit by hand, by script, or with a coding agent.

- Design in a visual editor; the PNG you export is the image you saw in the preview.
- Keep the whole campaign (layouts, locales, sizes, copy) in one JSON file you can review in a pull
  request.
- Export every size and language the project defines in one command, locally or in CI.
- No account, cloud service, or AI provider required.

## Quick start

Requirements: Node.js 22.13+ on macOS, Linux, or Windows.

```bash
npm install --global @screenshot-studio/cli @screenshot-studio/editor
screenshots setup
ss-studio
```

`screenshots setup` downloads the Chromium build that exports use (about 300 MB, once). `ss-studio`
opens the project library at `http://localhost:4747`: choose **New project** and a starter, or
**Import** an existing project. `ss-studio .` opens the project in the current folder, or offers to
create one. Stop the editor with Ctrl+C in its terminal.

![Screenshot Studio connected multi-artboard editor](docs/images/readme/editor-overview.png)

Projects created in the library are kept in the data folder ([Platform support](#platform-support)).
To work on a project from the terminal, keep it in a folder of your own: run
`screenshots init --dir my-screenshots` (or `ss-studio .` inside an empty folder), then from that
folder:

```bash
screenshots check --render   # list problems before exporting; exits 1 on any blocker
screenshots export           # write exact-size PNGs for every size and locale the project defines
```

Other ways to install:

- **Export only (CI, agents):** `npm install --global @screenshot-studio/cli`. Every command except
  the editor works without `@screenshot-studio/editor`.
- **Homebrew (macOS):** `brew install vitaliideveloper/tap/screenshot-studio` replaces the
  `npm install` line.
- **No global install:** `npx -p @screenshot-studio/cli -p @screenshot-studio/editor screenshots`
  starts the editor, and any command below works with `npx @screenshot-studio/cli` in place of
  `screenshots`, for example `npx @screenshot-studio/cli export --browser chrome`.
- **Skip the 300 MB download:** `screenshots export --browser chrome` or `--browser msedge` uses a
  browser you already have. The download stays the default because only it makes exports
  reproducible ([details](#installed-cli)).

Commands in this README use the installed `screenshots` binary. To work on Screenshot Studio itself,
see [From source](#from-source).

## Platform support

| | macOS | Linux | Windows |
|---|---|---|---|
| CLI: `check`, `export`, project commands | Yes | Yes ([system packages](https://playwright.dev/docs/browsers#install-system-dependencies) may be needed) | Yes |
| Editor (`ss-studio`) | Yes | Yes | Yes |
| `--app` window | Chrome, Edge, Chromium, or Brave | Chrome, Chromium, Edge, or Brave | Edge only |
| Agent panel in the editor | Yes | Yes | Not yet: use [your own agent](#work-with-your-own-agent) |
| Your own agent with the CLI | Yes | Yes | Yes |
| GitHub Action runner ([In CI](#in-ci)) | No | Yes | No |
| Source scripts (`run.sh`, `install.sh`, `clean.sh`) | Yes | Yes | Bash only; see [CONTRIBUTING.md](CONTRIBUTING.md) |
| Data folder | `~/Library/Application Support/screenshot-studio` | `$XDG_DATA_HOME/screenshot-studio` or `~/.local/share/screenshot-studio` | `%LOCALAPPDATA%\screenshot-studio` |

The data folder holds managed projects, recent projects, agent consents, and saved store keys;
`SCREENSHOT_STUDIO_DATA_ROOT` moves it. Projects you open in place stay where they are.

## What it looks like

The screenshots use the bundled [`connected-launch`](examples/README.md) example: one connected
campaign across App Store iPhone, Google Play phone, and Web desktop.

Start with a guided project or import an existing folder, project ZIP, or JSON document.

![Screenshot Studio project launcher](docs/images/readme/project-launcher.png)

<details>
<summary><strong>See recent projects, element, screen, and export controls</strong></summary>

Return to recent projects without moving or rewriting their source files.

![Screenshot Studio recent projects](docs/images/readme/recent-projects.png)

Select a device frame to adjust its transform, screenshot content, and frame preset.

![Screenshot Studio device frame inspector](docs/images/readme/device-frame-inspector.png)

Add exact store sizes from the sizes bar, then select a screen to manage its synchronized structure
and background.

![Screenshot Studio screen and output variants](docs/images/readme/screen-variants.png)

Export the checked destinations, sizes, and locales as one store bundle, with a preview of its paths.

<img src="docs/images/readme/export-dialog.png" alt="Screenshot Studio export dialog" width="560">

</details>

How it compares with fastlane frameit, Figma templates, hosted generators, and agent-based
generators: [docs/comparison.md](docs/comparison.md).

## CLI workflow

Project commands use the `app-store-screenshots.json` in the current folder, or the file or folder
that `--project` names.

```bash
# Create a project with local agent guidance, then open it in the editor
screenshots init --dir ./my-app-screenshots
cd my-app-screenshots
ss-studio .

# Check for problems without exporting; exits 1 on any blocker
screenshots check --render

# Export the preferred layout
screenshots export

# Import organized PNG captures into a layout, and later swap re-captured pixels in place
screenshots import ./screenshots --layout "Feature campaign"
screenshots import ./screenshots --refresh --layout "Feature campaign"

# Add a starter screen, then change its copy, screenshot, and placement without editing JSON
screenshots template add iphone-starter --built-in --locale en
screenshots element list --locale en
screenshots element text <screen-id> <element-id> "Track every run"
screenshots element media <screen-id> <element-id> assets/captures/01.png
screenshots element set <screen-id> <element-id> --json '{"rotation":-6,"x":76,"y":524}'

# Hand every headline to a translator as one flat file, then import the translated cells
screenshots copy export --locale de,ar --out ./copy.csv
screenshots copy import ./copy.csv

# Print the project file's JSON Schema for editors and agents (check stays authoritative)
screenshots schema > screenshots.schema.json
```

Map the saved schema to `app-store-screenshots.json` in your editor (for example with VS Code's
`json.schemas` setting) for completion and inline errors. Never add a `$schema` key to the project
document: the strict schema rejects it as an unknown key.

`screenshots <command> --help` prints each command's usage. The full command, export, and
translation reference is in [`packages/cli/README.md`](packages/cli/README.md).

## Work with your own agent

You can let any coding agent you already use (Claude Code, Codex, Antigravity, Cursor, Copilot, and
others) change a project while the editor is open. Screenshot Studio does not start or wrap that
agent: you run it yourself, with your own account, in the project folder. This works on every
platform, including Windows.

1. Create the project with `screenshots init --dir ./my-app-screenshots`. This writes the project's
   `AGENTS.md`, which tells the agent how to use the `screenshots` CLI on this project.
2. Open the project in place with `ss-studio ./my-app-screenshots`.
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

### Install the agent skill (optional)

The project's `AGENTS.md` is enough once a project exists. The
[agent skill](skills/screenshot-studio/SKILL.md) also lets an agent start a new project from any
folder and adds art-direction and critique guides. The installed CLI package ships it; copy it into
your agent's skills folder. For Claude Code, on macOS or Linux:

```bash
mkdir -p ~/.claude/skills
cp -R "$(npm root -g)/@screenshot-studio/cli/runtime/skills/screenshot-studio" ~/.claude/skills/
```

On Windows (PowerShell):

```powershell
New-Item -ItemType Directory -Force "$HOME\.claude\skills" | Out-Null
Copy-Item -Recurse "$(npm root -g)\@screenshot-studio\cli\runtime\skills\screenshot-studio" "$HOME\.claude\skills\"
```

Homebrew installs the package outside `npm root -g`, so with Homebrew, and for other agents, copy
[`skills/screenshot-studio`](skills/screenshot-studio) from this repository into the skills folder
the agent's documentation names. The skill runs the
installed `screenshots` CLI and needs nothing else; reinstall it after upgrading the CLI.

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

## Upload to a store

Upload from a terminal or from the editor; both run the same upload. Both replace the current
screenshots of every slot they touch, and an App Store Connect upload is not atomic: a failure can
leave a set half filled until you upload again. Uploading is a human-only action: an agent the
editor started cannot run it, and the generated project guidance tells other agents not to.

### From a terminal

No editor is needed. Set the app id once, look at the plan, then upload:

```bash
screenshots publishing set --apple-app-id 1234567890 --project ./my-app-screenshots
screenshots upload --store apple --project ./my-app-screenshots --dry-run
screenshots upload --store apple --project ./my-app-screenshots \
  --key-id KEY_ID --issuer-id ISSUER_ID --key-path ./AuthKey.p8
```

The dry run is offline and needs no key. For Google Play use `--google-package`, `--store google`, and
`--service-account <path>`. In CI, set the environment variables instead of the flags:
`GOOGLE_PLAY_SERVICE_ACCOUNT_PATH` for Google Play, and `APP_STORE_CONNECT_KEY_ID`,
`APP_STORE_CONNECT_ISSUER_ID`, and `APP_STORE_CONNECT_KEY_PATH` for App Store Connect. Keep the key
file outside the project, and do not export the variables in a shell profile: agents started from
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

### From the editor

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
per-user data folder from [Platform support](#platform-support). An editor run from a repository
checkout keeps its data under the folder it starts in; if that is your project folder, set
`SCREENSHOT_STUDIO_DATA_ROOT` to a folder outside it, because the editor refuses to save keys inside
the project. Agents started from the editor cannot upload.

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
screenshots theme list
screenshots theme set neutral-default --built-in
screenshots template list
screenshots template add neutral-iphone-basics --pack --locale en
screenshots element list --locale en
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
screenshots template export-pack default --out packs/house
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
screenshots template add house --pack --locale en
screenshots theme set house-style --pack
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

`ss-studio`, another name for `screenshots`, with no command starts the production editor from
`@screenshot-studio/editor` at `http://localhost:4747` and opens the project library in your
browser; running it again reopens the editor that is already running. `ss-studio .` opens the
project in the current folder in that editor, starting it first when needed, and offers to create
one (in `./screenshot-studio` inside a non-empty folder) when there is none. `--port <port>` and
`--no-open` change that. `--app` opens a window without tabs or an address bar instead of a tab, in
the first browser it finds from [Platform support](#platform-support) (only Edge on Windows), and
falls back to a tab with a warning; that browser keeps its own editor settings. Ctrl+C in its
terminal stops the editor (closing the tab does not). The installed CLI keeps managed projects,
recent projects, and store keys in the per-user data folder for your platform unless
`SCREENSHOT_STUDIO_DATA_ROOT` is set. `screenshots dev --project` still starts an editor pinned to
one project. Without the editor package, or with one at another version than the CLI, these
commands print the matching `npm install --global @screenshot-studio/editor@<version>` command;
export, check, and the other commands do not need it.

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
page, the built-in fonts, and the agent skill; the editor package contains the prebuilt Next web
host.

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

### Export and screen rules

Layout-aware mutations require `--layout <id-or-full-name>` when a project has multiple layouts.
`dev`, `screen`, `check`, and `export` accept `--store-specs <path>` for an explicit store
specification. Bundle export writes locale roots at their device lead target and all
explicit persisted variants at their own targets. A single-screen export resolves explicit `--size`,
then its persisted `storeTargetId`, then its device lead target. A default or `web-share` bundle writes every
slide that renders, lists each one that failed with its reason, and then exits 1. A fastlane export
(`export --profile fastlane`) writes the folder layout `fastlane deliver` and `supply` upload from
and is all-or-nothing. `screen rm <id> --cascade` explicitly removes a primary screen together with
paired variants, and `screen fill-sizes <id>` fills its blank exact sizes from the primary screen.
`check` exits 1 on any blocker, `--strict` also fails on warnings, and it exits 2 when the check
itself cannot run. The [CLI reference](packages/cli/README.md) has the complete rules.

## Current capabilities

- **One project file.** A strict schema v1 JSON document holds the whole campaign: metadata, fonts,
  layouts, locales, screens, elements, and the store sizes each screen exports to.
- **One renderer.** Editor previews, exports, bundles, Web Share, and the CLI draw through the same
  browser render stage. Store PNGs are exact-size and opaque.
- **Visual editing.** Focus and Overview modes, isolated and connected (panorama) canvases,
  multi-selection, groups, snapping, guides, inline text editing, and undo. **Apply to** picks which
  sizes an edit writes to, and **Issues** lists pre-export problems with Go to and Fix.
- **Creative elements.** Text, shapes, screenshots, images, vector icons, device frames, badge
  groups, solid, gradient, and image backgrounds, crop, shadows, gradients, and strokes.
- **Stores and languages.** Apple, Google Play, Microsoft Store, and Web outputs, exact-size
  variants, per-locale screens, and right-to-left languages. Export bundles only the checked sizes
  and locales and previews their file paths.
- **Reusable resources.** Built-in starters, Design packs, and screen packs, plus project-local
  fonts, themes, templates, assets, auto-crop, and flat-background removal.
- **CLI and agents.** The `screenshots` CLI manages layouts, screens, imports, fonts, themes,
  locales, assets, and exports. Generated project guidance and the optional
  [agent skill](skills/screenshot-studio/SKILL.md) use the same strict JSON and CLI.
- **Safe project lifecycle.** Local projects are edited in place; browser imports create validated
  managed copies. Archives, exports, Close, Remove from recents, and permanent deletion are
  separate, explicit operations.

## From source

To work on Screenshot Studio itself, you need Node.js 22.13+ and pnpm 12.10.1, the version pinned in
`package.json`. Install pnpm once with `npm install -g pnpm@12.10.1`; an existing Corepack setup
also works. On macOS and Linux:

```bash
git clone https://github.com/VitaliiDeveloper/Screenshot-Studio.git && cd Screenshot-Studio
./run.sh
```

The setup scripts are Bash scripts; for Windows, follow [CONTRIBUTING.md](CONTRIBUTING.md).

`./run.sh` installs or refreshes the pinned dependencies and the Playwright Chromium builds used for
export when they are missing or outdated (a quick no-op otherwise), then starts Screenshot Studio.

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

In a source checkout, run the CLI as `pnpm screenshots <command>` from the repository root instead
of the installed `screenshots`. To open the bundled sample directly in place, or export it:

```bash
PROJECT_PATH="$PWD/fixtures/sample/app-store-screenshots.json" pnpm dev
pnpm screenshots export --project "$PWD/fixtures/sample/app-store-screenshots.json"
```

The sample appears in **Recent projects** and opens directly in Workspace. Editor saves update the
fixture in place, so copy it to a separate directory before experimenting with changes you do not
want to keep.

To build and install local packages from a checkout:

```bash
pnpm build:cli-package
pnpm --dir packages/cli/package pack
pnpm --dir packages/editor/package pack
pnpm add --global ./packages/cli/package/screenshot-studio-cli-0.1.2.tgz ./packages/editor/package/screenshot-studio-editor-0.1.2.tgz
```

Building or verifying a local package does not create an npm publication, Git tag, GitHub release,
or announcement. Publication requires explicit owner authorization under
[`docs/releasing.md`](docs/releasing.md).

For contributors, [`docs/architecture-map.md`](docs/architecture-map.md) shows where each part of
the codebase lives, and [`docs/architecture.md`](docs/architecture.md) has diagrams of the package
structure, render/export parity, sessions and persistence, and trust boundaries.
[`docs/graph/index.html`](docs/graph/index.html) is an interactive graph of the same areas with the
imports and runtime links between them, generated from the code by `pnpm graph:architecture`. Open
it in a browser from a clone. The image below is a snapshot and may lag behind the code.

![Snapshot of the Screenshot Studio architecture graph](docs/images/readme/architecture-graph.png)

### Repository structure

- `packages/core` — strict model, project operations, renderer mapping, export, resources, and store
  specifications.
- `packages/cli` — the `screenshots` command and its loopback render host.
- `packages/editor` — the published package that carries the built editor web host.
- `apps/web` — Projects, Project details, Workspace, API routes, and the shared `/render` target.
- `fixtures` — sample and behavior-specific regression projects.
- `examples` — portable connected and RTL living projects.
- `skills` — the optional agent skill.
- `e2e` — focused Playwright/Vitest workflow and render-parity gates.
- `docs` — durable architecture, interaction, testing, safety, and release contracts.

### Development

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

## Documentation

- [CLI reference](packages/cli/README.md) — every command, export rules, translation, and uploads.
- [Comparison](docs/comparison.md) — how Screenshot Studio relates to other screenshot tools.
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

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE). Contributions are welcome under the same
terms; see [CONTRIBUTING.md](CONTRIBUTING.md).
