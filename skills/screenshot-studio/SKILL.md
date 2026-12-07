---
name: screenshot-studio
description: Bootstrap and enter Screenshot Studio projects for App Store, Google Play, and Microsoft Store marketing screenshots. Use when a user wants to initialize a Screenshot Studio project, start a code-first store-screenshot workflow, or continue work in a folder containing app-store-screenshots.json.
---

# Screenshot Studio

Use the packaged `screenshots` CLI to create the project, then treat the generated project-local
`AGENTS.md` as the complete and authoritative workflow contract.

## Enter a project

1. Check the target folder for `app-store-screenshots.json`.
2. If it exists, do not initialize again. Read that folder's `AGENTS.md`: its "Read by task"
   section, the sections it always requires, and those your task needs. Follow them.
3. If it does not exist, initialize it with the installed CLI and an explicit target:

   ```bash
   screenshots init --dir <target-folder> --name "<project name>"
   ```

   `init` refuses to overwrite an existing `app-store-screenshots.json`, `AGENTS.md`, or `CLAUDE.md`.

4. Read the newly generated `<target-folder>/AGENTS.md` the same way before editing project files or
   running another command.

In Windows PowerShell, run `screenshots.cmd` instead of `screenshots`; the default execution policy
blocks the npm `screenshots.ps1` shim. If `screenshots --version` fails, stop and ask the user to install the CLI
(`npm install --global @screenshot-studio/cli`) or to name the CLI they use. Do not fetch packages
yourself, invent project JSON, or replace the CLI initialization path. A copy of this skill taken
from the repository also carries `scripts/init-project.mjs`, an optional wrapper around the same
`init` for a CLI that is not on `PATH` (`--help` prints its usage); the copy shipped in the npm
package leaves it out and does not need it.

## Choose a style

For a ready-made look, follow the generated guide's "Recipe: choose a style".

## Make it sell

When the user wants marketing-grade screenshots, a livelier look, or a restyle from a reference
image, read [`references/art-direction.md`](references/art-direction.md) before editing. It covers
an art brief drawn from the app, the slide story and its proof, copy rules, looks and emphasis built
only from schema fields, and the export-and-look loop. When the set is done, offer the read-only critic in
[`references/critic.md`](references/critic.md) and run it only if the user agrees.

## Translate

When the user asks to translate or localize the screenshots, read
[`references/translation.md`](references/translation.md) completely before changing anything. It
uses `screenshots translate status|export|import`, which write only text through the validated path
and report text that does not fit its box; no translation service or API key is involved.

## Screens and devices

- To bring in a screen from a booted iOS Simulator (macOS) or a connected Android device or emulator,
  run `screenshots capture devices`, then `screenshots capture ios|android --locale <locale> --name <name>`;
  add `--refresh` to replace the pixels of a capture the layout already uses. It needs no credentials.
  If the Simulator or `adb` is unreachable from your sandbox, ask the user to run the command.
- To show a screenshot inside the user's own device artwork, import it with
  `screenshots asset import <file>` (an SVG is rasterized to PNG; pass `--width <px>` at least as wide
  as the device will appear), then run
  `screenshots element bezel <screen> <bezel-image> --screenshot <path>`, which detects the
  transparent screen opening. Built-in frames use `element add <screen> --type device-frame`.

## MCP server

If your client lists Screenshot Studio tools, it is running `screenshots mcp`: the tools call the
same CLI functions, take the same project lock, and validate every write, so use them in place of the
matching commands. They have no upload or store-key tool. To set the server up for a user, give them
the client configuration from the repository's `docs/mcp.md` rather than editing their client settings
yourself.

## Boundaries

- Delegate schema, layout, copy, translation, asset processing, editor, and export behavior to the
  generated `AGENTS.md` and the CLI it documents. Prefer its `template`, `element`, `locale`,
  `theme`, `screen`, `import`, and `export` commands over hand-editing project JSON; they lock and
  validate the project. `screenshots schema` prints the project file's JSON Schema for direct JSON
  edits, but it misses cross-field rules, so `screenshots check` stays authoritative. Run `screenshots check --render --json` before export: it exits 1 on any
  blocker and lists each issue with its screen, size, locale, and element. Inside a run the editor
  started, the editor renders both, and `--out` and `--project` are not available on them. `element get|set|add|rm`
  and `screen show|set` cover element geometry, style, and screen backgrounds. `copy export|import`
  moves all texts per locale through a CSV or JSON file for translators without editing project
  JSON; the base is the first locale in screen order, `--locale` takes a comma list (a repeated
  `--locale` keeps only the last value), and every non-empty imported cell overwrites its target
  text. A project's own packs live in `packs/<id>/` (`screen-pack.json` or
  `design-pack.json`) and list as `project-pack` lines in `template list` and `theme list`; apply
  them with `template add <id> --pack` or `theme set <id> --pack`, and save a finished layout as a
  reusable pack with `template export-pack <layout-id> --out packs/<name>`.
- Never run `screenshots upload` (App Store Connect, Google Play, or Microsoft Store) or
  `screenshots store-key`, never ask for store keys, and never set credential variables: uploading to
  a store is a human-only action, and both commands refuse to run in an agent the editor started,
  even with `--dry-run`. Setting app identifiers with `screenshots publishing set` (`--apple-app-id`,
  `--google-package`, `--microsoft-store-id`) is fine. When the user wants to publish, hand over the
  `upload` commands as the project guide describes; the editor's **Upload to store** is the
  alternative for App Store Connect and Google Play.
- Keep AI optional: require no provider SDK, API key, or persisted agent state.
- Keep all created files inside the explicit target folder.
- Never overwrite an existing project file or project-local agent guide.
