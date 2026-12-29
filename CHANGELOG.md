# Changelog

All notable changes to `@screenshot-studio/cli` and, from 0.1.2, `@screenshot-studio/editor` are
recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.0] - 2026-12-29

### Added

- **Compare concepts first** lets you review two or three creative directions before editing.
  Use Claude Code on macOS, or Claude Code or Codex with working Bubblewrap on Linux.
  Claude Code also requires the absence of a managed MCP configuration. When comparison
  is unavailable, **Send** starts a direct edit. [See the setup guide](docs/agents.md#make-screenshots-that-sell).
- **Illustrate with Codex** can turn a brief and product captures into a set with separate
  artwork, text and screenshot layers. You can also reuse project images or approve an
  [optional paid artwork preview](docs/agents.md#preview-one-image-with-the-openai-api).
- Studio Serif, Condensed and Rounded add three offline headline styles to the editor and CLI.
- The CLI and MCP can rename projects and screens and change a locale’s direction in place.
  Keep the original geometry or mirror the layout when switching direction.
- The [Paceway walkthrough](docs/agents.md#follow-the-paceway-demo) follows a Web campaign
  from an agent edit through manual cropping, German localization and four PNG exports.
  [Cove, Folio and Paceway](docs/agents.md#from-app-screens-to-store-screenshots) include
  editable projects and before-and-after comparisons.

### Changed

- New distributions use the [Screenshot Studio Community License 1.0](LICENSE).
  Individuals and companies of up to 3 people can work on their own apps for free, including paid
  apps. Larger companies and client work require a paid business license. Earlier Apache-2.0
  grants, including those for the published 0.3.1 packages, remain in effect.
- The Screenshot Studio skill now covers landing pages and product launches alongside store
  listings. The setup guides explain when to use the skill, the editor’s Agent panel or MCP.
- **Make it sell** pairs headlines with visible product details. **Run critic** checks what
  stands out at thumbnail size. Choose which findings to apply and review the new export.

### Fixed

- Finishing or stopping a concept comparison preserves changes saved by another editor,
  the CLI or an MCP client. The comparison also preserves the previous Undo snapshot.
- **Upload to store** stays hidden after Web-only layout exports, Web Share exports and
  exports with no files. After an external project change, export a fresh PNG bundle.
  Mixed layouts still offer review for the whole layout, even with only Web files selected.
- The editor clears stale selections when elements are removed.
- New platform and device families normally start in **Sync sizes**. Adding or importing
  the first primary screen in a new locale uses **Separate** if any existing locale in that
  family uses it. Cloning a locale keeps the source locale’s mode.

## [0.3.1] - 2026-12-24

### Added

- The GitHub Action accepts an optional `baseline-project` and publishes an offline
  [before/after report](docs/ci.md) for changed, added and removed screenshots.
- Contributors can [evaluate agents on 30 tasks](evals/README.md) using sample projects and
  check for unrelated edits, including changes to assets.

### Fixed

- The editor keeps edits made while a newer project loads, warns about queued saves on close
  and cancels pending recovery when the session ends.
- Concurrent readers and writers handle project replacement more reliably, including temporary
  sharing violations on Windows. Capture imports validate paths before normalization.
- Locale copies match repeated screen names by occurrence. Translation checks distinguish
  screen and element IDs containing slashes.
- Export stops when a connected crop includes a highlight that cannot be placed exactly.
  Store uploads check that the project still matches the revision used to plan the upload.
- MCP bundle exports report progress during rendering and before packaging.
- Multiple Action invocations in one job keep separate check logs and reject reused output folders.

## [0.3.0] - 2026-12-07

The `v0.3.0` tag was restored after the [CLI](https://www.npmjs.com/package/@screenshot-studio/cli/v/0.3.0)
and [editor](https://www.npmjs.com/package/@screenshot-studio/editor/v/0.3.0) were published.
It marks the last merge on `main` before publication.

### Added

- `screenshots mcp` has a read-only `get_guide` tool with the agent skill's art-direction, critic, and
  translation guides, and its instructions tell agents to read the matching one first.
- `screenshots mcp` offers starter prompts in the client's prompt menu: `make_it_sell`,
  `write_store_copy`, `translate` with a required `locale`, and a read-only `critique`, the only one a
  `--read-only` server offers. Each tells the agent to read the matching guide first.
- The editor's Agent panel suggests **Translate**, which prefills the composer with a translation
  request and a locale placeholder to replace.
- `screenshots migrate [--dry-run]` rewrites a project saved with an older schema version in the
  current one and prints each step and changed field. The editor asks before it updates such a project
  and never writes it silently, and a project from a newer version fails with advice to update the
  CLI. Version 1 is still the only schema version, so no project needs migrating yet.
- Text layers can carry colour highlights in an optional `fragments` field: up to eight
  `{ start, end, color }` ranges of the layer's text. The editor and export draw them through the
  shared renderer. `screenshots check`, the editor's Issues and export refuse a highlight edge the
  renderer cannot place exactly. Editing a layer's text carries its highlights over the edit and
  drops a highlight the edit cuts through. Translation and copy files carry a highlighted layer's
  text as bracket markup (`Track every [run]`) and mark each row with `markup`, and
  `screenshots element text --markup` (MCP `set_element_text` with `markup`) writes it; rows of
  layers without highlights stay plain text. Older CLI versions reject a CSV exchange file with the
  new `markup` column. `screenshots check` and Issues warn about a layer that lacks the highlights
  of its base-locale or primary-size counterpart. In the editor, the selection toolbar's Color
  highlights the words selected in the inline editor, growing the selection to edges the renderer
  can place exactly; the inline editor shows the highlights while typing, and the Layer tab lists
  them with Remove. The agent skill's art-direction and critic guides add an accent word: one
  headline word in the deck's accent colour, checked for contrast. The field comes without a schema
  version step, so older editor and CLI versions reject a project that uses it.
- `screenshots sheet <image>... [--name]` composes images, such as captures, into one downscaled
  contact sheet.
- An export the editor runs for an agent also writes one contact sheet per device set to
  `export/contact-sheets/` and prints its path with each tile's screen id, so the agent reviews the
  set from one image. Sheets stay out of store files, the bundle ZIP and fastlane, and an export run
  from a terminal writes none.

### Changed

- Capture import puts an Android phone capture taller than Google Play's 2:1 limit on a lead-size
  screen (1080×1920), whole and centred in a `phone-pinhole-dark` frame, so it exports without
  rework. Other captures import as before.
- Overview names a row's size once in the row header instead of under every screen; Focus keeps the
  per-screen caption.
- The agent skill's art-direction and critic guides derive the palette, accent and story from the
  app, frame whole screens in their platform's device frame on both stores, and limit frameless
  panels and callouts. Critic runs in the editor no longer load the full project guide.
- The README is a short overview. Install, agents, upload, CI, packs and the project format each
  have their own page under `docs/`, and building from source moved to `CONTRIBUTING.md`.

### Fixed

- The editor's Agent panel shows Claude Code's plan steps again: current Claude Code versions plan
  with the Task tools instead of `TodoWrite`.
- On macOS the editor canvas draws text with the same font smoothing as export, so shadowed text no
  longer looks heavier in the editor than in the exported PNG.

## [0.2.0] - 2026-12-04

### Added

- `screenshots upload --store microsoft` replaces the Windows desktop, Xbox, and HoloLens screenshots
  of a Microsoft Store listing through the Partner Center submission API, in one committed submission.
  Set the app with `screenshots publishing set --microsoft-store-id <id>` and the key with
  `--credentials <path>`, `MICROSOFT_STORE_CREDENTIALS_PATH`, or
  `screenshots store-key save --store microsoft`. See `docs/microsoft-store-upload.md`.
- `screenshots capture ios|android` takes a screenshot of a booted iOS Simulator (macOS with Xcode)
  or a connected Android device or emulator (`adb`) and imports it like `screenshots import`, with
  `--refresh` to swap new pixels into the same screens. `screenshots capture devices` lists what can
  be captured. See `docs/capture.md`.
- `screenshots translate status|export|import` runs a translation job for one locale: a CSV or JSON
  file with only the strings that still need translating and the text-box facts a translator needs,
  then an import that reports text that cannot fit (`--render` measures it with the export renderer).
  The agent skill gains a translation guide that editor agents read when asked to translate. See
  `docs/localization.md`.
- `screenshots mcp` runs a Model Context Protocol server on stdio, so MCP clients can inspect, check,
  export, and edit a project through the CLI's own validated, locked writes. It has no upload or
  store-key tool, and `--read-only` registers only tools that never write. See `docs/mcp.md`.
- Seven realistic, brand-neutral device frame presets: Island Phone and Pinhole Phone (dark and
  silver), Slim Tablet (dark and silver), and Widescreen Tablet (dark), whose screens match
  full-screen captures of current devices.
- `screenshots element bezel` places a screenshot under your own device artwork, inside its detected
  transparent screen opening, as an ordinary group. `screenshots asset import` also accepts SVG files
  and rasterizes them to PNG at `--width`. See `docs/device-frames.md`.
- The built-in Studio Sans and Studio Display families draw Arabic and Hebrew from bundled Noto Sans
  Arabic and Noto Sans Hebrew faces (about 0.18 MB), so that copy no longer falls back to a system font.
- In a Chinese, Japanese, or Korean locale with a registered Noto font, added templates and screen
  packs set their text in that font, and `screenshots font apply <family> --locale <locale>` moves
  existing text to it. See `docs/typography.md`.
- `screenshots check` and the editor's Issues warn (`missing-glyphs`) when text in a built-in font has
  characters that font cannot draw, naming the font to register for a CJK locale.
- On Windows the editor's Agent panel runs Codex, after its MXC sandbox passes a check on the device
  (Windows 11 24H2 build 26100.9278, 25H2 build 26200.9278, or later). Claude Code stays unavailable
  on native Windows because its sandbox does not run there. See `docs/agents-windows.md`.
- Native PowerShell source-checkout scripts, `run.ps1`, `install.ps1`, and `clean.ps1`, for Windows
  PowerShell 5.1 and PowerShell 7.
- Guides for device frames, capture, localization, typography, the MCP server, the Microsoft Store
  upload, and the Agent panel on Windows, and a store key storage section in `SECURITY.md`.
- A dispatch-only release workflow publishes both packages to npm through trusted publishing with
  provenance, after the release gate and a required reviewer.

### Changed

- Studio Sans, the default text font, draws Latin Extended letters (Polish, Czech, Slovak, Turkish,
  Romanian, Hungarian, Croatian, Baltic, and more) from a bundled Noto Sans face, so they render
  alike on every machine and no longer raise `missing-glyphs`.
  Vietnamese tone letters still need Studio Display or a registered font. See `docs/typography.md`.
- **Choose frame** thumbnails show each preset over a neutral demo screen, enlarged toward its camera,
  with a finish swatch beside the name, so Island, Pinhole, and Modern phones and their finishes can
  be told apart.
- Panorama screen packs are supported in right-to-left locales: the strip mirrors as one, so its
  seams stay continuous.
- The README leads with its audience, the npm quick start, a feature list, and platform support; the
  export, screen, upload, and key-storage reference moved to the CLI package README.
- Pull requests run a production dependency audit, render-path changes into `dev` run the foundation
  parity group, unit coverage has per-package floors, and every CI job has a time limit and no
  persisted checkout credentials.

### Fixed

- The project library keeps a loaded preview when the list refreshes with the same screens.
- `screenshots init` and template commands report an unexpected file error, such as a permission
  error, instead of treating the path as missing.

### Security

- `next` 16.4.6 and `cross-spawn` 7.1.2 clear the critical, high, and moderate advisories in
  production dependencies.
- Saving a store key first makes the key folder private to your account and saves nothing when it
  cannot: on Linux and macOS the folders above it must not be writable by other users and the key
  folder is tightened to `0700`; on Windows the folder's access list is reduced to your account,
  which takes ownership, and drives without file permissions (FAT32, exFAT) are refused. This also
  holds where the parent folder passes nothing down: the explicit SYSTEM and Administrators entries
  that Windows then copies from the terminal's token are removed too. A refusal names the accounts
  that still have access. Removing a key refuses a key folder that is a symbolic link or junction.
- Agent CLIs started on Windows never run through a shell or from the project folder: the editor
  resolves each binary from absolute `PATH` entries and starts an npm, pnpm, or Yarn shim's target
  directly. Windows attachment and render-inbox folders count as private only inside your profile with
  an access list limited to you, SYSTEM, and Administrators.
- A packaged CLI never starts an editor from a neighbouring source folder; a source checkout's editor
  is accepted only by its workspace package name.

## [0.1.2] - 2026-12-03

### Added

- A `1:1` content mode for Screenshot layers (`fit: "native"`, with optional `nativeInsets`)
  places the screenshot at its source size with no resampling and crops only its edges. Export
  fails a file unless the shot's pixels arrive unchanged, and `screenshots check` reports what
  would break that before export. Projects that use it need 0.1.2 or later.
- On the first `screenshots export` in a terminal without the pinned Chromium, an installed Chrome
  or Edge is offered as an alternative to the download. The editor's missing-Chromium message
  shows both options.
- `screenshots upload --store apple` takes `--key-id` and `--issuer-id`, so an upload needs no
  exported variables, and an incomplete key error names only what is missing.
- `screenshots store-key save|remove` saves a store key once from a terminal, without the editor.
- `screenshots upload` without key flags or variables uses the saved key, also one saved in the
  editor's Stores. It shows the plan and uploads only after you type `yes` in an interactive terminal.
- `--project` accepts the project folder as well as its JSON file.
- `screenshots <command> --help` prints that command's usage.
- `screenshots screen fill-sizes <id>` fills the blank exact sizes of a screen from its primary screen, and
  `check` and Issues warn about a size left without visible layers.
- `screenshots screen add-size`, `rm-size`, and `sync-sizes` add or remove an exact size and change the Sync
  sizes policy. `screen copy <id> --locale <locale>` copies one screen into another locale.
- `check` and export preflight warn when an App Store exact size holds a different number of screens
  than the primary size of the same orientation, or another order (`size-set-mismatch`), and when a
  Feature Graphic appears more than once (`duplicate-promotion`). `check` names the layout it checked, and its JSON report adds `layoutName`.
- The Agent panel says **Could not be checked** when an agent CLI hangs or cannot start, and **Sign-in is
  not saved** for Codex with an `ephemeral` credential store.

### Changed

- The editor is a separate package, `@screenshot-studio/editor`, installed beside the CLI at the same
  version: `npm install --global @screenshot-studio/cli @screenshot-studio/editor`. The CLI alone
  (about 2 MB packed instead of about 16 MB) runs export, check, and every project command;
  `screenshots` or `ss-studio` without a command and `screenshots dev` print the editor's install
  command when it is missing or at another version.
- `screenshots export` and `check --render` render through a small loopback host inside the CLI
  instead of starting the editor's web server, and `screenshots setup` downloads only the Chromium
  headless shell (about 300 MB instead of about 550 MB).
- `screenshots export` writes every slide of a default or `web-share` bundle that renders, lists each one
  that failed, and exits 1. Fastlane exports and store uploads stay all-or-nothing.
- An export no longer writes a slide whose image is missing; it fails that slide.
- `export --screen` file names end with the screen id, so two slides no longer overwrite each other.
  Scripts that read the old name need an update.
- The CLI rejects flags that the subcommand ignored and extra positional arguments. Scripts that passed
  them now fail with exit 1 (2 for `check`).
- An unfiltered default bundle warns about generated PNGs that it did not write.

### Fixed

- On Windows, `screenshots import` and `screenshots asset import` no longer fail with `EPERM`
  after copying the files.
- Screens that Sync sizes adds get their own layer ids instead of reusing those of the source screen.
- `screen rm` also prints which screens it removed and which exact sizes it kept as standalone.
- Stop no longer lets an agent start after it was acknowledged, and it interrupts a running
  `check --render`.
- The previous agent run's Undo survives a new run that cannot start.
- The store and version pickers are disabled while an upload runs.
- `/api/asset` refuses requests from other sites.
- A Feature Graphic is no longer copied into every screen of a Sync sizes family: the editor offers it,
  and the CLI and templates add it, only to a family with Separate sizes, and Sync sizes stays off while
  the family has one.
- `upload` rejects the other store's key flags instead of ignoring them and using a saved key, and
  `store-key` without arguments prints its usage.
- Exact sizes of a newly added screen get their own layer ids.

### Security

- Agent sandboxes also close the per-user folder where `screenshots store-key` saves keys, and the editor
  creates both key folders before a run, so a key saved during the run stays closed to it.

## [0.1.1] - 2026-11-16

### Added

- `screenshots --version` and `screenshots --help`.
- `screenshots schema` prints the project JSON Schema, generated from the strict project schema.
- Sandboxed agent runs render through the running editor: `export` and `check --render` route
  to it from inside a run.

### Changed

- CLI flags are declared per command, so a subcommand now rejects a flag meant for a sibling
  subcommand instead of ignoring it.
- `screenshots check` exits `2` when it cannot run, so CI can tell that from blocking issues.
- `--port` accepts only a decimal number from 1 to 65535.

### Fixed

- Editor focus, dialog, undo, and `Apply to` scope fixes, and stricter handling of invalid
  project imports and exact-size screen sets.
- On Windows the Agent panel says the editor cannot start agents there yet, instead of reporting
  installed agents as not installed.

### Security

- `next` 16.4.1, `sharp` 0.35.5, and `zod` 4.6.6 clear the high and critical advisories in
  production dependencies.
- The editor API refuses foreign-host and cross-site requests, and project assets are served
  only as loopback image and font files.
- Store credentials stay out of the render host environment, and the store key folder is closed to
  agent sandboxes.

## [0.1.0] - 2026-11-01

First public release: the Screenshot Studio editor and CLI in one npm package.

### Added

- A visual editor and the `screenshots` CLI (also `ss-studio`) on one shared browser renderer, so
  the approved preview is the PNG exported at the exact App Store, Google Play, Microsoft Store,
  or Web size.
- `app-store-screenshots.json`, a strict, git-trackable project document covering platforms,
  layouts, exact-size variants, locales, and RTL.
- `screenshots setup` to download the pinned Chromium build used for exact exports, once.
- `screenshots upload` to send exports to App Store Connect and Google Play. It is human-only and
  refuses to run inside agent sessions.
- Local-first operation with no cloud service, telemetry, or bundled AI provider. The only
  automatic network calls are the Chromium download you approve and an optional daily update
  check that `SCREENSHOTS_NO_UPDATE_CHECK=1` turns off.

[Unreleased]: https://github.com/VitaliiDeveloper/Screenshot-Studio/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/VitaliiDeveloper/Screenshot-Studio/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/VitaliiDeveloper/Screenshot-Studio/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/VitaliiDeveloper/Screenshot-Studio/tree/v0.3.0
[0.2.0]: https://github.com/VitaliiDeveloper/Screenshot-Studio/releases/tag/v0.2.0
[0.1.2]: https://github.com/VitaliiDeveloper/Screenshot-Studio/releases/tag/v0.1.2
[0.1.1]: https://github.com/VitaliiDeveloper/Screenshot-Studio/releases/tag/v0.1.1
[0.1.0]: https://github.com/VitaliiDeveloper/Screenshot-Studio/releases/tag/v0.1.0
