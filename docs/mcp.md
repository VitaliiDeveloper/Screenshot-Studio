# MCP server

`screenshots mcp` runs a [Model Context Protocol](https://modelcontextprotocol.io) server on stdio,
so MCP clients such as Claude Code, Claude Desktop, Cursor, VS Code, and Windsurf can inspect,
check, export, and edit a Screenshot Studio project. It ships inside `@screenshot-studio/cli`: no
extra install, account, or network service.

The server is a thin layer over the CLI. Each tool calls the same function its `screenshots`
command calls, so:

- edits take the same project mutation lock and are validated against the same strict schema before
  anything is written ([Project mutation locking](project-mutation-locking.md));
- exports render through the same render host and browser renderer as `screenshots export` and the
  editor, and publish into `<project>/export` with the same [safe file publication](safe-file-publication.md);
- errors are the CLI's own messages, returned as tool errors (`isError: true`).

## Starting it

The client starts the server; you do not run it in a terminal yourself.

```text
screenshots mcp [--project <file-or-folder>] [--store-specs <path>] [--read-only]
```

| Flag | Effect |
|---|---|
| `--project` | Pins every tool to one project, a file or a folder searched like `screenshots <folder>` (the folder, then its `screenshot-studio/` subfolder). Tools then have no `project` argument, and passing one is refused. |
| *(no `--project`)* | Every tool takes an optional `project` argument. Relative paths, and the default, resolve from the folder the client starts the server in. |
| `--read-only` | Registers only tools that never write: no edits and no export. |
| `--store-specs` | Uses another store catalog, like the CLI flag of the same name. |

Exports and `check_project` with `render: true` need the pinned Chromium headless shell. The server
never downloads it (stdin carries the protocol, so it cannot ask); run `screenshots setup` once in a
terminal, or the tool returns the install instructions as its error.

## Client configuration

Replace the project path with your own. With a global install
(`npm install --global @screenshot-studio/cli`) use `"command": "screenshots", "args": ["mcp", ...]`
instead of `npx`.

### Claude Code

```sh
claude mcp add screenshot-studio -- npx -y @screenshot-studio/cli mcp --project ./screenshot-studio
```

Or commit a project-scoped `.mcp.json` at the repository root:

```json
{
  "mcpServers": {
    "screenshot-studio": {
      "command": "npx",
      "args": ["-y", "@screenshot-studio/cli", "mcp", "--project", "./screenshot-studio"]
    }
  }
}
```

### Claude Desktop

`claude_desktop_config.json` (Settings, Developer, Edit Config). Claude Desktop starts servers from
an unrelated folder, so give an absolute `--project`:

```json
{
  "mcpServers": {
    "screenshot-studio": {
      "command": "npx",
      "args": ["-y", "@screenshot-studio/cli", "mcp", "--project", "/Users/me/my-app/screenshot-studio"]
    }
  }
}
```

### Cursor

`.cursor/mcp.json` in the project, or `~/.cursor/mcp.json` for every project:

```json
{
  "mcpServers": {
    "screenshot-studio": {
      "command": "npx",
      "args": ["-y", "@screenshot-studio/cli", "mcp", "--project", "./screenshot-studio"]
    }
  }
}
```

### VS Code

`.vscode/mcp.json`:

```json
{
  "servers": {
    "screenshot-studio": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@screenshot-studio/cli", "mcp", "--project", "${workspaceFolder}/screenshot-studio"]
    }
  }
}
```

### Windows

Clients that start servers without a shell cannot run `npx.cmd` directly. Wrap it in `cmd /c`, and
write paths with forward slashes or escaped backslashes in JSON:

```json
{
  "mcpServers": {
    "screenshot-studio": {
      "command": "cmd",
      "args": ["/c", "npx", "-y", "@screenshot-studio/cli", "mcp", "--project", "C:/Users/me/my-app/screenshot-studio"]
    }
  }
}
```

### From a source checkout

```json
{
  "mcpServers": {
    "screenshot-studio": {
      "command": "node",
      "args": ["/path/to/Screenshot-Studio/packages/cli/bin/screenshots.mjs", "mcp", "--project", "/path/to/project"]
    }
  }
}
```

## Tools

Every tool's input schema is strict: an unknown or misspelled argument is refused, never ignored.
Tools that take `layout` need it for edits when the project has more than one layout; reads default
to the preferred export layout. JSON results are returned as text and as `structuredContent`.

### Read (also in `--read-only`)

| Tool | CLI equivalent | Returns |
|---|---|---|
| `inspect_project` | `screen list`, `layout list`, `publishing show` | Project path and revision, layouts, the screens of one layout (position, id, platform, device, locale, store size), fonts, store app ids; `includeDocument: true` adds the whole document |
| `check_project` | `check --json [--strict] [--render]` | The check report: `ok`, counts, and every issue |
| `list_issues` | `check --json`, filtered | Issues filtered by `level`, `kind`, `screen`, `locale`, or `element` |
| `get_screen` | `screen show` | One screen as JSON |
| `list_elements` | `element list` | One line per element |
| `get_element` | `element get` | One element as JSON |
| `list_themes` | `theme list` | Themes and design packs `apply_theme` accepts |
| `list_templates` | `template list --json` | Templates and packs `add_template` accepts |
| `get_project_schema` | `schema`, `schema --help` | The generated JSON Schema and the rules it cannot express |

### Export

| Tool | CLI equivalent |
|---|---|
| `export_screenshots` | `export [--screen --size] [--platform --device --locale] [--profile] [--layout]` |

Output always goes to `<project>/export`; there is no output-folder argument, because the default
folder is a no-follow publication root and an arbitrary path is not. Renders run one at a time. A
bundle whose screens partly fail publishes the rest and returns `isError: true` with each failure,
as the CLI exits 1. When the client sends a progress token, each exported file is reported as a
progress notification, which keeps the client's request timeout alive during a long bundle.

### Edit

| Tool | CLI equivalent |
|---|---|
| `set_element_text` | `element text [--all-sizes]` |
| `update_element` | `element set --json [--all-sizes]` |
| `add_element` | `element add --type [--json]` |
| `remove_element` | `element rm` |
| `add_screen` | `screen add` |
| `remove_screen` | `screen rm [--cascade]` |
| `reorder_screen` | `screen reorder --to` |
| `set_screen_background` | `screen set --background` |
| `copy_screen_to_locale` | `screen copy --locale` |
| `add_locale` | `locale add --from [--direction]` |
| `set_locale_direction` | `locale direction --to` |
| `remove_locale` | `locale rm` |
| `apply_theme` | `theme set [--built-in\|--pack]` |
| `add_template` | `template add --locale [--built-in\|--pack]` |
| `set_publishing_ids` | `publishing set` |

Tool annotations mark reads as read-only, the three `remove_*` tools as destructive, and every tool
as closed-world (it touches only the project folder). Commands that read arbitrary files or folders
outside the project (`asset import`, `font add`, `copy import`, `template export-pack`, `init`) stay
CLI-only.

## Safety

- **No upload, no store keys.** `screenshots upload` and `screenshots store-key` are human-only and
  have no tool. The server also sets `SCREENSHOT_STUDIO_AGENT=1` for itself (keeping a value the
  parent already set), so if any code path reached them they would refuse, and it removes the store
  credential variables (`APP_STORE_CONNECT_*`, `GOOGLE_PLAY_SERVICE_ACCOUNT_PATH`) from its
  environment, so neither the render host nor Chromium inherits them. Agents may set store app
  identifiers with `set_publishing_ids`; credentials never enter the project document.
- **stdout is the protocol.** Anything the CLI would print goes to stderr, which clients show as the
  server log. Never point a client's stdout parsing at another command.
- **Concurrency.** Parallel tool calls are safe: each write takes the project mutation lock and
  rereads the document under it. Like a terminal `screenshots` command, the server is not fenced by
  an editor-started agent run; prefer one writer at a time per project.
- **Inside an editor agent run.** When `SCREENSHOT_STUDIO_RENDER_INBOX` is set, renders go through
  the editor's broker exactly as the CLI routes them, and target the run's project.
- **Lifetime.** The server stops when the client closes stdin or the connection, after answering
  every request it has already received.
