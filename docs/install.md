# Install and platforms

Screenshot Studio needs Node.js 22.13+ on macOS, Linux, or Windows. The
[quick start](../README.md#quick-start) installs the CLI and the editor with npm; this page covers
the other ways to install, what runs on each system, and how to upgrade or remove it.

Check the license shipped with the version you install. Under the [Community License](../LICENSE),
individuals and companies of up to 3 people can work on their own projects for free. Larger
companies and anyone doing client work need a [paid business license](../README.md#license) before use.

```bash
npm install --global @screenshot-studio/cli @screenshot-studio/editor
ss-studio
```

## Other ways to install

- **CLI only (terminal, CI, agents):** `npm install --global @screenshot-studio/cli`. Every command
  except the editor works without `@screenshot-studio/editor`.
- **Homebrew (macOS):** `brew install vitaliideveloper/tap/screenshot-studio` replaces the
  `npm install` line.
- **No global install:** `npx -p @screenshot-studio/cli -p @screenshot-studio/editor screenshots`
  starts the editor, and any command works with `npx @screenshot-studio/cli` in place of
  `screenshots`, for example `npx @screenshot-studio/cli export --browser chrome`.
- **Skip the 300 MB download:** `screenshots export --browser chrome` or `--browser msedge` exports
  with a browser you already have. `check --render`, `translate import --render`, and export from
  the editor still need the download, which stays the default because only it makes exports
  reproducible ([details](../packages/cli/README.md#browsers-and-the-chromium-download)).

To work on Screenshot Studio itself from a clone, see [Contributing](../CONTRIBUTING.md).

## After installation

Run `screenshots --version` to check your install. Both names, `screenshots` and `ss-studio`,
start the editor without arguments. With just the CLI, start a project with
`screenshots init --dir ./screenshot-studio`.

| Goal | Next step |
|---|---|
| Use the editor's Agent panel | Sign in to a supported agent CLI. The panel loads the bundled guides automatically. |
| Use your own agent with terminal access | Install the [Screenshot Studio skill](agents.md#install-the-agent-skill-optional) for Codex, Claude Code, Antigravity, or Grok Build. |
| Use an MCP client | [Register the bundled server](mcp.md#client-configuration) to edit, translate, and export. Choose [read-only access](mcp.md#optional-read-only-access) for reviews. |
| Render in the editor, an agent, or CI | Run `screenshots setup` once to install the pinned Chromium headless shell. |

npm and Homebrew leave external agent settings to you. You can install the skill immediately
after either install, even before your first project. The skill and MCP work with the CLI alone.

## Platform support

| | macOS | Linux | Windows |
|---|---|---|---|
| CLI: `check`, `export`, project commands, `mcp` | Yes | Yes ([system packages](https://playwright.dev/docs/browsers#install-system-dependencies) may be needed) | Yes |
| Editor (`ss-studio`) | Yes | Yes | Yes |
| `--app` window | Chrome, Edge, Chromium, or Brave | Chrome, Chromium, Edge, or Brave | Edge only |
| Agent panel in the editor | Claude Code or Codex | Claude Code or Codex | Codex only, on Windows 11 24H2 (build 26100.9278) or later ([why](agents-windows.md)) |
| Your own agent with the CLI or MCP | Yes | Yes | Yes |
| `screenshots capture` | iOS Simulator and Android | Android | Android |
| GitHub Action runner ([CI](ci.md)) | No | Yes | No |
| Source scripts ([Contributing](../CONTRIBUTING.md)) | `run.sh`, `install.sh`, `clean.sh` | `run.sh`, `install.sh`, `clean.sh` | `run.ps1`, `install.ps1`, `clean.ps1` (PowerShell 5.1 or 7) |
| Saved store keys | Folder `0700`, files `0600` | Folder `0700`, files `0600` | Folder access limited to your account; FAT32 and exFAT drives refused |
| Data folder | `~/Library/Application Support/screenshot-studio` | `$XDG_DATA_HOME/screenshot-studio` or `~/.local/share/screenshot-studio` | `%LOCALAPPDATA%\screenshot-studio` |

The data folder holds managed projects, recent projects, agent consents, and saved store keys;
`SCREENSHOT_STUDIO_DATA_ROOT` moves it. Projects you open in place stay where they are. How saved
keys are protected on each system, and when saving one is refused, is in
[SECURITY.md](../SECURITY.md#store-key-storage).

## What the packages contain

The CLI package contains the `screenshots` binary (also `ss-studio`), the store specifications, the
render page, the built-in fonts, and the agent skill; the editor package contains the prebuilt
editor web host and must be at the same version. Interactive runs check the npm registry once a day
for a newer version; `SCREENSHOTS_NO_UPDATE_CHECK=1` turns that off.

## Upgrade and remove

Upgrade both packages together with
`npm install --global @screenshot-studio/cli@latest @screenshot-studio/editor@latest` and remove
them with `npm uninstall --global @screenshot-studio/cli @screenshot-studio/editor`, or use
`brew upgrade screenshot-studio` and `brew uninstall screenshot-studio`; projects, exports, and the
Chromium cache stay.

For CLI-only installs use `npm install --global @screenshot-studio/cli@latest` to upgrade or
`npm uninstall --global @screenshot-studio/cli` to remove it. Separately installed
[skills](agents.md#update-or-remove-the-skill) and [MCP entries](mcp.md#verify-or-remove-a-connection)
have their own lifecycle. Remove them before uninstalling the CLI if they point to it.

The [CLI reference](../packages/cli/README.md) covers the editor launch flags (`--port`, `--no-open`,
`--app`), the Chromium download and system browsers, and the update check in full.
