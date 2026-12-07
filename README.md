# Screenshot Studio

A code-first, open-source editor for creating App Store, Google Play, and Microsoft Store marketing
screenshots visually, from the CLI, or together with an AI coding agent.

![Import a project, change a headline in the editor, and export five PNGs at exact store sizes](docs/images/readme/demo.gif)

Use it in [the editor](#quick-start), from [the CLI in CI](#in-ci) with the GitHub Action, or with
[your own coding agent](#work-with-your-own-agent). Ask questions and share ideas in
[Discussions](https://github.com/VitaliiDeveloper/Screenshot-Studio/discussions); report bugs in
[Issues](https://github.com/VitaliiDeveloper/Screenshot-Studio/issues/new/choose).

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
  reproducible ([details](packages/cli/README.md#browsers-and-the-chromium-download)).

Commands in this README use the installed `screenshots` binary. To work on Screenshot Studio itself,
see [From source](#from-source).

## Features

- **One project file.** A strict schema v1 JSON document, `app-store-screenshots.json`, holds the
  whole campaign: layouts, locales, screens, elements, fonts, and the store sizes each screen exports
  to. `screenshots check` validates it before every export.
- **One renderer.** Editor previews, CLI exports, store bundles, and Web Share draw through the same
  browser render stage, so exports are exact-size, opaque PNGs that match the preview.
- **Visual editing.** Focus and Overview modes, connected panorama canvases, groups, snapping,
  inline text editing, undo, and an **Issues** list with Go to and Fix
  ([Editor](docs/editor.md)).
- **Device frames.** Brand-neutral vector frames, including seven realistic phone and tablet
  presets, or your own bezel artwork: `screenshots element bezel` fits a screenshot into its screen
  opening, and `screenshots asset import` rasterizes SVG artwork
  ([Device frames](docs/device-frames.md)).
- **Capture.** `screenshots capture` takes a screenshot of a booted iOS Simulator (macOS) or an
  Android device or emulator and imports it; `--refresh` swaps new pixels into the same screens
  ([Capture](docs/capture.md)).
- **Languages.** Per-locale screens and right-to-left layouts. `screenshots translate` writes one job
  file per locale with the text-box facts a translator needs, imports it, and reports text that does
  not fit, with no translation service ([Localization](docs/localization.md)).
- **Scripts and fonts.** The built-in fonts draw Arabic and Hebrew from bundled files; a Chinese,
  Japanese, or Korean locale registers a Noto font once, and `check` warns about characters a
  built-in font cannot draw ([Typography](docs/typography.md)).
- **Packs.** Built-in Design packs and screen packs, including panoramas that also work in RTL
  locales, plus project-local packs, themes, templates, and fonts
  ([Design packs and screen packs](#design-packs-and-screen-packs)).
- **Agents.** Any coding agent can drive the CLI with the generated project guide, MCP clients can
  use `screenshots mcp` ([MCP server](docs/mcp.md)), and the editor's Agent panel runs Claude Code or
  Codex ([Use an agent in the editor](#use-an-agent-in-the-editor)).
- **Store upload.** Human-only uploads to App Store Connect, Google Play, and the Microsoft Store
  ([Microsoft Store upload](docs/microsoft-store-upload.md)), or a fastlane-ready export.
- **CI.** A GitHub Action fails a pull request on check blockers and exports the set as an artifact
  ([In CI](#in-ci)).

How it compares with fastlane frameit, Figma templates, hosted generators, and agent-based
generators: [Comparison](docs/comparison.md).

## Platform support

| | macOS | Linux | Windows |
|---|---|---|---|
| CLI: `check`, `export`, project commands, `mcp` | Yes | Yes ([system packages](https://playwright.dev/docs/browsers#install-system-dependencies) may be needed) | Yes |
| Editor (`ss-studio`) | Yes | Yes | Yes |
| `--app` window | Chrome, Edge, Chromium, or Brave | Chrome, Chromium, Edge, or Brave | Edge only |
| Agent panel in the editor | Claude Code or Codex | Claude Code or Codex | Codex only, on Windows 11 24H2 (build 26100.9278) or later ([why](docs/agents-windows.md)) |
| Your own agent with the CLI or MCP | Yes | Yes | Yes |
| `screenshots capture` | iOS Simulator and Android | Android | Android |
| GitHub Action runner ([In CI](#in-ci)) | No | Yes | No |
| Source scripts ([From source](#from-source)) | `run.sh`, `install.sh`, `clean.sh` | `run.sh`, `install.sh`, `clean.sh` | `run.ps1`, `install.ps1`, `clean.ps1` (PowerShell 5.1 or 7) |
| Saved store keys | Folder `0700`, files `0600` | Folder `0700`, files `0600` | Folder access limited to your account; FAT32 and exFAT drives refused |
| Data folder | `~/Library/Application Support/screenshot-studio` | `$XDG_DATA_HOME/screenshot-studio` or `~/.local/share/screenshot-studio` | `%LOCALAPPDATA%\screenshot-studio` |

The data folder holds managed projects, recent projects, agent consents, and saved store keys;
`SCREENSHOT_STUDIO_DATA_ROOT` moves it. Projects you open in place stay where they are. How saved
keys are protected on each system, and when saving one is refused, is in
[SECURITY.md](SECURITY.md#store-key-storage).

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

# Or capture straight from a booted Simulator or a connected Android device
screenshots capture ios --locale en --name home

# Add a starter screen, then change its copy, screenshot, and placement without editing JSON
screenshots template add iphone-starter --built-in --locale en
screenshots element list --locale en
screenshots element text <screen-id> <element-id> "Track every run"
screenshots element media <screen-id> <element-id> assets/captures/01.png
screenshots element set <screen-id> <element-id> --json '{"rotation":-6,"x":76,"y":524}'

# Add a German locale, hand the untranslated copy to a translator, and check that it fits
screenshots locale add de --from en
screenshots translate export --locale de --out translations/de.csv
screenshots translate import translations/de.csv --render

# Print the project file's JSON Schema for editors and agents (check stays authoritative)
screenshots schema > screenshots.schema.json
```

Map the saved schema to `app-store-screenshots.json` in your editor (for example with VS Code's
`json.schemas` setting) for completion and inline errors. Never add a `$schema` key to the project
document: the strict schema rejects it as an unknown key.

`screenshots <command> --help` prints each command's usage. The full command, export, and upload
reference is in [`packages/cli/README.md`](packages/cli/README.md).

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

An MCP client (Claude Code, Claude Desktop, Cursor, VS Code, and others) can instead use the
project through `screenshots mcp`, which offers the same validated, locked edits, checks, and exports
as tools, and no upload. For example, for Claude Code:

```bash
claude mcp add screenshot-studio -- npx -y @screenshot-studio/cli mcp --project ./my-app-screenshots
```

[docs/mcp.md](docs/mcp.md) has the configuration for each client, including Windows, the tool
list, and the starter prompts (Make it sell, Write store copy, Translate, Critique) the client can
offer in its prompt menu.

### Install the agent skill (optional)

The project's `AGENTS.md` is enough once a project exists. The
[agent skill](skills/screenshot-studio/SKILL.md) also lets an agent start a new project from any
folder and adds art-direction, translation, and critique guides. The installed CLI package ships it;
copy it into your agent's skills folder. For Claude Code, on macOS or Linux:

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
the agent's documentation names. The skill runs the installed `screenshots` CLI and needs nothing
else; reinstall it after upgrading the CLI.

## Use an agent in the editor

The **Agent** item in the editor's tool rail (⌘J) and the **Start with agent** starting point in New
project run an official agent CLI that you installed and signed in to with your own subscription:
Claude Code or Codex on macOS and Linux. On Windows the editor starts only Codex, and only after its
native sandbox passes a check on your computer (Windows 11 24H2 build 26100.9278, 25H2 build
26200.9278, or later); it never starts Claude Code, whose sandbox does not run on native Windows.
[Agent panel on Windows](docs/agents-windows.md) explains why and how to read each panel state. On
any system you can still use [your own agent](#work-with-your-own-agent) with the CLI.

<img src="docs/images/readme/agent-new-project.png" alt="Screenshot Studio New project dialog with the Start with agent starting point" width="640">

Describe the app, attach app screenshots or a logo, and pick the agent, model, and effort. The agent
creates the first screens on a blank project. Attached images are sent to the agent's provider with
your request.

![Screenshot Studio Agent panel after a run](docs/images/readme/agent-panel.png)

After a run the panel shows the agent's result, the screens it changed with **Go to**, and the
validation checks. **Undo run** restores the project file from the snapshot taken before the run;
**Keep changes** accepts it.

## Make screenshots that sell

Choose **Make it sell** among the Agent panel's suggestions, or ask your own agent for store copy.
The agent follows the skill's [art-direction guide](skills/screenshot-studio/references/art-direction.md):
it first writes an art brief from your app's own icon, captures, and brief, then the story, giving
each slide one headline of 2–6 words that says what changes for the user rather than naming a
feature. It leads with the main outcome (or with the pain the app fixes), shows each promise in a
capture or asks you for the missing one, adds a callout or badge only when it shows something the
capture cannot, and exports and looks at every slide before it reports.

![A typical self-made iPhone set, the same captures after Make it sell with Claude Code, and the Google Play set from the same run](docs/images/readme/agent-make-it-sell.png)

A demo project for a fictional parcel tracker, with four iPhone captures, the same four screens
from its Android app, and a short brief. The top row is how many apps ship their first set: the
same framed phone on every slide, a caption that names the feature, and a stock gradient. The
other two rows come from one **Make it sell** run with Claude Code in the editor, followed by two
critic passes whose findings it applied and two short follow-ups (7 December 2026): the App Store set
at iPhone 6.3", and the Google Play set built from the Android captures. It wrote headlines that say
what changes for the user and highlighted the outcome in each one, using a mint taken from the app's
own Delivered status. It also enlarged the arrival date that slide 2 promises. The iPhone set keeps
the device frame; the Google Play set shows the app's own screens without one, as Google Play
recommends.

After a run, **Run critic** starts a read-only review against the
[critic rubric](skills/screenshot-studio/references/critic.md). It flags headlines that only name a
feature or that their capture does not prove, and decoration that adds nothing. It reads the
headlines alone in order to check that they make one argument, and names the one change most worth
testing in the store. Nothing changes until you choose which findings to apply.

A new set is still a guess until store traffic confirms it. The agent never starts a store test: it
hands you a plan for App Store product page optimization or a Google Play store listing experiment,
with the live listing as the control, and promises no lift. Your own agent reads the same guides
through the [agent skill](#install-the-agent-skill-optional), and an MCP client through the
`get_guide` tool.

## Upload to a store

`screenshots upload` replaces the current screenshots of every store slot it touches. Uploading is a
human-only action: the command refuses to run in an agent the editor started, even with `--dry-run`,
and the generated project guidance tells other agents not to run it.

| Store | App identifier (`publishing set`) | Key |
|---|---|---|
| App Store Connect | `--apple-app-id <id>` | `--key-id`, `--issuer-id`, and `--key-path` (`.p8` file) |
| Google Play | `--google-package <name>` | `--service-account <path>` (JSON key) |
| Microsoft Store | `--microsoft-store-id <id>` | `--credentials <path>` (JSON with tenant, client id, and secret) |

Set the app identifier once, look at the plan, then upload:

```bash
screenshots publishing set --apple-app-id 1234567890 --project ./my-app-screenshots
screenshots upload --store apple --project ./my-app-screenshots --dry-run
screenshots upload --store apple --project ./my-app-screenshots \
  --key-id KEY_ID --issuer-id ISSUER_ID --key-path ./AuthKey.p8
```

The dry run is offline and needs no key. Keep key files outside the project. In CI, pass the key
through the store's environment variables instead of flags, and do not export those variables in a
shell profile, where agents started from that shell would inherit them. To stop passing the key, save
it once with `screenshots store-key save`; an upload with a saved key shows the plan and uploads only
after you type `yes` in an interactive terminal.

The editor runs the same Google Play and App Store Connect uploads: open **Stores** in the tool rail,
set the app and key, export the store bundle, and choose **Upload to store**, which shows what each
slot will replace before you confirm. Microsoft Store uploads run from the CLI only.

Each store's plan, limits, and failure behavior differ (an App Store Connect upload is not atomic; a
Google Play or Microsoft Store upload commits once). The
[CLI reference](packages/cli/README.md#upload-to-google-play) covers all three, and
[Microsoft Store upload](docs/microsoft-store-upload.md) covers the Partner Center setup.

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

The action supports Linux runners only. It installs `@screenshot-studio/cli` from npm at the version
in `packages/cli/package.json` at the ref you pin, so a commit between releases runs the last
release's CLI, and a commit whose version is not on npm yet fails at the install step. It caches the
Playwright Chromium, installs Playwright's system packages and fonts on every run (moving apt sources
from `packages.microsoft.com` aside meanwhile), sets up Node 22 for the rest of the job, and installs
the CLI into a private temporary folder, not your project.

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

Styled packs set type in the built-in Studio Display family, which covers Latin, Cyrillic, Greek,
Arabic, and Hebrew. Chinese, Japanese, and Korean copy needs a font registered in the project; adding
a pack to such a locale then uses it ([Typography](docs/typography.md)).

`theme list` and `template list` print the catalog that your installed version ships.

- A **Design pack** restyles screens you already have. **Apply pack** replaces the background of every
  screen in the layout and bakes color, font, size, line height, and letter spacing into its
  role-tagged text, shapes, and icons. It does not move or resize anything.
- A **screen pack** adds finished screens. **Add screens from pack** appends each one as an ordinary
  editable screen to the active layout and locale.
- A **panorama pack** needs a Panorama (connected) layout, where art draws across screen edges. Each
  shape belongs to the screen holding its left edge, so reordering or deleting screens shifts the art.
  Applying a Design pack with a diagonal background (Neutral default, Aurora) shows a seam at every
  screen edge. In an RTL locale the whole strip mirrors and runs right to left, so the seams stay
  continuous.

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

A project can also carry its own packs in `packs/<id>/` next to `app-store-screenshots.json`; copy a
pack folder into another project to reuse a house style there. Save a finished layout as one with
`screenshots template export-pack default --out packs/house`, then apply it like a built-in pack with
`--pack`. The [CLI reference](packages/cli/README.md#project-packs) has the manifest and image rules.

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

## Install, upgrade, and remove

The CLI package contains the `screenshots` binary (also `ss-studio`), the store specifications, the
render page, the built-in fonts, and the agent skill; the editor package contains the prebuilt
editor web host and must be at the same version. Interactive runs check the npm registry once a day
for a newer version; `SCREENSHOTS_NO_UPDATE_CHECK=1` turns that off.

Upgrade both packages together with
`npm install --global @screenshot-studio/cli@latest @screenshot-studio/editor@latest` and remove
them with `npm uninstall --global @screenshot-studio/cli @screenshot-studio/editor`, or use
`brew upgrade screenshot-studio` and `brew uninstall screenshot-studio`; projects, exports, and the
Chromium cache stay.

The [CLI reference](packages/cli/README.md) covers the editor launch flags (`--port`, `--no-open`,
`--app`), the Chromium download and system browsers, and the update check in full.

## How it works

```mermaid
flowchart LR
    P["app-store-screenshots.json"] <--> E["Visual editor"]
    P <--> C["CLI, MCP server, or AI agent"]
    E --> R["Shared browser renderer"]
    C --> R
    S["store-specs.json"] --> R
    R --> O["Exact store PNGs and bundles"]
```

`app-store-screenshots.json` is the single persisted project document. Store dimensions come from
[`store-specs.json`](store-specs.json). The visual editor and CLI both use the framework-agnostic
core and the same browser render stage; Web Share packages those rendered PNGs and never substitutes
another pixel path.

These concepts are independent:

| Concept | Example | What it controls |
|---|---|---|
| Destination | App Store or Google Play | The publishing surface and its configured output families |
| Device family | iPhone or Android phone | A destination-scoped group of compatible export targets |
| Export size | 1206×2622 or 1080×1920 | The exact pixel dimensions of one rendered PNG |
| Visual frame preset | Island Phone — Dark or Browser — Dark | Only the decorative device-frame element drawn inside an artboard |

Choosing a frame never changes a screen's destination, device family, or export size. The bundled
frames are brand-neutral vector drawings; official device artwork is not bundled, but you can use
your own with `screenshots element bezel` ([Device frames](docs/device-frames.md)).

The sizes in [`store-specs.json`](store-specs.json) are a curated working set: accepted Apple sizes
and recommended presets within Google Play and Microsoft Store requirements, not every historically
accepted resolution. `store-specs.json` is the runtime authority for what this version exports, while
the official
[App Store screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/),
[Google Play preview-asset requirements](https://support.google.com/googleplay/android-developer/answer/9866151?hl=en),
and [Microsoft Store screenshot guidance](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images)
remain the submission authority. Check the relevant store guidance before publishing.

Export, screen, and check rules (size resolution, bundle failures, fastlane layout, exit codes) are
in the [CLI reference](packages/cli/README.md#export-rules); source, session, rendering, and
persistence contracts are in [`docs/architecture.md`](docs/architecture.md).

## From source

To work on Screenshot Studio itself, you need Node.js 22.13+ and pnpm 12.10.1, the version pinned in
`package.json`. Install pnpm once with `npm install -g pnpm@12.10.1`; an existing Corepack setup
also works.

```bash
git clone https://github.com/VitaliiDeveloper/Screenshot-Studio.git && cd Screenshot-Studio
./run.sh
```

On Windows, run `.\run.ps1` in PowerShell 5.1 or 7 instead; Git Bash and WSL are not needed.
`run` installs or refreshes the pinned dependencies and the Playwright Chromium builds used for
export when they are missing or outdated (a quick no-op otherwise), then starts Screenshot Studio.

| Task | macOS and Linux | Windows (PowerShell) |
|---|---|---|
| Start | `./run.sh` | `.\run.ps1` |
| Update | `git pull && ./run.sh` | `git pull; .\run.ps1` |
| Prepare without starting | `./install.sh` | `.\install.ps1` |
| Recover from a stale build cache | `./clean.sh && ./run.sh` | `.\clean.ps1; .\run.ps1` |

None of these scripts removes projects or exports. If PowerShell reports that running scripts is
disabled, see [CONTRIBUTING.md](CONTRIBUTING.md#windows).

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
pnpm add --global ./packages/cli/package/screenshot-studio-cli-0.2.0.tgz ./packages/editor/package/screenshot-studio-editor-0.2.0.tgz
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
- `packages/cli` — the `screenshots` command, its MCP server, and its loopback render host.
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

Guides:

- [CLI reference](packages/cli/README.md) — every command, export rules, translation, and uploads.
- [Device frames](docs/device-frames.md) — realistic presets and your own bezel artwork.
- [Capture](docs/capture.md) — screenshots from an iOS Simulator or an Android device.
- [Localization](docs/localization.md) — translation jobs, file formats, and fit checks.
- [Typography](docs/typography.md) — script coverage, Arabic and Hebrew, and CJK fonts.
- [MCP server](docs/mcp.md) — client setup, tools, and safety rules.
- [Microsoft Store upload](docs/microsoft-store-upload.md) — Partner Center setup and upload flow.
- [Agent panel on Windows](docs/agents-windows.md) — why Codex only, and each panel state.
- [Comparison](docs/comparison.md) — how Screenshot Studio relates to other screenshot tools.

Contracts and project:

- [Architecture](docs/architecture.md) — model, sources, sessions, rendering, export, and CLI.
- [Architecture map](docs/architecture-map.md) — where each package, folder, and area lives.
- [Architecture graph](docs/graph/index.html) — interactive graph of areas, imports, and runtime links.
- [Editor UI and UX](docs/editor.md) — durable interaction, navigation, and accessibility semantics.
- [Testing](docs/testing.md) — test ownership, focused browser groups, and CI policy.
- [Project mutation locking](docs/project-mutation-locking.md) — concurrent write and recovery contract.
- [Safe file publication](docs/safe-file-publication.md) — asset and output publication boundaries.
- [Releasing](docs/releasing.md) — candidate verification, publication, upgrade, and uninstall.
- [Changelog](CHANGELOG.md) — what changed in each release.
- [Contributing](CONTRIBUTING.md) and [Security](SECURITY.md) — contributor workflow, store key
  storage, and private vulnerability reporting.

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE). Contributions are welcome under the same
terms; see [CONTRIBUTING.md](CONTRIBUTING.md).
