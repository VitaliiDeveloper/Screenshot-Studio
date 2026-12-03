# Changelog

All notable changes to `@screenshot-studio/cli` and, from 0.1.2, `@screenshot-studio/editor` are
recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `screenshots upload --store apple` takes `--key-id` and `--issuer-id`, so an upload needs no
  exported variables, and an incomplete key error names only what is missing.
- `screenshots store-key save|remove` saves a store key once from a terminal, without the editor.
- `screenshots upload` without key flags or variables uses the saved key, also one saved in the
  editor's Stores. It shows the plan and uploads only after you type `yes` in an interactive terminal.
- `--project` accepts the project folder as well as its JSON file.
- `screenshots <command> --help` lists the command's flags.

## [0.1.2] - 2026-11-30

### Added

- A `1:1` content mode for Screenshot layers (`fit: "native"`, with optional `nativeInsets`)
  places the screenshot at its source size with no resampling and crops only its edges. Export
  fails a file unless the shot's pixels arrive unchanged, and `screenshots check` reports what
  would break that before export. Projects that use it need 0.1.2 or later.
- On the first `screenshots export` in a terminal without the pinned Chromium, an installed Chrome
  or Edge is offered as an alternative to the download. The editor's missing-Chromium message
  shows both options.

### Changed

- The editor is a separate package, `@screenshot-studio/editor`, installed beside the CLI at the same
  version: `npm install --global @screenshot-studio/cli @screenshot-studio/editor`. The CLI alone
  (about 2 MB packed instead of about 16 MB) runs export, check, and every project command;
  `ss-studio`, `screenshots launch`, and `screenshots dev` print the editor's install command when it
  is missing or at another version.
- `screenshots export` and `check --render` render through a small loopback host inside the CLI
  instead of starting the editor's web server, and `screenshots setup` downloads only the Chromium
  headless shell (about 300 MB instead of about 550 MB).

### Fixed

- On Windows, `screenshots import` and `screenshots asset import` no longer fail with `EPERM`
  after copying the files.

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
