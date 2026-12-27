# Screenshot Studio
<picture>
  <source media="(max-width: 640px)" srcset="docs/images/readme/before-after-mobile.webp">
  <img src="docs/images/readme/before-after.webp" alt="The original sleep, running and planning screens beside their store covers. The covers highlight a bedtime session, a runner's pace and the next task.">
</picture>

Edit the headline, artwork, and app screen separately.
[Try Cove, Paceway, or Folio](docs/agents.md#from-app-screens-to-store-screenshots) ·
[See why the pace screen changed](#make-screenshots-that-sell)

A code-first, open-source editor for creating App Store, Google Play, and Microsoft Store marketing
screenshots visually, from the CLI, or together with an AI coding agent.

![Import a project, change a headline in the editor, and export five PNGs at exact store sizes](docs/images/readme/demo.gif)

**For app developers and small teams** who want store screenshots they can keep in git, re-export at
exact store sizes after every release, and edit by hand, by script, or with a coding agent.

- Design in a visual editor; the PNG you export is the image you saw in the preview.
- Keep the whole campaign (layouts, locales, sizes, copy) in one JSON file you can review in a pull
  request.
- Export every size and language the project defines in one command, locally or in CI.
- No account, cloud service, or AI provider required.

Ask questions and share ideas in
[Discussions](https://github.com/VitaliiDeveloper/Screenshot-Studio/discussions); report bugs in
[Issues](https://github.com/VitaliiDeveloper/Screenshot-Studio/issues/new/choose).

## Quick start

You need Node.js 22.13 or later on macOS, Linux, or Windows. Screenshot Studio is two npm packages:

- **`@screenshot-studio/cli`** gives you the `screenshots` command. It creates, checks, and exports
  projects. `ss-studio` is the same command under a shorter name.
- **`@screenshot-studio/editor`** is the visual editor. It runs on your computer and opens in your
  browser. It needs the CLI.

Choose how to work. All three use the same project folder.

| Start here | Install | How you work |
|---|---|---|
| [Visual editor](#with-the-editor) | CLI + Editor | Design on the canvas or use the built-in Agent panel with Codex or Claude Code. |
| [Your AI agent](#with-your-own-agent) | CLI + optional skill | Use Codex, Claude Code, Antigravity, or Grok Build to design, review, and translate screenshots. |
| [CLI and automation](#cli-only) | CLI | Run commands locally or in CI. PNGs go to the project's `export/` folder. |

### With the editor

```bash
npm install --global @screenshot-studio/cli @screenshot-studio/editor
ss-studio
```

1. `ss-studio` starts the editor at `http://localhost:4747` and opens it in your browser.
2. Choose **New project** and pick a starter, or **Import** a project you already have.
3. Put your app's screenshots into the device frames and edit the text on the canvas.
4. Choose **Export**. You get a ZIP with one PNG per screen, size, and language, at the exact store
   size.

PNGs are drawn by a pinned Chromium (about 300 MB, downloaded once), so every machine gets the same
pixels. `ss-studio` offers the download when it is missing. You can edit without it, but you can't
export.

New projects live in the editor's library. To keep a project in your app's repository instead, run
`ss-studio .` there: it offers to create the project in a `screenshot-studio` folder. Stop the
editor with Ctrl+C in its terminal.

![Screenshot Studio connected multi-artboard editor](docs/images/readme/editor-overview.png)

### With your own agent

Install the CLI once. If you already installed the editor and CLI through npm or Homebrew,
skip the first line. The second line installs one skill for the agents you select.

```bash
npm install --global @screenshot-studio/cli
npx skills add VitaliiDeveloper/Screenshot-Studio --skill screenshot-studio -g
```

Run `screenshots setup` once for rendered checks and PNGs. Open your agent in the folder with
your app captures and try “Create an App Store screenshot set in ./screenshot-studio, export it
and review the PNGs as a critic.” The editor's own Agent panel already has the guides.

In the panel, **Make it sell** lets you compare two or three creative directions before editing.
Have only screenshots? Select **Illustrate with Codex** to generate original art and build the set
in one edit using your signed-in Codex CLI. You can also use captures alone, supply illustrations
or [preview one image through the optional API](docs/agents.md#optional-artwork).

[Agent setup and examples](docs/agents.md) · [Connect an MCP client instead](docs/mcp.md)

### CLI only

No window opens: every step is a command, so a script, CI, or a coding agent can run it.

```bash
npm install --global @screenshot-studio/cli
screenshots init --dir my-screenshots      # a project folder with one empty screen
cd my-screenshots
screenshots template add iphone-starter --built-in --locale en   # a screen with a headline and a phone frame
screenshots screen rm hero                 # remove the empty screen
screenshots check                          # list problems; exits 1 on a blocker
screenshots export                         # PNGs go to export/
```

- **What `init` makes:** `app-store-screenshots.json` holds the whole project as plain JSON you can
  commit. It also writes an `AGENTS.md`, so a coding agent opened in this folder knows how to work
  on the project ([Agents](docs/agents.md), [MCP server](docs/mcp.md)).
- **Your own screenshots and copy:** `screenshots element list` shows the ids of the text and the
  frame, and `element text` and `element media` change them
  ([Common workflow](packages/cli/README.md#common-workflow)). With the editor installed,
  `ss-studio .` opens the folder in it.
- **The browser that draws PNGs:** in a terminal, the first `export` asks to download the pinned Chromium (about
  300 MB, once); `screenshots setup` gets it up front. To skip the download, export with the Chrome
  or Edge you already have: `screenshots export --browser chrome` or `--browser msedge`.

Homebrew, `npx`, export-only installs, and what runs on each system are in
[Install and platforms](docs/install.md). To work on Screenshot Studio itself, see
[Contributing](CONTRIBUTING.md).

## Features

| | What you get | Read more |
|---|---|---|
| **Visual editor** | Focus and Overview modes, connected panorama canvases, groups, snapping, inline text, undo, and an **Issues** list with Go to and Fix. | [Screens below](#what-it-looks-like) |
| **One project file** | `app-store-screenshots.json`, a strict schema v1 document, holds layouts, locales, screens, fonts, and the store sizes each screen exports to. | [Project format](docs/project-format.md) |
| **Exact export** | Editor previews, CLI exports, and store bundles draw through one browser renderer, so each PNG matches the preview at the exact store size. | [CLI reference](packages/cli/README.md) |
| **Device frames** | Brand-neutral phone, tablet, and browser frames, or your own bezel artwork. | [Device frames](docs/device-frames.md) |
| **Capture** | Screenshots straight from an iOS Simulator (macOS) or an Android device, re-captured in place later. | [Capture](docs/capture.md) |
| **Languages** | Per-locale screens, right-to-left layouts, and translation jobs that report text that does not fit. | [Localization](docs/localization.md) |
| **Scripts and fonts** | Five offline families, with serif, condensed and rounded Latin headlines. Bundled Cyrillic, Greek, Arabic and Hebrew coverage. Register a Noto font once for CJK. | [Typography](docs/typography.md) |
| **Packs** | Design packs that restyle screens and screen packs that add finished ones, including panoramas. | [Design packs and screen packs](docs/packs.md) |
| **Agents** | Your own coding agent through the CLI, any MCP client, or Claude Code and Codex in the editor's Agent panel. | [Agents](docs/agents.md), [MCP server](docs/mcp.md) |
| **Store upload** | Human-only uploads to App Store Connect, Google Play, and the Microsoft Store, or a fastlane-ready export. | [Upload to a store](docs/upload.md) |
| **CI** | A GitHub Action fails a pull request on check blockers and exports the set, and can show changed screens side by side in a review artifact. | [In CI](docs/ci.md) |

How it compares with fastlane frameit, Figma templates, hosted generators, and agent-based
generators: [Comparison](docs/comparison.md).

### What it looks like

The screenshots use the bundled [`connected-launch`](examples/README.md) example: one connected
campaign across App Store iPhone, Google Play phone, and Web desktop.

<details>
<summary><strong>Project library, recent projects, inspector, sizes, and export</strong></summary>

Start with a guided project or import an existing folder, project ZIP, or JSON document.

![Screenshot Studio project launcher](docs/images/readme/project-launcher.png)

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

## Make screenshots that sell
If a screenshot says **Stay on pace**, can a runner tell at a glance whether they're on target?
In this draft, the biggest number is the time left in the interval. The review brought the actual
pace **4:52/km** and its target range **4:45–5:00/km** into focus.

![Paceway's original screen, a draft dominated by the 1:15 countdown, and a revised cover showing pace and target with the same headline and shoe illustration.](docs/images/readme/critic-paceway.webp)

Choose **Make it sell** in the editor's Agent panel, or ask your own agent. The agent writes an art
brief from your app's icon, captures, and brief, then gives each slide one headline that says what
changes for the user and shows that promise in a capture, or asks you for the missing one. **Run critic** reviews the set, and nothing
changes until you choose which findings to apply.

![A typical self-made iPhone set, the same captures after Make it sell with Claude Code, and the Google Play set from the same run](docs/images/readme/agent-make-it-sell.png)

Top row: a typical self-made iPhone set. Below it: one **Make it sell** run with Claude Code on
Opus 5.5, two critic passes, and three short follow-ups, for the App Store and Google Play.
[How it works and what the critic checks](docs/agents.md#make-screenshots-that-sell).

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

One JSON document holds the project, [`store-specs.json`](store-specs.json) holds the store sizes,
and the editor and the CLI draw through the same renderer. Destinations, device families, export
sizes, and frames are separate concepts: [Project format](docs/project-format.md).

## Documentation

| I want to… | Read |
|---|---|
| Install, upgrade, or check what runs on my system | [Install and platforms](docs/install.md) |
| Look up a command or an export rule | [CLI reference](packages/cli/README.md) |
| Understand the project file and its concepts | [Project format](docs/project-format.md) |
| Frame screenshots or bring my own bezel | [Device frames](docs/device-frames.md) |
| Capture from a Simulator or an Android device | [Capture](docs/capture.md) |
| Translate and check that text fits | [Localization](docs/localization.md), [Typography](docs/typography.md) |
| Restyle screens or add finished ones | [Design packs and screen packs](docs/packs.md) |
| Evaluate an agent on 30 tasks | [Agent evaluations](evals/README.md) |
| Work with a coding agent | [Agents](docs/agents.md), [MCP server](docs/mcp.md), [Agent panel on Windows](docs/agents-windows.md) |
| Publish to a store | [Upload to a store](docs/upload.md), [Microsoft Store upload](docs/microsoft-store-upload.md) |
| Check and export in CI | [In CI](docs/ci.md) |
| Compare with other tools | [Comparison](docs/comparison.md) |
| See what changed in a release | [Changelog](CHANGELOG.md) |

Working on Screenshot Studio itself:

| I want to… | Read |
|---|---|
| Set up a clone, run from source, and run tests | [Contributing](CONTRIBUTING.md) |
| Find where code for an area lives | [Architecture map](docs/architecture-map.md), [architecture graph](docs/graph/index.html) |
| Understand the model, sessions, rendering, and export | [Architecture](docs/architecture.md) |
| Change editor interaction or accessibility | [Editor UI and UX](docs/editor.md) |
| Pick the right tests | [Testing](docs/testing.md) |
| Change concurrent writes or file publication | [Project mutation locking](docs/project-mutation-locking.md), [Safe file publication](docs/safe-file-publication.md) |
| Prepare a release | [Releasing](docs/releasing.md) |
| Report a vulnerability or read how store keys are stored | [Security](SECURITY.md) |

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE). Contributions are welcome under the same
terms; see [CONTRIBUTING.md](CONTRIBUTING.md).
