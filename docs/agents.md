# Agents

Use the same design, translation and critique guides in three ways. Choose one to start.

| Where you work | What you need |
|---|---|
| [Your own coding agent](#work-with-your-own-agent) | The CLI on your agent's PATH. Add the [skill](#install-the-agent-skill-optional) to start from any folder. |
| [An MCP client](#mcp-clients) | An existing project and a server entry in the client. The server supplies the guides. |
| [The editor's Agent panel](#use-an-agent-in-the-editor) | CLI + Editor and a signed-in Codex or Claude Code CLI. The panel loads the guides itself. |

You handle [store uploads](upload.md). The editor marks its agent runs so the CLI refuses uploads,
and MCP has no upload tool. An agent you start yourself runs with your permissions. Keep store
credentials out of its environment.

## Work with your own agent

Install the [CLI](install.md) and run `screenshots --version` in the terminal your agent uses.
On Windows PowerShell, use `screenshots.cmd` if script execution is disabled. Install the pinned
Chromium once with `screenshots setup` before asking for rendered checks, visual review or PNGs.
Exports can also use Chrome or Edge with `SCREENSHOTS_BROWSER=chrome` or `msedge`. Rendered
checks still need the pinned build.

### Install the agent skill (optional)

After either npm or Homebrew, run this once and select your agents. This works even before you
first run `screenshots`. The [skills CLI](https://github.com/vercel-labs/skills) installs the
[skill](../skills/screenshot-studio/SKILL.md) from GitHub for your user account.

```bash
npx skills add VitaliiDeveloper/Screenshot-Studio --skill screenshot-studio -g
```

For just one repository, run it there with `-p` in place of `-g`. Review the generated files
before committing. The [license](../README.md#license) lets you commit an unmodified copy of the
skill, including to a public repository. To target specific agents, append the flags below. Start a fresh session in
a trusted workspace after installation.

| Client | Install target | Invoke explicitly | Where to check |
|---|---|---|---|
| [Codex](https://developers.openai.com/codex/skills) | `-a codex` | `$screenshot-studio` in the CLI | Open `/skills` in the CLI or find Screenshot Studio with `@` in the desktop app. |
| [Claude Code](https://code.claude.com/docs/en/skills) | `-a claude-code` | `/screenshot-studio` | Type `/` and search for the skill. |
| [Antigravity](https://antigravity.google/docs/skills/) | `-a antigravity` for the IDE, `-a antigravity-cli` for the CLI | `/screenshot-studio` | Check the `/` menu. A remote session needs the skill and CLI in that environment. |
| [Grok Build](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/08-skills.md) | `-a grok` | `/screenshot-studio` | Check `grok inspect` or the `/` menu. Grok skips project skills in untrusted folders. |

All four clients use the same `SKILL.md` and guides. The optional `agents/openai.yaml`
provides Codex with a display name, color, short description, and starter prompt.

To match the installed CLI version exactly, choose the local source for your installation.

```bash
# Global npm on macOS or Linux
npx skills add "$(npm root -g)/@screenshot-studio/cli/runtime/skills/screenshot-studio" -g

# Homebrew on macOS
npx skills add "$(brew --prefix screenshot-studio)/libexec/lib/node_modules/@screenshot-studio/cli/runtime/skills/screenshot-studio" -g
```

```powershell
# Global npm on Windows
npx.cmd skills add "$(npm.cmd root -g)\@screenshot-studio\cli\runtime\skills\screenshot-studio" -g
```

### Try a first request

Open the folder containing your product captures. Tell the agent where the image will appear
and what the viewer should understand. For a store listing, try this brief.

> Create five App Store screenshots in ./screenshot-studio from my captures and logo.
> Lead with the main user benefit. Export the PNGs, then review them as a critic.
> Show me the most important fix before editing again.

One skill covers [design and copy](#make-screenshots-that-sell), read-only critique and
[localization](localization.md). Try “Translate the set into German and Ukrainian and flag any
clipped text.” A visual review needs an agent that can open the exported images. An external
critic follows instructions to leave the project alone. The editor additionally rolls back
project edits during a critic run.

To start without the skill, run `screenshots init --dir ./screenshot-studio` and open that
folder in your agent. Ask it to follow the generated `AGENTS.md` and use the `screenshots` CLI.
`CLAUDE.md` points Claude Code at the same guide. An agent opened at the repository root may
miss a guide nested in a subfolder. Reuse an existing project without running `init` again.

### Follow the Paceway demo

[Watch the 40-second demo](../site/assets/demo.mp4). Unzip the
[editable draft](https://raw.githubusercontent.com/VitaliiDeveloper/Screenshot-Studio/4850ce3e8f3e1c57cda71dc524436adf45a51986/examples/paceway-draft.zip)
into a folder named `Paceway`. The two English layouts already contain the screenshot and artwork.
Use matching versions of the CLI and editor, **0.4.0 or later**. The Paceway and Cove projects
need the bundled Condensed and Serif fonts. Check the version available on npm before installing.

```bash
npm view @screenshot-studio/cli version
npm view @screenshot-studio/editor version
```

If both packages are available at the same supported version, [install the CLI and editor](install.md).
Run `screenshots --version` to confirm which CLI your terminal uses.

<details>
<summary>Testing a build before it reaches npm?</summary>

Use Node.js 22.13+ and pnpm 12.10.1 in the checkout you want to test. Run
`pnpm install --frozen-lockfile`, then [build and install both packages](../CONTRIBUTING.md#build-local-packages).
For the Codex step below, install the skill from the same checkout instead of GitHub.
Run this from the extracted `Paceway` folder, replacing the example path with your checkout.

```bash
npx skills add /path/to/Screenshot-Studio/skills/screenshot-studio -a codex -p
```

</details>

Run `screenshots setup` once for rendered checks. Open a terminal in the folder containing
the extracted `Paceway` directory.

```bash
cd Paceway
screenshots screen list
ss-studio .
```

Open **Agent** with a supported, signed-in agent. The panel loads its guides automatically.
If this is your first time using Codex in the editor, [review the consent prompt](#use-an-agent-in-the-editor)
before you continue. The standalone skill does not require this step.
Ask it to change “Your” to “Hold your” on desktop and mobile. Review both changes, then select
**Keep changes**. On desktop, select **Live pace** and move **Cover crop** to **2×**.

The demo switches to Codex to show a second way to edit the same folder. You can also stay in
the panel and request the translation there. Neither path requires MCP.

To use Codex as shown in the video, open a second terminal in `Paceway`. If you have not
already installed the skill, add it to this project from the default GitHub branch.

```bash
npx skills add VitaliiDeveloper/Screenshot-Studio --skill screenshot-studio -a codex -p
```

Start a fresh Codex session in that folder and send this request.

> `$screenshot-studio` Add German to both web layouts. Translate “Hold your pace.” as
> “Halte dein Tempo.” Keep PACEWAY and the screenshots unchanged.

Switch to **de** in the editor. Check both layouts, then run these commands from `Paceway`.

```bash
screenshots check --render --strict
screenshots export
```

Expect four PNGs under `export/web/`. The demo shortens wait times and condenses the terminal
output. Both the English and German graphics use the original English app screenshot.

### Make a landing page image

The [Paceway walkthrough](../README.md#for-a-web-page) uses one screenshot and one illustration.
[Download the finished project (ZIP, 345 KB)](https://raw.githubusercontent.com/VitaliiDeveloper/Screenshot-Studio/4850ce3e8f3e1c57cda71dc524436adf45a51986/examples/paceway-final.zip)
and choose **Import** → **Project ZIP** → **Import managed copy**. Select **Live pace** on
the desktop canvas and move the crop zoom from 2× to 1× to see what the crop leaves out.
Switch to Web mobile to compare the portrait layout.

To try the same approach on your own product, give your agent a screenshot, an illustration
you can use and a brief like this one.

> Use Screenshot Studio to create a Web desktop and a Web mobile image in ./web-launch.
> Use the supplied running screen and runner illustration. Set the headline to “Hold your pace.”
> Crop the live pace and target range from the screenshot. Keep the numbers in the screenshot
> layer and the headline editable. Put the reading beside the runner on desktop and below the
> illustration on mobile. Check both layouts for clipping and export both PNGs.

**Web** is a destination with preset output sizes. **Web Share** adds a static review gallery
to PNGs from any destination. You can send that gallery for review without publishing a site.

### Use the editor alongside your agent

If the editor is installed, open the same folder in place with `ss-studio ./screenshot-studio`.
Changes appear within a few seconds. A browser import creates a managed copy, so edits to the
original folder won't appear in that copy. If you have unsaved edits, the editor shows
**This project changed outside the editor.** Choosing **Load latest version** discards those
unsaved edits and loads the agent's result.

### Update or remove the skill

```bash
npx skills list -g
npx skills update screenshot-studio -g
npx skills remove screenshot-studio -g
```

Use `-p` for a project install. Update the CLI and the GitHub skill separately.
For a local copy, repeat the install from the updated CLI package. Review the selected agents
before updating or removing a shared copy. Removing the skill leaves the CLI, projects, and
any MCP connection in place.

### Troubleshooting

- **Skill missing** — Check the install scope and client, then start a fresh session. Agents
  can share `.agents/skills`. Check for a second copy or a disabled skill before reinstalling.
- **Agent ignores the skill** — Invoke it explicitly using the table above. Automatic selection
  depends on the client and version. Codex CLI 0.176.0 and later can omit descriptions from the
  initial list the model sees.
- **Command missing** — Compare `screenshots --version` in the agent's terminal and your own.
  Restart the client after changing PATH or give it the absolute executable path.
- **Cannot bind to 127.0.0.1** — The render host needs a local port. Run `screenshots check --render`
  and `screenshots export` in your own terminal from the project folder, then ask the agent to
  review the files in `export/`. The editor's Agent panel renders on the agent's behalf.

## MCP clients

[Register the server in your client](mcp.md#client-configuration) to edit, translate, and export
an existing project. Verify the path with `inspect_project` before editing. The client starts
`screenshots mcp` and can read each guide with `get_guide`. If it supports prompts, try
**Make it sell**, **Write store copy**, **Translate** or **Critique**. For a connection limited
to review, enable [read-only access](mcp.md#optional-read-only-access).

## Use an agent in the editor

The panel supplies the guides automatically, even without an external skill or MCP connection.

The **Agent** item in the editor's tool rail (⌘J) and the **Start with agent** starting point in New
project run an official agent CLI that you installed and signed in to with your own subscription:
Claude Code or Codex on macOS and Linux. On Windows the editor starts only Codex, and only after its
native sandbox passes a check on your computer (Windows 11 24H2 build 26100.9278, 25H2 build
26200.9278, or later); it never starts Claude Code, whose sandbox does not run on native Windows.
[Agent panel on Windows](agents-windows.md) explains why and how to read each panel state. On
any system you can still use [your own agent](#work-with-your-own-agent) with the CLI.

Codex runs at your own risk. OpenAI does not say whether a commercial app may run the Codex CLI on
your ChatGPT plan. Before the first run, pick Codex in the panel, read the warning and choose
**I understand, enable Codex**. Until then **Illustrate with Codex** stays hidden, and so does
**Start with agent** if no other agent is ready. Using Codex on its own with the CLI or the skill
does not need this step.

<img src="images/readme/agent-new-project.png" alt="Screenshot Studio New project dialog with the Start with agent starting point" width="640">

Describe the app, attach app screenshots or a logo, and pick the agent, model, and effort. The agent
creates the first screens on a blank project. Attached images are sent to the agent's provider with
your request.

![Screenshot Studio Agent panel after a run](images/readme/agent-panel.png)

After a run the panel shows the agent's result, the screens it changed with **Go to**, and the
validation checks. **Undo run** restores the project file from the snapshot taken before the run;
**Keep changes** accepts it.

## Make screenshots that sell

1. Open a new chat in the Agent panel. Choose **Make it sell**, attach real captures in order and
   explain who the app helps. If you have illustrations, import them in **Images** and mention them.
2. Leave **Compare concepts first** checked and choose **Compare**. The selected agent uses a
   read-only run to propose two or three directions. Open one to compare their opening headlines,
   visual emphasis and palettes. These are written pitches. No image generation runs here.
   Clear the checkbox before sending to skip the extra agent run.
3. Choose **Captures only**, **Use project images**, [**Illustrate with Codex** or **Generate artwork…**](#optional-artwork).
   Review the resulting brief and attachments, then **Send** to build the set. Reattach the
   originals in a new comparison if you reload the editor before choosing.
4. Review the export at thumbnail size. **Keep changes** or **Undo run**.

### From app screens to store screenshots

Each example pairs three original captures with three store screenshots in the same order.
We picked one complete set per fictional app from three independent runs. Each run
started with [just the screenshots](#start-with-just-screenshots), the default **Make it sell**
request, **Compare concepts first** off and **Illustrate with Codex** on. We applied one round of
critique without editing the request, the artwork or the exported designs by hand.

**Try a set yourself.** Download a project ZIP below. In the [editor](../README.md#with-the-editor),
choose **Import**, select the ZIP and choose **Import managed copy**. Change a headline or move
a crop, then export. The artwork is included, so you can edit without an agent. For the same fonts
and rendering as these examples, use the [same build as the Paceway demo](#follow-the-paceway-demo).

#### Cove · Wind down before bed

The same person winds down, slows her breathing and falls asleep. The session card, breathing cue
and sound controls show exactly what someone can use tonight.

<picture>
  <source media="(max-width: 640px)" srcset="images/readme/cove-mobile.webp">
  <img src="images/readme/cove.webp" alt="Cove's sleep session, breathing exercise and sound mixer paired with three illustrated bedtime scenes using those controls.">
</picture>

[Download the editable Cove project (ZIP, 5.8 MB)](https://raw.githubusercontent.com/VitaliiDeveloper/Screenshot-Studio/3e0b4ff880ff6f02a769be7869ef001ad7404d3c/examples/cove.zip)

#### Paceway · Stay on pace

A runner can see whether they're on target, when to ease off and which kilometre was fastest.
The pace and target, recovery interval and highlighted split all come from the original screens.

<picture>
  <source media="(max-width: 640px)" srcset="images/readme/paceway-mobile.webp">
  <img src="images/readme/paceway.webp" alt="Paceway's live interval, workout plan and kilometre splits paired with a waterfront run that highlights the relevant numbers.">
</picture>

[Download the editable Paceway project (ZIP, 6.0 MB)](https://raw.githubusercontent.com/VitaliiDeveloper/Screenshot-Studio/3e0b4ff880ff6f02a769be7869ef001ad7404d3c/examples/paceway.zip)

#### Folio · Know what’s next

Follow one task from the morning list to a time slot and a focus session. A paper city connects
the three slides while the task name stays visible in the app.

<picture>
  <source media="(max-width: 640px)" srcset="images/readme/folio-mobile.webp">
  <img src="images/readme/folio.webp" alt="Folio's task list, calendar and focus timer paired with a paper city, a train and a quiet room for focused work.">
</picture>

[Download the editable Folio project (ZIP, 6.8 MB)](https://raw.githubusercontent.com/VitaliiDeveloper/Screenshot-Studio/3e0b4ff880ff6f02a769be7869ef001ad7404d3c/examples/folio.zip)

<details>
<summary>See a parcel tracker on both the App Store and Google Play</summary>

The [art-direction guide](../skills/screenshot-studio/references/art-direction.md) asks for one
outcome per slide and a short headline. The agent adds a callout or badge only when it shows something the
capture cannot, and exports and looks at every slide before it reports.

To try this on an editable project, import a copy of the
[parcel tracker](../examples/README.md#parcel-tracker) and select **Original**. Ask the agent
to make the delivery time readable at thumbnail size. Compare its export with **Campaign**.

### A recorded Make it sell run

The following example comes from a separate four-screen project.

![A typical self-made iPhone set, the same captures after Make it sell with Claude Code, and the Google Play set from the same run](images/readme/agent-make-it-sell.png)

The first two rows use the same four iPhone captures. The last row uses the corresponding Android
screens. Here the agent kept the full phones and enlarged the arrival date promised on slide two.
This separate example used a brief, one **Make it sell** run with Claude Code, two critic passes
and three follow-ups.

</details>

### Review the set at thumbnail size

After **Keep changes**, choose **Run critic**. The [critic](../skills/screenshot-studio/references/critic.md)
checks which part of the interface stands out first on each thumbnail, then checks the label,
unit or comparison in the full export. In [another Paceway draft](../README.md#make-screenshots-that-sell),
the countdown drew attention away from the runner's pace. Reframing the original capture kept
both the pace and its target legible without rewriting the headline.

The review is read-only. Choose **Apply findings**, remove any suggestions you want to skip and
send the request. Check the revised thumbnails before keeping the edit. If a promised result
is missing from the capture, supply a screen that shows it or narrow the claim.

A new set is still a guess until store traffic confirms it. The agent never starts a store test: it
hands you a plan for App Store product page optimization or a Google Play store listing experiment,
with the live listing as the control, and promises no lift. Your own agent reads the same guides
through the [agent skill](#install-the-agent-skill-optional), and an MCP client through the
`get_guide` tool.

## Optional artwork

### Start with just screenshots

[Enable Codex](#use-an-agent-in-the-editor) once, then use **Illustrate with Codex** on a pitch that
proposes artwork. Even if Claude Code proposed the
pitch, this selects Codex for the whole edit. For a direct run, pick Codex, attach the screenshots
in order, choose **Make it sell**, clear **Compare concepts first** and check **Illustrate with Codex**.
Press **Send**. This uses the signed-in Codex CLI and its usage limits. No OpenAI API key is needed.

With the unchanged **Make it sell** request and attached screenshots, the editor randomly picks
one of six visual directions from the bundled guide for that illustrated edit. Each combines a
story, illustration technique and opening layout. Independent runs can repeat a direction.
Choose a pitch or write your own brief to control the direction. Feedback keeps the current idea.

Codex sees your attachments and can use its built-in image tool. The editor asks it to create
up to three related illustrations, import them with the CLI and keep your captures, text and
artwork on separate layers. The count is guidance to the agent. Review the result as a set.
Undo restores the project document and leaves imported files in the library. Image generation
is off for ordinary edits, comparisons and reviews. If the tool is unavailable, check your CLI
and account access. The editor never switches to a paid API request automatically.

### Preview one image with the OpenAI API

Open **Images → Generate artwork…** or choose it from a concept. Edit the prompt to describe one
illustration without text, devices or UI. You can always **Copy prompt** and import your own PNG,
JPEG or WebP. The editor, agent and export work without an image provider.

To enable paid generation, set `SCREENSHOT_STUDIO_OPENAI_API_KEY` in the environment of the
local editor server before launching it. Keep the key out of project files, prompts and source
control. The editor ignores a general `OPENAI_API_KEY`. OpenAI API billing is separate from
ChatGPT and coding agent subscriptions.

- Choose a quality for `gpt-image-2.6-flare` and check the estimated output price. Prompt and
  optional reference costs are extra. Prices can change. Check the
  [OpenAI calculator](https://developers.openai.com/api/docs/guides/image-generation#calculating-costs).
- Optionally select one project image (up to 10 MB) to guide the next pose. The editor sends the
  prompt and only the reference you select to OpenAI when you confirm and press **Generate 1 image**.
  Stopping the wait or discarding a result does not cancel billing.
- Review the 1024 × 1024 PNG. **Discard** drops the preview. **Save artwork** imports it to the
  project library. **Save & reuse** also selects it as the reference for the next prompt. Review
  each scene for consistency. Every new generation needs separate confirmation.
- From a concept, **Back to brief** returns to the composer. From **Images**, choose **Insert as
  image** to place a saved illustration yourself. Keep the capture, type and artwork on separate
  editable layers. Saved images are ordinary project files and survive **Undo run**.
