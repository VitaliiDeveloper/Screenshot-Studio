# MCP server

`screenshots mcp` runs a [Model Context Protocol](https://modelcontextprotocol.io) server on stdio,
so MCP clients such as Claude Code, Claude Desktop, Cursor, VS Code, and Windsurf can inspect,
check, export, edit, and localize a Screenshot Studio project. It ships inside `@screenshot-studio/cli`: no
extra install, account, or network service.

The server is a thin layer over the CLI. Each tool calls the same function its `screenshots`
command calls, so:

- edits take the same project mutation lock and are validated against the same strict schema before
  anything is written ([Project mutation locking](project-mutation-locking.md));
- exports render through the same render host and browser renderer as `screenshots export` and the
  editor, and publish into `<project>/export` with the same [safe file publication](safe-file-publication.md);
- errors are the CLI's own messages, returned as tool errors (`isError: true`);
- tools that read or write a file beside the project document are fenced to the project folder and
  the roots the client shares ([File access](#file-access)).

## Starting it

The client starts the server; you do not run it in a terminal yourself.

```text
screenshots mcp [--project <file-or-folder>] [--store-specs <path>] [--read-only]
```

| Flag | Effect |
|---|---|
| `--project` | Pins every tool to one project, a file or a folder searched like `screenshots <folder>` (the folder, then its `screenshot-studio/` subfolder). Tools then have no `project` argument, and passing one is refused. |
| *(no `--project`)* | Every tool takes an optional `project` argument. Relative paths, and the default, resolve from the folder the client starts the server in. |
| `--read-only` | Registers only tools that never write: no edits, imports, or exports. The [resources](#resources) stay available. |
| `--store-specs` | Uses another store catalog, like the CLI flag of the same name. |

`check_project`, `list_issues`, and `import_translation` with `render: true` need the pinned
Chromium headless shell. Exports need it too, unless the server's environment sets
`SCREENSHOTS_BROWSER` to `chrome`, `msedge`, or `auto`: then they render with an installed Chrome or
Edge, like `screenshots export --browser`. A server that an editor-started agent runs renders
through the editor instead, which always uses the pinned build. The server never downloads Chromium (stdin carries the
protocol, so it cannot ask); run `screenshots setup` once in a terminal, or the tool returns the
install instructions as its error. The other tools and the resources work without it; the
`make_it_sell` and `critique` prompts have the agent export and look at the PNGs, so they need a
browser as well.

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
Tools that take an optional `layout` need it for edits when the project has more than one layout;
reads default to the preferred export layout. The layout tools take a required `layout` (id or name)
naming the layout they change. JSON results are returned as text and as `structuredContent`.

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
| `translation_status` | `translate status --json [--locale]` | Translated, untranslated, unmatched, and locked layers per target locale |
| `get_guide` | none | The agent skill's `art-direction`, `critic`, or `translation` guide |

`get_guide` serves clients that do not have the [agent skill](../skills/screenshot-studio/SKILL.md)
installed. The server instructions tell the agent to call it, which a client may ignore. The guide is
the skill's file as shipped, preceded by a note mapping its CLI commands to tools. Exports return
file paths rather than images, so the visual review the guides ask for needs a client that can open
those files.

### Export

| Tool | CLI equivalent |
|---|---|
| `export_screenshots` | `export [--screen --size] [--platform --device --locale] [--profile] [--layout]` |

Output always goes to `<project>/export`; there is no output-folder argument, because the default
folder is a no-follow publication root and an arbitrary path is not. Renders run one at a time. A
bundle whose screens partly fail publishes the rest and returns `isError: true` with each failure,
as the CLI exits 1. With a progress token, a direct MCP bundle export sends notifications when
rendering starts, after each screen attempt, and when packaging starts. The count includes failed
attempts. The final result reports how many screenshots were published and where.

### Edit

| Tool | CLI equivalent | Notes |
|---|---|---|
| `set_element_text` | `element text [--all-sizes]` | |
| `update_element` | `element set --json [--all-sizes]` | |
| `add_element` | `element add --type [--json]` | Media paths must be project images |
| `remove_element` | `element rm` | Destructive |
| `add_bezel` | `element bezel --screenshot [--screen-area --screen-radius --x --y --width]` | `bezel` and `screenshot` are project-relative images; `screenArea` is `{x, y, width, height}` in bezel pixels |
| `add_screen` | `screen add` | |
| `remove_screen` | `screen rm [--cascade]` | Destructive |
| `reorder_screen` | `screen reorder --to` | |
| `set_screen_background` | `screen set --background` | |
| `copy_screen_to_locale` | `screen copy --locale` | |
| `add_screen_size` | `screen add-size --size` | Size ids come from `store-specs.json` |
| `remove_screen_size` | `screen rm-size --size [--cascade]` | Destructive |
| `sync_screen_sizes` | `screen sync-sizes --mode` | `synchronized` or `independent` |
| `fill_screen_sizes` | `screen fill-sizes` | |
| `add_layout` | `layout add --mode` | |
| `duplicate_layout` | `layout duplicate [--name]` | |
| `rename_layout` | `layout rename` | |
| `set_layout_mode` | `layout mode --mode` | `isolated` or `connected` |
| `prefer_layout` | `layout prefer` | |
| `remove_layout` | `layout rm` | Destructive; the last layout stays |
| `add_locale` | `locale add --from [--direction]` | |
| `set_locale_direction` | `locale direction --to` | |
| `remove_locale` | `locale rm` | Destructive |
| `apply_theme` | `theme set [--built-in\|--pack]` | |
| `add_template` | `template add --locale [--built-in\|--pack]` | |
| `import_asset` | `asset import [--width]` | Reads `source` (see [File access](#file-access)); returns the `assets/imported/...` path |
| `add_font_file` | `font add <file> --family [--weight]` | Reads `file` (see [File access](#file-access)) |
| `add_google_font` | `font add --google [--weight]` | The only tool that uses the network (open-world) |
| `apply_font` | `font apply --locale` | |
| `export_copy` | `copy export --out [--locale] [--force] --json` | Writes a project-relative `out` |
| `import_copy` | `copy import [--force] --json` | Reads `file` (see [File access](#file-access)) |
| `export_translation` | `translate export --locale --out [--all] [--force] --json` | Writes a project-relative `out` |
| `import_translation` | `translate import [--dry-run] [--render] [--strict] [--force] --json` | Reads `file`; `isError: true` when the report's `ok` is false, as the CLI exits 1, though the text is written unless `dryRun` |
| `set_publishing_ids` | `publishing set` | Identifiers only, never credentials |

Tool annotations mark reads as read-only, the five `remove_*` tools as destructive, and every tool
except `add_google_font` as closed-world (it touches only local files). `template export-pack` and
`init` stay CLI-only.

### File access

The CLI reads whatever path its user names. An MCP client passes paths an agent chose, so the tools
that take a file are fenced:

- **Reads** (`import_asset`, `add_font_file`, `import_copy`, `import_translation`): the path is
  absolute or relative to the project folder, and must resolve inside the project folder or inside a
  root the client declared through MCP roots (`roots/list`, asked on each call; only `file:` roots
  count). A client without the roots capability can read only the project folder. Containment is
  both lexical and canonical, as for project assets: `..` and symbolic links or junctions that leave
  every root are refused. Hidden paths (any segment starting with `.`), credential-like and key-like
  names (the rule project archives use), the per-user store-key folder, and store key file names are
  refused even inside a root.
- **Writes** (`export_copy`, `export_translation`): `out` is a portable project-relative path with
  forward slashes and no `..`, ending in `.csv` or `.json`, not hidden or credential-like, whose nearest existing folder stays in
  the project once links are resolved. The runner then refuses the project document, its lock file,
  and `assets/`, and an existing file unless `force` is set. Asset and font imports always publish
  under `assets/` with collision-safe names.

The runner opens the checked file again by its canonical path. A file swapped for a link between
the check and the read is outside this guard, as it is for the CLI.

### Cancellation

When the client cancels a call (`notifications/cancelled`) or the connection closes, a running
`export_screenshots`, a `check_project` or `list_issues` with `render: true`, and an
`import_translation` with `render: true` stop: a call still waiting for its turn never starts, the
check browser closes mid-load, a bundle stops before its next screen and closes its browser, the
render host stops, and nothing is published. A single-screen export abandons its one render, which
then publishes nothing, and the next render waits until that render's browser has closed, so renders
still run one at a time. Edits are short locked writes and run to completion. Inside an editor agent
run, renders belong to the editor's broker, and cancelling only stops waiting for its answer.

## Resources

Read-only resources a client can attach as context without a tool call, also in `--read-only` mode:

| URI | Type | Content |
|---|---|---|
| `screenshot-studio://schema/app-store-screenshots.schema.json` | `application/schema+json` | The generated JSON Schema of the project document (`get_project_schema` adds the rules it cannot express) |
| `screenshot-studio://project/app-store-screenshots.json` | `application/json` | The current, validated project document of the pinned project, or of the server folder's project without `--project`; `_meta` carries `projectPath` and `revision` |

The document resource is read on every request, so it follows edits; it cannot be written. A
missing or invalid project is returned as a resource read error with the CLI's message.

## Prompts

Starter prompts a person picks from the client's prompt menu; Claude Code lists them as
`/mcp__screenshot-studio__<prompt>` commands, with arguments after the name
(`/mcp__screenshot-studio__translate de`). Each returns one user message: call `get_guide` for the
matching guide first, then the request the editor's Agent panel suggestion of the same name makes.

| Prompt | Arguments | Guide | Request |
|---|---|---|---|
| `make_it_sell` | none | `art-direction` | Redesign the set to sell: an art direction drawn from the app, an outcome-first story where each capture proves its headline, short benefit headlines |
| `write_store_copy` | none | `art-direction` | Rewrite headlines and sublines as outcome-first store copy; only the text changes |
| `translate` | `locale`, required: one line, at most 64 characters | `translation` | Translate the set into that locale |
| `critique` | none | `critic` | A read-only review that reports findings; also in `--read-only` |

A `--read-only` server offers only `critique`, and since it cannot export, that prompt asks the
agent to say it could not look at the set and to review only the copy, slide order, and check
issues. The critic's read-only rule is an instruction the
agent follows; on a writable server nothing restores the project afterwards, unlike the editor's
critic run. The panel's **Match a reference** has no prompt: prompt arguments are strings and no tool
shows the model an image, so the reference would never reach it.

## Safety

- **No upload, no store keys.** `screenshots upload` and `screenshots store-key` are human-only and
  have no tool. The server also sets `SCREENSHOT_STUDIO_AGENT=1` for itself (keeping a value the
  parent already set), so if any code path reached them they would refuse, and it removes the store
  credential variables (`APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`,
  `APP_STORE_CONNECT_KEY_PATH`, `GOOGLE_PLAY_SERVICE_ACCOUNT_PATH`, and
  `MICROSOFT_STORE_CREDENTIALS_PATH`, matched case-insensitively) from its environment, so neither the render host nor Chromium inherits them. Agents may set store app
  identifiers with `set_publishing_ids`; credentials never enter the project document.
- **Files and network.** File tools read only inside the project folder and the client's MCP roots,
  never hidden, credential-like, or store key paths, and write only project-relative paths
  ([File access](#file-access)). `add_google_font` is the only tool that reaches the network, to
  Google Fonts at add time; exports use the local copy.
- **stdout is the protocol.** Anything the CLI would print goes to stderr, which clients show as the
  server log. Never point a client's stdout parsing at another command.
- **Concurrency.** Parallel tool calls are safe: each write takes the project mutation lock and
  rereads the document under it. Like a terminal `screenshots` command, the server is not fenced by
  an editor-started agent run; prefer one writer at a time per project.
- **Inside an editor agent run.** When `SCREENSHOT_STUDIO_RENDER_INBOX` is set, renders go through
  the editor's broker exactly as the CLI routes them, and target the run's project.
- **Lifetime.** The server stops when the client closes stdin or the connection, after answering
  every request it has already received.
