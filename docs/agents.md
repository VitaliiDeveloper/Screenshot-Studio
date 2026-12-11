# Agents

Screenshot Studio works with a coding agent in three ways. An agent the editor starts cannot run
`screenshots upload`, and the MCP server has no upload tool. Your own agent follows the project's
`AGENTS.md`, which tells it to edit through the `screenshots` CLI and leave uploads to you
([Upload to a store](upload.md)).

| Way | What runs the agent | Works on |
|---|---|---|
| [Your own agent](#work-with-your-own-agent) | You start Claude Code, Codex, Cursor, or another agent in the project folder | macOS, Linux, Windows |
| [MCP client](#mcp-clients) | Your MCP client calls `screenshots mcp` | macOS, Linux, Windows |
| [Agent panel in the editor](#use-an-agent-in-the-editor) | The editor starts Claude Code or Codex that you installed and signed in to | macOS and Linux; Codex only on Windows ([why](agents-windows.md)) |

[Make screenshots that sell](#make-screenshots-that-sell) describes the art-direction and critic
guides behind the editor's **Make it sell**, which your own agent and MCP clients can use too.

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

The agent edits the project without the Chromium download, but its exports need the download or an
installed Chrome or Edge. The art-direction and critic guides have the agent export every slide and
look at the PNGs, so run `screenshots setup` before you ask for that work. To export with Chrome
instead, start the agent with `SCREENSHOTS_BROWSER=chrome` (or `msedge`) in its environment;
`check --render` still needs the download.

### Install the agent skill (optional)

The project's `AGENTS.md` is enough once a project exists. The
[agent skill](../skills/screenshot-studio/SKILL.md) also lets an agent start a new project from any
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
[`skills/screenshot-studio`](../skills/screenshot-studio) from this repository into the skills folder
the agent's documentation names. The skill runs the installed `screenshots` CLI and needs nothing
else; reinstall it after upgrading the CLI.

## MCP clients

An MCP client (Claude Code, Claude Desktop, Cursor, VS Code, and others) can instead use the
project through `screenshots mcp`, which offers the same validated, locked edits, checks, and exports
as tools, and no upload. For example, for Claude Code:

```bash
claude mcp add screenshot-studio -- npx -y @screenshot-studio/cli mcp --project ./my-app-screenshots
```

[MCP server](mcp.md) has the configuration for each client, including Windows, the tool list, and
the starter prompts (Make it sell, Write store copy, Translate, Critique) the client can offer in its
prompt menu.

## Use an agent in the editor

The **Agent** item in the editor's tool rail (⌘J) and the **Start with agent** starting point in New
project run an official agent CLI that you installed and signed in to with your own subscription:
Claude Code or Codex on macOS and Linux. On Windows the editor starts only Codex, and only after its
native sandbox passes a check on your computer (Windows 11 24H2 build 26100.9278, 25H2 build
26200.9278, or later); it never starts Claude Code, whose sandbox does not run on native Windows.
[Agent panel on Windows](agents-windows.md) explains why and how to read each panel state. On
any system you can still use [your own agent](#work-with-your-own-agent) with the CLI.

<img src="images/readme/agent-new-project.png" alt="Screenshot Studio New project dialog with the Start with agent starting point" width="640">

Describe the app, attach app screenshots or a logo, and pick the agent, model, and effort. The agent
creates the first screens on a blank project. Attached images are sent to the agent's provider with
your request.

![Screenshot Studio Agent panel after a run](images/readme/agent-panel.png)

After a run the panel shows the agent's result, the screens it changed with **Go to**, and the
validation checks. **Undo run** restores the project file from the snapshot taken before the run;
**Keep changes** accepts it.

## Make screenshots that sell

Choose **Make it sell** among the Agent panel's suggestions, or ask your own agent for store copy.
The agent follows the skill's [art-direction guide](../skills/screenshot-studio/references/art-direction.md):
it first writes an art brief from your app's own icon, captures, and brief, then the story, giving
each slide one headline of 2–6 words that says what changes for the user rather than naming a
feature. It leads with the main outcome (or with the pain the app fixes), shows each promise in a
capture or asks you for the missing one, adds a callout or badge only when it shows something the
capture cannot, and exports and looks at every slide before it reports.

![A typical self-made iPhone set, the same captures after Make it sell with Claude Code, and the Google Play set from the same run](images/readme/agent-make-it-sell.png)

A demo project for a fictional parcel tracker, with four iPhone captures, the same four screens
from its Android app, and a short brief. The top row is how many apps ship their first set: the
same framed phone on every slide, a caption that names the feature, and a stock gradient. The
other two rows come from one **Make it sell** run with Claude Code on Opus 5.5 in the editor,
followed by two critic passes whose findings it applied and three short follow-ups (7 December 2026): the App
Store set at iPhone 6.3", and the Google Play set built from the Android captures. It wrote
headlines that say what changes for the user and highlighted the outcome in each one, using a mint
taken from the app's own Delivered status. It also enlarged the arrival date that slide 2 promises.
Both sets show each whole screen in its own platform's phone frame.

After a run, **Run critic** starts a read-only review against the
[critic rubric](../skills/screenshot-studio/references/critic.md). It flags headlines that only name a
feature or that their capture does not prove, and decoration that adds nothing. It reads the
headlines alone in order to check that they make one argument, and names the one change most worth
testing in the store. Nothing changes until you choose which findings to apply.

A new set is still a guess until store traffic confirms it. The agent never starts a store test: it
hands you a plan for App Store product page optimization or a Google Play store listing experiment,
with the live listing as the control, and promises no lift. Your own agent reads the same guides
through the [agent skill](#install-the-agent-skill-optional), and an MCP client through the
`get_guide` tool.
