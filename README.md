# Screenshot Studio

**From product screenshots to marketing visuals.**

Ask your AI agent to turn app captures into product marketing screenshots for store listings
or the web. It drafts headlines and layouts in Screenshot Studio, a source-available editor.
Refine the same project on the canvas and export exact-size PNGs locally. You can also start
in the editor without an agent.

**Free for individuals and companies of up to 3 people** working on their own apps, including
paid apps. Larger companies and client work require a [paid business license](#license).

[Start with your agent](#with-your-own-agent) · [Open the editor](#with-the-editor) · [Automate with the CLI](#cli-only)

<a href="site/assets/demo.mp4">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="site/assets/demo-poster.webp">
    <img src="docs/images/readme/demo.gif" alt="Open the Paceway draft from the CLI, edit both headlines in chat, crop the pace, add German with the Codex skill and export four PNGs.">
  </picture>
</a>

**[Watch with sound (40 sec, MP4)](site/assets/demo.mp4)** ·
[Get the source images](https://raw.githubusercontent.com/VitaliiDeveloper/Screenshot-Studio/4850ce3e8f3e1c57cda71dc524436adf45a51986/examples/paceway-inputs.zip) ·
[Open the editable draft](https://raw.githubusercontent.com/VitaliiDeveloper/Screenshot-Studio/4850ce3e8f3e1c57cda71dc524436adf45a51986/examples/paceway-draft.zip) ·
[Get the finished project](https://raw.githubusercontent.com/VitaliiDeveloper/Screenshot-Studio/4850ce3e8f3e1c57cda71dc524436adf45a51986/examples/paceway-final.zip)

[Follow the CLI and chat steps](docs/agents.md#follow-the-paceway-demo) ·
[Install the agent skill](docs/agents.md#install-the-agent-skill-optional)

The demo projects use fonts bundled with Screenshot Studio **0.4.0 or later**.
[Check your installation or try a source build](docs/agents.md#follow-the-paceway-demo).

## For a web page

Paceway’s run screen shows a timer, distance, heart rate and pace. We cropped the **4:52/km**
reading and its target range from that screenshot. The desktop layout puts them beside the
runner. On mobile they sit below the illustration.

<details>
<summary>Compare the original screenshot with both English layouts</summary>

<picture>
  <source media="(max-width: 640px)" srcset="docs/images/readme/web-overview-mobile.webp">
  <img src="docs/images/readme/web-overview.webp" alt="The run screen and two web layouts. Both pair Hold your pace with the original 4:52/km reading and its 4:45–5:00/km target.">
</picture>

</details>

To follow along without an agent, choose **Import → Project ZIP** and open the editable draft.
Change **Your** to **Hold your** on both layouts. On desktop, select **Live pace** and set the
crop zoom to **2×**. Add German in **Locales**, translate the headlines, then export both
sizes and languages as one PNG bundle.

[Make it with your own capture](docs/agents.md#make-a-landing-page-image) ·
[Translate a larger set](docs/localization.md)

## For an app store listing

<picture>
  <source media="(max-width: 640px)" srcset="docs/images/readme/before-after-mobile.webp">
  <img src="docs/images/readme/before-after.webp" alt="The original sleep, running and planning screens beside their store covers. The covers highlight a bedtime session, a runner's pace and the next task.">
</picture>

[Try Cove, Paceway, or Folio](docs/agents.md#from-app-screens-to-store-screenshots) ·
[See why the pace screen changed](#make-screenshots-that-sell)

Use a sequence to show what someone can do with your app. [Explore three editable examples](examples/README.md).

<picture>
  <source media="(max-width: 640px)" srcset="docs/images/readme/pasta-night-mobile.webp">
  <img src="docs/images/readme/pasta-night.webp" alt="The same three recipe screens before and after editing. A tomato chef introduces a 20-minute pasta dish, a change from two servings to four, and a sauce timer.">
</picture>

**“Recipe details” becomes “Pasta in 20 minutes.”** Same three captures, same tomato chef
from the app’s cooking tips. [Open Pasta Night](examples/README.md#pasta-night) to edit the
headline, illustration, and phone separately.

<details>
<summary><strong>Budget planner</strong> · Show what the numbers mean</summary>

<picture>
  <source media="(max-width: 640px)" srcset="docs/images/readme/budget-planner-mobile.webp">
  <img src="docs/images/readme/budget-planner.webp" alt="The same three budget screens before and after editing. A wallet, café breakfast, and Lisbon tram illustrate $472 left for June, $63 less spent on dining, and 84% of a trip funded.">
</picture>

“Savings goals” becomes “Can I afford Lisbon yet?” [Open the budget example](examples/README.md#budget-planner)
to pair a question with a figure from the screen.

</details>

<details>
<summary><strong>Parcel tracker</strong> · Zoom in on the delivery window</summary>

<picture>
  <source media="(max-width: 640px)" srcset="docs/images/readme/parcel-before-after.webp">
  <img src="docs/images/readme/parcel-showcase.webp" alt="The same three iPhone screens before and after editing. The new slides highlight three stops remaining, a 4:00–4:30 PM delivery window, and shipping rates of $6.40 and $12.80.">
</picture>

“Package tracking” becomes “Know when to be home.” [Open the parcel tracker](examples/README.md#parcel-tracker)
to adjust the enlarged alert, delivery window, and prices. Each is a crop of the screen inside the phone.

</details>

<details>
<summary><strong>Watch us edit and export the parcel tracker in 14 seconds</strong></summary>

![A headline changes from Real-time notifications to Your parcel is 3 stops away. The editor highlights the last three words and exports three iPhone and three Android PNGs.](docs/images/readme/parcel-walkthrough.webp)

[Open the video (MP4)](docs/images/readme/parcel-tracker.mp4)

</details>

**Reuse the project for the [next release](examples/README.md#try-a-release-update).**
A marketer can brief an agent, a designer can fine-tune the layout, and a developer can export
every configured size and language in CI. Keep the JSON file and assets together in Git to
review changes and restore earlier versions. The editor and CLI also work without an AI provider.

## Quick start

You need Node.js 22.13 or later on macOS, Linux, or Windows. Screenshot Studio is two npm packages:

- **`@screenshot-studio/cli`** gives you the `screenshots` command. It creates, checks, and exports
  projects. `ss-studio` is the same command under a shorter name.
- **`@screenshot-studio/editor`** is the visual editor. It runs on your computer and opens in your
  browser. It needs the CLI.

Choose how to work. All three use the same project folder.

| Start here | Install | How you work |
|---|---|---|
| [Your AI agent](#with-your-own-agent) | CLI + optional skill | Use Codex, Claude Code, Antigravity, or Grok Build to design, review, and translate screenshots. |
| [Visual editor](#with-the-editor) | CLI + Editor | Design on the canvas or use the built-in Agent panel with Codex or Claude Code. |
| [CLI and automation](#cli-only) | CLI | Run commands locally or in CI. PNGs go to the project's `export/` folder. |

### With your own agent

Install the CLI and add the Screenshot Studio skill to your agent. Skip the first command
if you already installed the CLI through npm or Homebrew.

```bash
npm install --global @screenshot-studio/cli
npx skills add VitaliiDeveloper/Screenshot-Studio --skill screenshot-studio -g
```

Run `screenshots setup` once for rendered checks and PNGs. Open your agent in the folder with
your captures. In Codex, use `$screenshot-studio`. In Claude Code, use `/screenshot-studio`.
The skill uses the CLI directly. The editor’s Agent panel already includes the guides. Neither
requires an MCP connection.

> Use Screenshot Studio to create a Web desktop image in ./screenshot-studio for our project
> management landing page. Use the board screenshot to show which tasks are overdue.
> Keep the headline editable. Export the PNG and check that the due dates are readable.

For a store listing, try [this five-screen brief](docs/agents.md#try-a-first-request).

In the [visual editor](#with-the-editor), **Make it sell** offers a comparison of two or three creative directions
when the selected agent supports [read-only comparison](docs/agents.md#make-screenshots-that-sell).
Have only screenshots? Select **Illustrate with Codex** to generate original art and build the set
in one edit using your signed-in Codex CLI. You can also use captures alone, supply illustrations
or [preview one image through the optional API](docs/agents.md#optional-artwork).

[Agent setup and examples](docs/agents.md) · [Connect an MCP client instead](docs/mcp.md)

### With the editor

```bash
npm install --global @screenshot-studio/cli @screenshot-studio/editor
ss-studio
```

1. `ss-studio` starts the editor at `http://localhost:4747` and opens it in your browser.
2. Choose **New project** and pick a starter, or **Import** a project you already have.
3. Drop your captures into the device or browser frames and edit the text on the canvas.
4. Choose **Export** and select **PNG bundle**. The ZIP contains one PNG per selected screen,
   size and language. **Web Share** adds a static review gallery to the same images.

The editor exports PNGs with a pinned Chromium build (about 300 MB). `ss-studio` offers the
download when needed. You can edit before installing Chromium.

New projects live in the editor's library. To keep a project in your app's repository instead, run
`ss-studio .` there: it offers to create the project in a `screenshot-studio` folder. Stop the
editor with Ctrl+C in its terminal.

![Three connected iPhone slides in the editor. The enlarged delivery alert is selected, with its source image and crop controls on the right.](docs/images/readme/parcel-editor.webp)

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

- **For Web:** replace `iphone-starter` with `web-desktop-starter` or `web-mobile-starter`
  for a browser frame and an editable headline.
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
[Install and platforms](docs/install.md).

## Run from source

With Node.js 22.13+ and pnpm 12.10.1 installed, run the command for your system from the
repository root. The script installs dependencies and Chromium as needed, then starts the editor.

| Platform and shell | Command |
|---|---|
| macOS or Linux | `./run.sh` |
| Windows (PowerShell 5.1 or 7) | `.\run.ps1` |
| Windows (WSL, Bash) | `./run.sh` |

If you use WSL, install Node.js and pnpm inside your Linux distribution.

Open [http://localhost:3000](http://localhost:3000). For setup and update instructions, see
[Contributing](CONTRIBUTING.md#set-up-the-repository).

## Features

Choose **App Store**, **Google Play**, **Microsoft Store** or **Web** as a destination.
The visual editor, CLI and MCP tools work on the same local project. No Screenshot Studio
account or cloud service is required.

| | What you get | Read more |
|---|---|---|
| **Visual editor** | Focus and Overview modes, connected panorama canvases, groups, snapping, inline text, undo, and an **Issues** list with Go to and Fix. | [Screens below](#what-it-looks-like) |
| **One project file** | `app-store-screenshots.json`, a strict schema v1 document, holds layouts, locales, screens, fonts, and the export sizes for each screen. | [Project format](docs/project-format.md) |
| **Exact export** | The editor and CLI use one browser renderer to produce PNGs at the selected pixel dimensions. | [CLI reference](packages/cli/README.md) |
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

Open the [Paceway Web project](#for-a-web-page) to try a crop, or the
[parcel tracker](examples/README.md#parcel-tracker) to edit a device frame on a connected canvas.

<details>
<summary><strong>Crop, project library, device frame, sizes, and export</strong></summary>

Select **Live pace** in Paceway. Adjust the crop while keeping the target range visible.

![The live pace crop at 2× in the editor, with its source and zoom control in the inspector.](docs/images/readme/editor-overview.png)

Start with a guided project or import an existing folder, project ZIP, or JSON document.

![Screenshot Studio project launcher](docs/images/readme/project-launcher.png)

Return to recent projects without moving or rewriting their source files.

![Screenshot Studio recent projects](docs/images/readme/recent-projects.png)

In the parcel tracker, select **Delivery alert** to adjust the phone frame and its screenshot.

![Screenshot Studio device frame inspector](docs/images/readme/device-frame-inspector.png)

In Paceway, switch from Web desktop to mobile in the sizes bar. The portrait layout has its own
headline position and screenshot crop.

![Paceway portrait layout selected in the editor at 390 × 844](docs/images/readme/screen-variants.png)

Export the checked destinations, sizes, and locales as one PNG bundle, with a preview of its paths.

<img src="docs/images/readme/export-dialog.png" alt="The export dialog lists two PNGs, one for desktop and one for mobile." width="560">

</details>

## Make screenshots that sell
If a screenshot says **Stay on pace**, can a runner tell at a glance whether they're on target?
In this draft, the biggest number is the time left in the interval. The review brought the actual
pace **4:52/km** and its target range **4:45–5:00/km** into focus.

![Paceway's original screen, a draft dominated by the 1:15 countdown, and a revised cover showing pace and target with the same headline and shoe illustration.](docs/images/readme/critic-paceway.webp)

“Package tracking” tells shoppers the name of a feature. “Know when to be home” gives them a reason
to use it. The [parcel tracker example](examples/README.md#parcel-tracker) pairs that headline
with a close-up of the delivery window.

Choose **Make it sell** in the editor's Agent panel or ask your own agent to match each headline
to evidence in your captures. **Run critic** checks the exported set. You choose which findings
to apply.

[See a recorded agent run and the critic's review process](docs/agents.md#make-screenshots-that-sell).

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

One JSON document holds the project, [`store-specs.json`](store-specs.json) lists the export sizes,
and the editor and the CLI draw through the same renderer. Destinations, device families, export
sizes, and frames are separate concepts: [Project format](docs/project-format.md).

## Documentation

Ask questions and share ideas in [Discussions](https://github.com/VitaliiDeveloper/Screenshot-Studio/discussions)
or report bugs in [Issues](https://github.com/VitaliiDeveloper/Screenshot-Studio/issues/new/choose).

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

The [Screenshot Studio Community License 1.0](LICENSE) covers this version.

| How you use Screenshot Studio | What you need |
|---|---|
| You make screenshots for your own projects as an individual, a sole proprietor, or a company or team of up to 3 people, including apps you sell | Free use |
| Your company, team or organization has 4 or more people, or you work for a client, even as a freelancer | A paid business license before use |
| You want to redistribute, embed or resell the software, reuse its code in another product or offer it as a service | Separate written permission, even with a business license |

Count all current owners, employees, contractors and members of the whole company and its
affiliates, including people who never open Screenshot Studio. A larger company can ask for a
free trial by email.

You can publish and sell the images you create under your license. Running the CLI in your
own CI follows the same rules as working in the editor. You may commit an unmodified copy of the
[agent skill](docs/agents.md) to your project's repository, including a public one.

For a quote, email [lavreniuk.vitalii@gmail.com](mailto:lavreniuk.vitalii@gmail.com)
with your intended use, company size and number of users. See [CONTRIBUTING.md](CONTRIBUTING.md) to submit changes.

Earlier copies distributed under Apache-2.0, including the published
[v0.3.1 release](https://github.com/VitaliiDeveloper/Screenshot-Studio/blob/v0.3.1/LICENSE),
keep their original permissions. Third-party materials retain their own terms. See [NOTICE](NOTICE).
The demo video includes “Sweet Like Sugar” by Golden Palms (feat. Brandi Rose).
The project license does not cover the music.
