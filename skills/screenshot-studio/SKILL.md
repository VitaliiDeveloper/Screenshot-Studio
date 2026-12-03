---
name: screenshot-studio
description: Bootstrap and enter Screenshot Studio projects for App Store, Google Play, and Microsoft Store marketing screenshots. Use when a user wants to initialize a Screenshot Studio project, start a code-first store-screenshot workflow, or continue work in a folder containing app-store-screenshots.json.
---

# Screenshot Studio

Use the packaged `screenshots` CLI to create the project, then treat the generated project-local
`AGENTS.md` as the complete and authoritative workflow contract.

## Enter a project

1. Check the target folder for `app-store-screenshots.json`.
2. If it exists, do not initialize again. Read that folder's `AGENTS.md` completely and follow it.
3. If it does not exist, initialize it with the installed CLI and an explicit target:

   ```bash
   screenshots init --dir <target-folder> --name "<project name>"
   ```

   `init` refuses to overwrite an existing `app-store-screenshots.json`, `AGENTS.md`, or `CLAUDE.md`.

4. Read the newly generated `<target-folder>/AGENTS.md` completely before editing project files or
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
the slide story, copy rules, a pattern catalog built only from schema fields, and the export-and-look
loop. When the set is done, offer the read-only critic in
[`references/critic.md`](references/critic.md) and run it only if the user agrees.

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
- Never run `screenshots upload` (Google Play or App Store Connect) or `screenshots store-key`, or handle store keys: uploading to
  a store is a human-only action, and the command refuses to run in an agent the editor started. Setting app identifiers with
  `screenshots publishing set` is fine. When the user wants to publish, hand
  over the `upload` commands as the project guide describes; the editor's **Upload to store** is
  the alternative.
- Keep AI optional: require no provider SDK, API key, or persisted agent state.
- Keep all created files inside the explicit target folder.
- Never overwrite an existing project file or project-local agent guide.
