# Changelog

All notable changes to `@screenshot-studio/cli` and, from 0.1.2, `@screenshot-studio/editor` are
recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `screenshots upload --store microsoft` replaces the Windows desktop, Xbox, and HoloLens screenshots
  of a Microsoft Store listing through the Partner Center submission API, in one committed submission.
  Set the app with `screenshots publishing set --microsoft-store-id <id>` and the key with
  `--credentials <path>`, `MICROSOFT_STORE_CREDENTIALS_PATH`, or
  `screenshots store-key save --store microsoft`. See `docs/microsoft-store-upload.md`.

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

[Unreleased]: https://github.com/VitaliiDeveloper/Screenshot-Studio/compare/v0.1.2...HEAD
[0.1.2]: https://github.com/VitaliiDeveloper/Screenshot-Studio/releases/tag/v0.1.2
[0.1.1]: https://github.com/VitaliiDeveloper/Screenshot-Studio/releases/tag/v0.1.1
[0.1.0]: https://github.com/VitaliiDeveloper/Screenshot-Studio/releases/tag/v0.1.0
