# Screenshot Studio CLI

Create, localize and export product marketing screenshots for the App Store, Google Play,
Microsoft Store and the web. Run the CLI directly or connect an agent to the [MCP server](#mcp-server).
Both edit the same project as the visual editor and use its renderer for exact-size PNGs.

The Screenshot Studio Community License 1.0 in `LICENSE` allows individuals and companies of up
to 3 people to use the CLI for their own projects for free, including paid apps. Larger
companies and client work require a paid business license. For a quote or separate rights to embed
or redistribute the software, email [lavreniuk.vitalii@gmail.com](mailto:lavreniuk.vitalii@gmail.com).

For terminal, CI, or [your own agent](#agent-skill), run
`npm install --global @screenshot-studio/cli` with Node.js 22.13+. The CLI also includes an
[MCP server](#mcp-server).

To open the visual editor, install both packages and run `ss-studio`.

```bash
npm install --global @screenshot-studio/cli @screenshot-studio/editor
ss-studio
```

Only rendering PNGs needs a browser: `export --browser chrome` or `--browser msedge` uses an
installed one, and `screenshots setup` downloads the pinned Chromium headless shell once (about
300 MB), which keeps exports reproducible ([details](#browsers-and-the-chromium-download)).

The editor is the separate `@screenshot-studio/editor` package at the same version. Export, check,
and the project commands work with this package alone, which suits CI and agents; without the
editor, `screenshots` or `ss-studio` without a command and `screenshots dev` print the command
that installs it.

To try it without a global install, run
`npx -p @screenshot-studio/cli -p @screenshot-studio/editor screenshots` (the editor), then
`npx @screenshot-studio/cli export --browser chrome` to export with an installed Chrome instead of
the download; any `screenshots` command works with `npx @screenshot-studio/cli` in its place.

`screenshots <command> --help` prints that command's usage (the general usage for `init`, `export`, `check`,
`dev`, and `setup`). Flags go after the command. A flag the subcommand does not read, or an extra positional
argument, is an error.

## Contents

- [Common workflow](#common-workflow)
- [Editor](#editor)
- [Browsers and the Chromium download](#browsers-and-the-chromium-download)
- [Check and schema](#check-and-schema)
- [Export rules](#export-rules) and [fastlane layout](#fastlane-layout)
- [Screens](#screens), [elements, templates, and themes](#elements-templates-and-themes),
  [assets and fonts](#assets-and-fonts), and [project packs](#project-packs)
- [Capture from a Simulator or device](#capture-from-a-simulator-or-device)
- [Translation files](#translation-files) and [translation jobs](#translation-jobs)
- [MCP server](#mcp-server)
- Uploads: [Google Play](#upload-to-google-play), [App Store Connect](#upload-to-app-store-connect),
  [Microsoft Store](#upload-to-the-microsoft-store), and [saved store keys](#saved-store-keys)
- [Agent skill](#agent-skill)

## Common workflow

A typical session, from a new project to a translated export. The sections below cover each command.

```bash
# Create a project with local agent guidance, then open it in the editor
screenshots init --dir ./my-app-screenshots
cd my-app-screenshots
ss-studio .

# Check for problems without exporting; exits 1 on any blocker
screenshots check --render

# Export the preferred layout
screenshots export

# Import organized PNG captures into a layout, and later swap re-captured pixels in place
screenshots import ./screenshots --layout "Feature campaign"
screenshots import ./screenshots --refresh --layout "Feature campaign"

# Or capture straight from a booted Simulator or a connected Android device
screenshots capture ios --locale en --name home

# Add a starter screen, then change its copy, screenshot, and placement without editing JSON
screenshots template add iphone-starter --built-in --locale en
screenshots element list --locale en
screenshots element text <screen-id> <element-id> "Track every run"
screenshots element media <screen-id> <element-id> assets/captures/01.png
screenshots element set <screen-id> <element-id> --json '{"rotation":-6,"x":76,"y":524}'

# Add a German locale, hand the untranslated copy to a translator, and check that it fits
screenshots locale add de --from en
screenshots translate export --locale de --out translations/de.csv
screenshots translate import translations/de.csv --render

# Print the project file's JSON Schema for editors and agents (check stays authoritative)
screenshots schema > screenshots.schema.json
```

## Editor

`ss-studio` is another name for `screenshots`; both run the same CLI. With no command it starts the editor at `http://localhost:4747` and opens the project
library in your browser, where **New project** and **Import** create projects. Running it again
while the editor runs opens the same editor instead of starting a second one, and the fixed address
keeps the editor's layout and agent choice between launches. If another program holds port 4747,
the editor starts on a free port with a warning, and those settings start from defaults for that
run. `--port <port>` picks the port (and fails if another program holds it); `--no-open` skips the
browser, which also stays closed when `CI` is set or output is not a terminal. `--app` opens the
editor in its own window without tabs or an address bar, in Chrome, Edge, Chromium, or Brave (Edge
on Windows), and falls back to a tab with a warning when none is installed. That browser keeps its
own copy of the editor settings when it is not your default browser. The editor keeps running after
you close the tab: stop it with Ctrl+C in its terminal.

Managed projects, recent projects, agent consents, and store keys live in the per-user data folder
(`~/Library/Application Support/screenshot-studio` on macOS, `$XDG_DATA_HOME/screenshot-studio` or
`~/.local/share/screenshot-studio` on Linux, `%LOCALAPPDATA%\screenshot-studio` on Windows), or in
`SCREENSHOT_STUDIO_DATA_ROOT` when it is set.

To work on a project in a folder in place, without copying it into the library, pass the folder:

```bash
cd ./my-app
ss-studio .
```

`ss-studio .` opens the folder's `app-store-screenshots.json`, or the one in its `screenshot-studio`
subfolder, in the editor that is already running, or starts the editor first, and adds the project
to the library's recent projects. When the folder has no project, a terminal run offers to create
one: in the folder itself when it is empty, otherwise in `./screenshot-studio`, so an app repository
keeps its own files. Without a terminal, or with `CI` set, it prints the `screenshots init` command
instead. A folder must be written as a path (`.`, `./name`, `../name`, or an absolute path) so it
never reads as a command. `screenshots dev --project <path>` still starts an editor pinned to one
project on a random port.

Project commands use the `app-store-screenshots.json` in the current folder, or the one `--project`
names: the file itself, or a folder that holds it directly or in a `screenshot-studio` subfolder.

## Browsers and the Chromium download

`screenshots setup` downloads the Chromium headless shell (about 300 MB, in Playwright's shared per-user
cache) with the Playwright version this CLI depends on, and is safe to re-run. `export` offers the
same download on first use when run in a terminal and, when Chrome or Edge is installed, the choice
to export now with that browser instead, naming it in the summary; in CI or piped runs it exits
with the install command instead. Exporting from the editor without the download shows both
options. On Linux, Chromium may also need Playwright's system packages.

Only rendering needs the download: `export`, `check --render`, `translate import --render`,
`upload`, and export from the editor. The editor and every other command run without it. In a terminal,
`ss-studio` and `screenshots dev` offer the download when it is missing and start the editor whether
or not you accept.

To skip the download, pass `--browser chrome`, `--browser msedge`, or `--browser auto` (the
downloaded Chromium if present, otherwise installed Chrome, then Edge) to `export`, or set
`SCREENSHOTS_BROWSER`; the flag wins. System browsers are opt-in because exports are only
reproducible against the pinned Chromium: they run full headless Chrome rather than Playwright's
headless shell, so output can differ even at the same Chromium version, and Chrome and Edge
auto-update, which can change text rendering between exports.

Interactive runs of the installed package make at most one request a day to the public npm registry
(`registry.npmjs.org/@screenshot-studio/cli/latest`) and print a one-line notice when a newer version
exists. Nothing is sent but the request itself, and failures are ignored. Disable it with
`SCREENSHOTS_NO_UPDATE_CHECK=1` or `NO_UPDATE_NOTIFIER=1`; it is skipped when `CI` is set or output
is not a terminal. Homebrew installs never check: `brew outdated` lists a new version once the tap
has it.

## Check and schema

`screenshots check [--layout <id>] [--render] [--strict] [--json]` validates a project without
exporting: the editor's Issues (screen missing in a locale, image missing from the project folder,
characters a built-in font cannot draw, and with `--render` text overflow measured in the export render
host) plus export preflight (fonts that are unregistered or missing on disk, unknown sizes, artboards
that cannot scale, export paths that are not portable, Android tablet screen counts, an App Store size
whose screens differ in count or order from the primary size, a repeated Feature Graphic). It prints
the checked layout, then one line per issue, and exits 1 on any blocker; `--strict` also fails on
warnings. `--render` needs the same Chromium builds as `export` and fails the same way without them;
while a font blocker remains it skips text measurement and reports `"textMeasured": false`. A failure
that is not a report (missing project, unknown `--layout`, bad `--store-specs`, render-host error)
exits 2 and prints no `--json` report, only an error on stderr, so CI can tell a check that could not
run from a project with blockers.

`screenshots schema` prints the JSON Schema (draft 2020-12) of `app-store-screenshots.json` to
stdout for editors and agents that edit the JSON directly. It is generated from the same strict schema
the CLI enforces and rejects unknown keys, but JSON Schema cannot express the cross-field and
cross-reference rules (unique ids, layout and variant references, screen set policies, one direction
per locale, portable paths); `screenshots schema --help` lists them. `screenshots check` remains the
authoritative validation. Attach it through an editor-side mapping, for example VS Code's
`json.schemas` pointing at a file written by `screenshots schema > screenshots.schema.json`. Never add
a `$schema` key to the project document: the strict schema rejects it as an unknown key.

`screenshots migrate [--dry-run]` rewrites a project saved with an older schema version in the current
one, under the same lock as every project write. It prints each step and each changed field (`+`
added, `-` removed, `~` changed), including the defaults that validation fills in; `--dry-run` prints
the same report and writes nothing. A project already at the current version is left as it is. Every
other command refuses an older project and points here, and the editor asks before it updates one. A
project from a newer version fails with advice to update the CLI.

## Export rules

Layout-aware commands require `--layout <id-or-full-name>` when a project has more than one layout.
`dev`, `screen`, `check`, `export`, `import`, `capture`, `template`, `upload`, and `mcp` accept
`--store-specs <path>` to override the packaged `store-specs.json`. Bundle export writes every locale
root at its device lead target plus its explicit persisted variants at their own targets. A
single-screen export resolves an explicit `--size` first, then the screen’s persisted `storeTargetId`,
then its device lead target.

A default or `web-share` bundle publishes every slide that renders. Each other slide gets a `Failed:` line
with its reason, screen id, size, and locale, and the command exits 1. A missing image, an unknown size, and
an artboard that cannot scale each fail only their own slide; in a connected layout, a missing image also
fails each slide its layer reaches. A file whose header is valid but whose pixel data is damaged can still
load and is not detected. Unresolved fonts and missing font files stop the whole bundle. If no slide can be
written, nothing is. The fastlane profile and store uploads are all-or-nothing.

`export --screen <id>` writes `<platform>-<device>-<size>-locale-<locale>.<screen id>.png`. If the screen
cannot scale to `--size` and has a variant of that size, the error names the variant's screen id. An
unfiltered default bundle also lists up to 20 generated PNGs in the output folder that it did not write; it
never deletes them.

`screenshots export --profile web-share` packages the same rendered PNGs into a portable local-only
static review/campaign directory and ZIP. Web Share is independent of the Web platform.

Inside a run the editor started, `export` and `check --render` ask that editor to render, because the
agent's sandbox cannot start a browser. They take the same flags except `--project`, `--out`, and
`--browser`: the editor fixes the project, writes to its `export/` folder, and uses the pinned Chromium.

### fastlane layout

`screenshots export --profile fastlane` writes the same store-ready PNGs into the tree that
[fastlane](https://docs.fastlane.tools) reads, under one `fastlane/` folder in `--out`:

- App Store screens go to `fastlane/screenshots/<locale>/<NN>_<screen>_<device>-<size>.png`. `fastlane
  deliver` reads every device class from one flat locale folder and picks the class by pixel size, so
  the name carries the device and size to stay unique. Vision Pro names contain `vision`, which deliver
  needs to tell 3840×2160 apart from Apple TV, so the `--out` path itself must not contain `vision`
  when it holds Apple TV 4K screens: deliver checks the whole path. deliver merges a size's portrait
  and landscape files into one set, and iPad 13 with 12.9 (a 2048×2732 iPad lands in the 13" set);
  App Store Connect keeps at most 10 screenshots per set.
- Google Play screens go to `fastlane/metadata/android/<locale>/images/<slot>/<NN>.png`, where the
  slot is `phoneScreenshots`, `sevenInchScreenshots`, `tenInchScreenshots`, `tvScreenshots`, or
  `wearScreenshots` by output family. The Feature Graphic becomes `images/featureGraphic.png`.
- Project locales map to store codes: an exact store code (`en-US`, `uk`, `zh-Hans`) is kept, a bare
  language with one store code (`de` → `de-DE`) or a common default (`en` → `en-US`, `es` → `es-ES`,
  `fr` → `fr-FR`) is expanded, and anything else, such as `pt` or `zh`, stops the export before
  rendering. App Store Connect and Google Play use different code lists (`ja` vs `ja-JP`).
- Windows, Web, Chromebook, Automotive, and XR sizes have no fastlane upload slot; the export skips
  them and prints one summary line.

Then `fastlane deliver --skip_binary_upload --skip_metadata` and `fastlane supply
--skip_upload_apk --skip_upload_aab --skip_upload_metadata --skip_upload_changelogs` upload the
screenshots with your own store credentials. Run from the `--out` folder, they read
`./fastlane/screenshots` and `./fastlane/metadata/android` by default; elsewhere, pass
`--screenshots_path` / `--metadata_path`. fastlane uploads
every image it finds there, so export into a clean folder, and add `--overwrite_screenshots` to
deliver to replace the screenshots already in App Store Connect instead of appending to them.

The tree is all-or-nothing, because fastlane uploads whatever it holds. If any selected slide fails, the
export lists every failed one, writes and removes nothing, and exits 1.

## Screens

Use the second column of `screenshots screen list` as the screen id. Renaming a project changes
its display name in the document. Renaming a screen keeps its id, size variants and references.
Pass `--layout <id-or-name>` for a screen in a project with several layouts.

```bash
screenshots project rename "Summer release"
screenshots layout rename default "Summer campaign"
screenshots screen rename hero "Welcome"
```

`screenshots locale direction ar --to rtl` switches all screens in the locale, swaps left and
right text alignment and mirrors the design. Add `--preserve-geometry` to correct the text
direction and alignment in place, keeping positions, rotations, gradients and shadows.

`screen add --size` accepts only a device lead target. `screen migrate-lead --platform <platform>
--device <device> --from <previous-size>` explicitly moves every layout's primary screens authored at
a former lead onto the current lead, keeping each original as a `<previous-size>` variant; it refuses
ambiguous families and is a no-op once nothing is left to move. `screen rm <id>` protects the last locale
primary. Under the default independent policy it preserves paired exact-size screens as standalone;
`screen rm <id> --cascade` explicitly removes a primary together with its paired variants. `screen fill-sizes
<id>` copies a primary screen's background and fitted layers into the paired exact sizes that have no
layers, and never overwrites a size that has any. `screen copy <id> --locale <locale>` copies one screen into another locale. `screen add-size <id> --size <target-id>` adds an exact
size to a slot (to every slot under **Sync sizes**), `screen rm-size <id> --size <target-id>` removes that
size from the whole platform, device, and locale family (independent slots that also have it need
`--cascade`), and `screen sync-sizes <id> --mode
<synchronized|independent>` changes the family's policy. `screen reorder --to` counts every screen of the
layout, or only the family's primary screens under **Sync sizes**. Screen mutations
use the core persisted slot policy: independent exact-size rows remain
independent, while **Sync sizes** mirrors logical add/delete/order across created sizes without sharing
screen content.

## Elements, templates, and themes

Templates, themes, copy, and media have their own commands, so an agent or script can work without
hand-editing the project JSON. Each mutation takes the project lock and validates the complete strict
Project before an atomic write:

- `template list` and `template add <id> --locale <locale> [--built-in|--pack]` add one screen from
  a built-in starter or a project-local `templates/<id>.json`, or, with `--pack`, every screen of a
  built-in screen pack in a single write, printing their ids. A missing project template never falls
  back to a built-in one, or the other way round. `template list` also prints built-in screen packs
  as `built-in-pack <id> <platform>/<device> <style> <screen count> <name>`, where style is the id of
  the Design pack the screens were baked from. `--pack` and `--built-in` are mutually exclusive. In a
  Chinese, Japanese, or Korean locale with a matching registered font, added text uses that font.
- `theme list` and `theme set <id> [--built-in|--pack]` apply a project-local `themes/<id>.json`
  theme, a built-in Design Pack, or with `--pack` a project Design pack. A Design Pack also replaces
  every screen background in the layout.
- `element list [--screen <id>] [--locale <locale>]` prints every leaf with its id, type, role,
  JSON-quoted text, or media path. It prints nothing when no screen matches.
- `element text <screen> <element> [--all-sizes] [--markup [--color <hex>[,<hex>...]]] [--] <content>` replaces one text leaf's content.
  With `--markup`, brackets set colour highlights (`Track every [run]`; `\[`, `\]` and `\\` are
  literal). Colours come from the layer's highlights in order, then from the layers it pairs with in
  the base locale and on the primary size; `--color` sets them instead, and its last colour repeats. Without it, highlights stay on text the edit leaves unchanged.
  `--all-sizes` also writes the matching layer on every other exact size of the slot, in one locked
  write, and reports any size it skips because the layer structure diverged or the layer or its
  group is locked. A `--` terminator makes every following argument positional, so copy can start with `--`.
- `element media <screen> <element> <path>` assigns an existing project-relative PNG, JPEG, or WebP
  file to a screenshot, image, or device-frame leaf. On a device frame this is the screenshot inside
  the frame; the frame preset and geometry stay unchanged.
- `element get <screen> <element>` and `screen show <id> [--json]` print the full element or screen as JSON.
- `element set <screen> <element> [--all-sizes] --json '<patch>'` applies the same per-type field patch as the
  editor inspector, including nested group children. Unknown fields are rejected, `null` removes
  `role`, `shadow`, `gradient`, `stroke`, `crop`, `blur`, or a device frame's `assetUrl`, text fonts must be registered, and `assetUrl` must name
  an existing project image. Resizing a group scales its children like the editor does.
  With `--all-sizes` the patch may hold only `x`, `y`, `width`, `height`, `rotation`, and `opacity`,
  and it also applies to the matching layer on every other exact size of the slot.
- `element add <screen> --type <text|shape|screenshot|image|icon|device-frame> [--json '<props>']`
  appends a core-default element on top of the stack, then applies the props as a patch.
  Screenshot and image elements need an `assetUrl`. A `device-frame` takes a `deviceType` preset id,
  including the realistic `phone-island-dark`, `phone-island-silver`, `phone-pinhole-dark`,
  `phone-pinhole-silver`, `tablet-slim-dark`, `tablet-slim-silver`, and `tablet-widescreen-dark`;
  without a `width` or `height` it gets the preset's own aspect ratio.
- `element bezel <screen> <bezel-image> --screenshot <path> [--screen-area x,y,width,height] [--screen-radius <px>] [--x <px>] [--y <px>] [--width <px>]`
  adds a **Device bezel** group: a `fit: cover` screenshot under your own transparent-screen bezel
  image (a project PNG or WebP). The screen opening is detected from the transparent pixels around the
  image center unless `--screen-area` gives it in bezel-image pixels; `--x`, `--y`, and `--width`
  place the device in artboard pixels (default: 80% of the artboard height, centered). Detection
  stops with a reason when the center is opaque, the opening reaches the image edge, or it is too small.
- `element rm <screen> <element>` removes a leaf or group; removing a group's last child removes the group.
- `screen set <id> --background '<json>'` replaces one screen's solid, linear-gradient, or image background.

Bezel artwork, preset geometry, and image-quality guidance are in
[Device frames](https://github.com/VitaliiDeveloper/Screenshot-Studio/blob/main/docs/device-frames.md).

## Assets and fonts

- `asset import <file> [--width <px>]` copies a PNG, JPEG, WebP, or SVG file of 25 MB or less into
  `assets/imported/` and prints its project path. An SVG is rasterized to PNG, because the renderer
  draws only raster images: `--width` sets the PNG width (default: the SVG's own size), links to other
  files or URLs inside the SVG are ignored, and embedded `data:` images still render. `--width` on a
  raster file is an error. A relative `<file>` resolves from the current directory.
- `asset auto-crop <file> [--threshold 0..255]` and `asset remove-background <file> [--background
  RRGGBB] [--tolerance 0..255]` write a processed copy of a project image to `assets/processed/`.
- `font add <file> --family <family> [--weight <100..900>]` copies a font file into `assets/fonts/`
  and registers it, and `font add --google <family> [--weight <100..900>]` downloads one weight of a
  Google Fonts family there once. `font list` prints the registered fonts and
  `font rm <family> [--weight <100..900>]` removes one.
- `font apply <family> --locale <locale>` sets every text layer of that locale that uses a built-in
  font in the registered `<family>`, at its closest registered weight. Text already in a project font
  stays as it is.

The built-in fonts draw Latin, Cyrillic, Greek, Arabic, and Hebrew from bundled files; a Chinese,
Japanese, or Korean locale registers a Noto font, and `check` reports a `missing-glyphs` warning with
the commands to run. See
[Typography](https://github.com/VitaliiDeveloper/Screenshot-Studio/blob/main/docs/typography.md).

## Project packs

A project can carry its own packs in a `packs/` folder next to `app-store-screenshots.json`. Each
pack is `packs/<id>/` with one manifest: `screen-pack.json` for a screen pack or `design-pack.json`
for a Design pack, in the same shape as the built-in packs. Screen pack images live inside the pack
folder and are referenced by paths relative to it. Paths that leave the folder, including through a
symbolic link, are rejected.

`template export-pack <layout> --out packs/<name> [--locale <locale>] [--force]` creates a screen pack
from a layout: it writes the manifest and copies every image the screens use. It exports the layout's
main screens for one locale (default the first screen's) and one output family. `--out` is relative
to the project folder and must be `packs/<name>`. An existing pack is overwritten only with `--force`,
file by file: files the new export does not write are kept. Pack images must be PNG, JPEG, or WebP
files of 25 MB or less, like uploaded images.

Project packs appear next to the built-ins with a **Project** badge in the editor's **Design packs**
dialog, and as `project-pack` lines in `template list` (screen packs) and `theme list` (Design packs).
A pack that fails validation is listed as an `invalid-pack` line, or a warning in the dialog, with the
file and the reason. Apply one with `template add <id> --pack --locale <locale>` or
`theme set <id> --pack`. Applying a screen pack copies its images into `assets/packs/<id>/`, so the
project keeps working without the `packs/` folder. Packs do not carry fonts: register any custom font
a pack uses before you apply it.

## Capture from a Simulator or device

```bash
screenshots capture devices [--json]
screenshots capture ios --locale <locale> --name <name> [--udid <udid>] [--device <device>] [--layout <id>] [--refresh]
screenshots capture android --locale <locale> --name <name> [--serial <serial>] [--device <device>] [--layout <id>] [--refresh]
```

`capture` takes a screenshot of a booted iOS Simulator (macOS with Xcode only) or a connected Android
device or emulator (`adb` from Android SDK Platform-Tools, on any OS) and imports it exactly as
`screenshots import` would read `<platform>/<device>/<locale>/<name>.png`: a new primary screen at the
capture size, or with `--refresh` new bytes for the screens that already use that capture. `capture
devices` lists booted simulators and adb devices with their state and doubles as a setup check.

`--udid` or `--serial` picks a device when more than one is ready. `--device` sets the output family
(iOS: `iphone`, `ipad`, `tvos`, `watchos`, `visionos`; Android: `phone`, `tablet-7`, `tablet-10`,
`chromebook`, `tv`, `wear`, `automotive`, `xr`); without it the family is inferred, except that an
Android tablet always needs `--device tablet-7` or `tablet-10`. Locale and name are 1 to 64 letters,
digits, dots, hyphens, or underscores. Tools run without a shell, with timeouts and an output cap, and
the project changes only through the import transaction and its lock. Requirements, inference rules,
and every error are in
[Capture](https://github.com/VitaliiDeveloper/Screenshot-Studio/blob/main/docs/capture.md).

## Translation files

`copy export [--locale <a,b>] --out <file> [--force]` writes one row per text layer of the base
locale (the first locale in screen order): `screen`, `element`, `source`, then one column per target
locale. `--locale` takes a comma list (`de,ar`); a repeated `--locale` keeps only the last value.
`.csv` (written with a byte-order mark for spreadsheets) or `.json` is picked by the file extension,
a relative `--out` resolves against the current directory, and an existing file is replaced only
with `--force`. The file cannot be the project document, its lock file, or anything under `assets/`.

`copy import <file>` changes only text content, so geometry and RTL direction stay as they are.
Every non-empty cell overwrites the target text, so export only the locales being translated and do
not edit them in the editor meanwhile. Empty cells are left alone. A row whose `source` no longer
matches the project is skipped with a warning (`--force` writes it anyway), locked layers and layers
in locked groups are skipped, and an unknown row key aborts without writing anything. Target cells
are matched by name and position, never guessed: a locale is skipped when its screens were
reordered, renamed, added or removed, or when its layer structure differs. Both commands accept
`--layout` and `--json`.

## Translation jobs

`translate` is the default way to translate one target locale; `copy` stays for review or bulk edits
across several locales.

```bash
screenshots translate status [--locale <code>[,<code>...]] [--layout <id>] [--json]
screenshots translate export --locale <code> --out <file.csv|file.json> [--all] [--layout <id>] [--force] [--json]
screenshots translate import <file.csv|file.json> [--dry-run] [--render] [--strict] [--force] [--layout <id>] [--json]
```

- `status` counts, for every locale except the base, the strings that are translated, untranslated
  (still the source text, or empty), unmatched (no unambiguous target layer), or locked.
- `export` writes a job for one locale: by default only untranslated rows with an empty translation
  cell, or with `--all` translated rows too, prefilled. Each row carries the target screen and layer
  ids and the box facts a translator needs: box size, font size, line height, `max_lines`, and a
  length hint. It follows the same output rules as `copy export`.
- `import` writes every non-empty translation under the `copy import` rules, then reports fit:
  `line-limit` (more hard lines than the box holds) is an error, `length-risk` and `whitespace` are
  warnings, and `--render` measures each imported layer with the export renderer and reports
  `text-overflow`. `--dry-run` writes nothing, `--strict` also fails on warnings and skipped rows, and
  `--force` writes rows whose source changed.

`import` exits 0 when there are no fit errors, 1 when it wrote translations but found fit errors (or,
with `--strict`, warnings or skipped rows), and 2 when it did nothing: bad arguments, a malformed file,
an unknown row key or locale, or with `--render` a browser that could not be readied before the
write. No AI provider, translation service, or network connection is involved, and nothing about the
job file is stored in the project. File formats and fit rules are in
[Localization](https://github.com/VitaliiDeveloper/Screenshot-Studio/blob/main/docs/localization.md).

## MCP server

By default, your MCP client can edit, translate, and export an existing project. For example,
register Screenshot Studio in Claude Code from the repository where you want to use it.

```bash
claude mcp add --scope local screenshot-studio -- screenshots mcp --project "/absolute/path/to/project"
```

For review without edits, imports, or exports, append `--read-only` to the command above.
The client starts the server with these options.

```text
screenshots mcp [--project <file-or-folder>] [--store-specs <path>] [--read-only]
```

`mcp` runs a [Model Context Protocol](https://modelcontextprotocol.io) server on stdio for MCP clients
such as Codex, Claude Code, Claude Desktop, Antigravity, and Grok Build. stdout
carries the protocol and everything else goes to stderr. Its tools call the same functions as the
CLI commands: reads (`inspect_project`, `check_project`, `list_issues`, `get_screen`, `list_elements`,
`get_element`, `list_themes`, `list_templates`, `get_project_schema`, `translation_status`,
`get_guide` for the art-direction, critic, and translation guides), `export_screenshots` into
`<project>/export`, and edits for elements, screens, locales, themes, templates, and publishing ids,
each validated and written under the project lock. Its prompts (`make_it_sell`, `write_store_copy`,
`translate` with a `locale`, and the read-only `critique`) start the Agent panel's requests from the
client's prompt menu.

`--project` pins every tool to one project; without it each tool takes an optional `project`
argument that resolves from the folder the client starts the server in.
Run `screenshots setup` for rendered checks and default exports.
Exports can also use a configured system browser. The server never downloads Chromium.
There is no upload or store-key tool. The server sets
`SCREENSHOT_STUDIO_AGENT=1` for itself, and it removes store credential variables from its
environment.

Configuration for each client, including the `cmd /c` wrapper Windows clients need, and the full tool
table are in [MCP server](https://github.com/VitaliiDeveloper/Screenshot-Studio/blob/main/docs/mcp.md).

## Upload to Google Play

`screenshots upload --store google [--layout <id>] [--dry-run] [--json] [--changes-not-sent-for-review]`
replaces the project's Google Play screenshots directly, with no fastlane or Ruby. It is a human-only
action: run it yourself in a terminal or CI job.

The editor runs the same upload (**Stores**, export, **Upload to store**). With a saved key this command
needs no key flag or variable; see [Saved store keys](#saved-store-keys).

1. Store the app's package name in the project (identifiers only, never keys):
   `screenshots publishing set --google-package com.example.app`. `publishing show` prints it and
   `publishing clear google` removes it; `--apple-app-id <id>` and `--microsoft-store-id <id>` are
   stored the same way for the App Store Connect and Microsoft Store uploads below.
2. Point `GOOGLE_PLAY_SERVICE_ACCOUNT_PATH` (or `--service-account <path>`) at the JSON key of a
   service account that has release access to the app in Play Console. The key is read from that file
   only; it never goes into the project, a flag value, or the output.
3. Run `screenshots upload --store google --dry-run` to see the plan, then without `--dry-run` to
   upload.

The plan uses the fastlane locale and slot mapping above. Each slot with project screens
(`phoneScreenshots`, `sevenInchScreenshots`, `tenInchScreenshots`, `tvScreenshots`,
`wearScreenshots`, `featureGraphic`) is replaced as a whole, in project screen order; every other slot
and every other store locale is left as it is. A slot with more than 8 screenshots (or more than one
Feature Graphic) stops the command before anything is rendered or sent. `--dry-run` is offline: it
needs no credentials, renders nothing, and opens no edit, so it says "replaces every current image"
instead of a count. It still checks that every artboard scales to its store size and prints export
preflight warnings (such as Android tablet screen counts) on stderr, as a real upload does.

A real upload exchanges the key for an access token first, so a revoked key fails before rendering.
It then renders through the ordinary bundle export, opens one Play edit, checks that every planned
locale already has a store listing, lists the touched slots, deletes their images, uploads the new
PNGs, and commits the edit once. Any failure before the commit abandons the edit, so Google Play is
unchanged. Each request times out after 60 seconds and nothing is retried; every step only changes
the uncommitted edit, so running the command again after a failure starts cleanly. If the commit
request gets no response, the command says the outcome is unknown; check Play Console before running
it again. Failures exit 1 with an error on stderr and no `--json` report.

Add `--changes-not-sent-for-review` when Play rejects the commit because the app's changes cannot be
sent for review automatically, which typically follows an earlier review rejection. The edit is then
committed with `changesNotSentForReview=true`: Play adds it to the changes waiting in Play Console and
reviews nothing until you send them for review there.

Agents the editor starts carry `SCREENSHOT_STUDIO_AGENT=1` and none of the credential variables;
`upload` refuses to run when that variable is set, even with `--dry-run`. This guards against an
accidental run, not a determined agent; agents you start yourself in a terminal carry no marker and
are kept from uploading only by the project guide and, with a saved key, by the confirmation below.

## Upload to App Store Connect

`screenshots upload --store apple [--layout <id>] [--version <string>] [--dry-run] [--json] [--key-id <id>] [--issuer-id <id>] [--key-path <path>]`
replaces the project's App Store screenshots through the App Store Connect API, with no fastlane. It is
human-only and refuses to run under `SCREENSHOT_STUDIO_AGENT`, even with `--dry-run`, like the Google
command.

The editor runs the same upload (**Stores**, export, **Upload to store**). With a saved key this command
needs no key flag or variable; see [Saved store keys](#saved-store-keys).

1. Store the numeric Apple ID of the app: `screenshots publishing set --apple-app-id 1234567890`.
2. Create an App Store Connect API key with the App Manager role. Pass `--key-id`, `--issuer-id`, and
   `--key-path` (the downloaded `.p8` file), or set `APP_STORE_CONNECT_KEY_ID`,
   `APP_STORE_CONNECT_ISSUER_ID`, and `APP_STORE_CONNECT_KEY_PATH`; a flag wins over its variable. The key is read from that file only; the command signs a short-lived ES256
   token from it and never writes the key or the token to the project, a flag value, or the output.
3. Run `screenshots upload --store apple --dry-run` to see the plan, then without `--dry-run`.

Each App Store target in `store-specs.json` names its App Store Connect display type, so a screen
uploads into the set of its target: iPhone 6.9 into `APP_IPHONE_67`, 6.5 into `APP_IPHONE_65`, 6.3
into `APP_IPHONE_61`, 6.1 into `APP_IPHONE_58`, iPad 13 and 12.9 into `APP_IPAD_PRO_3GEN_129`, iPad 11
into `APP_IPAD_PRO_3GEN_11`, Mac into `APP_DESKTOP`, Apple TV into `APP_APPLE_TV`, Vision Pro into
`APP_APPLE_VISION_PRO`, and Apple Watch Ultra, Series 11, 9, 6, and 3 into `APP_WATCH_ULTRA`,
`APP_WATCH_SERIES_10`, `_7`, `_4`, and `_3`. A landscape target uploads into the same set as its
portrait twin. iPhone Duo targets have no display type in the API and are listed as skipped with the
reason. Locales use the fastlane mapping above. A set takes one size, so when screens of two sizes
fill the same display type (for example an iPad 13 root with a 12.9 variant, Watch Ultra 3 and Ultra
2, or Apple TV 4K and HD), the family's lead size from `store-specs.json` is uploaded, or a root
screen's size where the lead is not among them, and the other screens are listed as skipped with
both sizes named; the command stops only when neither applies. A set with more than 10 screenshots
stops the command before anything is rendered or sent. `--dry-run` is
offline: it needs no key, renders nothing, and contacts nothing, but checks artboards and prints
preflight warnings like a real upload.

iPhone, iPad, and Watch sets belong to the app's iOS version; Mac, Apple TV, and Vision Pro sets to
its macOS, tvOS, and visionOS versions. For each platform the plan touches, the command lists the
app's editable versions (Prepare for Submission, Ready for Review, Developer Rejected, Rejected,
Metadata Rejected, Waiting for Review, Invalid Binary). A platform with one editable version uses it.
On a platform with several, `--version <string>` picks one by its version string, so Mac and iOS
version numbers may differ; without a match, or with no editable version, the command stops and
lists them. Every
planned locale must already have a localization on that version. These reads happen before
rendering, so a bad key, an ambiguous version, or a missing localization stops the command with
nothing changed.

App Store Connect has no edit to commit, so the upload is not atomic. Sets are replaced one at a time
in plan order: a missing set is created, its current screenshots are deleted, each new PNG is
reserved, uploaded in the parts App Store Connect asks for, and committed with its MD5 checksum, and
the command then waits (up to 5 minutes per screenshot) until App Store Connect reports each one
processed. The first failure stops the run, and the report gives every set's state:

- `replaced`: its old screenshots are gone and every new one finished processing.
- `partial`: some change reached the set (or a request got no response) before it failed, so the set
  may be empty or half filled; upload again or fix it in App Store Connect.
- `failed`: the first change to the set was rejected, so the set is as it was.
- `untouched`: the run stopped before reaching the set.

The report goes to stdout (also with `--json`), and the command exits 1 unless every set is
replaced. Requests time out after 60 seconds and nothing is retried; running the command again
replaces each set from scratch. Errors before any change exit 1 with the error on stderr and no
report. A custom `--store-specs` catalog without `appStoreConnect` on a target is still valid; that
target is skipped with a reason.

## Upload to the Microsoft Store

`screenshots upload --store microsoft [--layout <id>] [--dry-run] [--json] [--credentials <path>]`
replaces the Windows screenshots of an existing Microsoft Store listing through the Partner Center
submission API. It is human-only and refuses to run under `SCREENSHOT_STUDIO_AGENT`, even with
`--dry-run`. The editor does not offer this store yet.

1. Store the app's 12-character Store ID (Partner Center → Product identity):
   `screenshots publishing set --microsoft-store-id 9NBLGGH4R315`. `publishing clear microsoft`
   removes it.
2. Put the `tenantId`, `clientId`, and `clientSecret` of an Azure AD application with the Manager role
   in Partner Center into a JSON file outside every project folder, and pass it with
   `--credentials <path>` or `MICROSOFT_STORE_CREDENTIALS_PATH`, or save it with
   `store-key save --store microsoft --credentials <path>`.
3. Run `screenshots upload --store microsoft --dry-run` to see the plan, then without `--dry-run`.

The app needs a published submission, and every uploaded language needs an existing Store listing;
the upload changes images only. `windows/desktop` screens go to `Screenshot` (up to 10 per listing),
`windows/xbox` to `XboxScreenshot`, and `windows/holographic` to `HoloLensScreenshot` (up to 8 each).
Each touched slot is replaced as a whole; other image types, slots, and listings stay as they are.
The upload refuses an app with an in-progress submission, renders the bundle, creates one submission
copied from the last published one, uploads one ZIP archive, and commits it once. Any failure before
the commit deletes the created submission, so the live listing never changes part-way; an unknown
commit outcome is reported, not cleaned up. Only packaged (MSIX) apps are supported. Prerequisites,
locale matching, and every failure mode are in
[Microsoft Store upload](https://github.com/VitaliiDeveloper/Screenshot-Studio/blob/main/docs/microsoft-store-upload.md).

## Saved store keys

```bash
screenshots store-key save --store apple --key-id <id> --issuer-id <id> --key-path <path>
screenshots store-key save --store google --service-account <path>
screenshots store-key save --store microsoft --credentials <path>
screenshots store-key remove --store <apple|google|microsoft>
```

`store-key save` checks the key file and copies it into `store-credentials/` in the per-user data
folder (or `SCREENSHOT_STUDIO_DATA_ROOT`), replacing the saved key of that store. The installed
editor's **Stores** uses the same folder for Apple and Google keys. `store-key remove` deletes the
saved copy; your original file stays where it is. Both are human-only: they need an interactive
terminal, refuse to run under `SCREENSHOT_STUDIO_AGENT`, and saving is refused when the folder would
be inside a project.

Saved keys are plain files. Every save first makes the key folder private to your account and saves
nothing when it cannot:

- **Linux and macOS.** The data folder and every folder above it must belong to you or root and must
  not be writable by other users (sticky folders such as `/tmp` excepted); group write on your own
  folders is accepted on Linux but refused on macOS, where all local users share the `staff` group.
  The key folder must be a real folder owned by you, is tightened to `0700`, and key files are `0600`.
  A file system that reports every file as writable by everyone, such as FAT or `/mnt/c` under WSL, is
  refused.
- **Windows.** The key folder's access list is replaced with one full-control entry for your account,
  inheritance is removed, and you become its owner. Saving is refused when the folder is a symbolic
  link or junction, when another entry remains, or when the drive has no file permissions, such as a
  FAT32 or exFAT USB drive or some network shares.
- **Every system.** Removing a key is refused when the key folder is a symbolic link or junction.

When no key flag or variable of the chosen store is given, `upload` uses the saved key.
An editor run from a repository checkout saves keys under its launch folder instead, where the command
does not look unless that variable names it. A partly given key is an error and is never completed from
the saved one.

A saved key always asks: after rendering and before the first change in the store, the command prints
the plan on stderr and uploads only when you type `yes`; anything else, Ctrl+C included, cancels with
nothing changed and exit code 1. No flag skips the question, and without an interactive terminal the
saved key is refused, so CI passes its key explicitly. Uploads with an explicit key do not ask. The
question guards against an accidental run; it does not stop a program of your user account that
controls a terminal or reads the key file. Any program running as your user, and any administrator,
can read saved keys; remove a key you no longer need and revoke it in the store console if it may
have been exposed.

## Agent skill

The CLI works on its own. To use it from Codex, Claude Code, Antigravity, or Grok Build,
install the shared skill from GitHub and select your agents.

```bash
npx skills add VitaliiDeveloper/Screenshot-Studio --skill screenshot-studio -g
```

Ask your agent to design a set from your app captures, review the exported images as a critic,
or localize the copy. Use `screenshots setup` before rendered checks or visual review.
The editor's Agent panel loads the bundled copy from `runtime/skills/screenshot-studio`
automatically. The CLI writes a project-specific `AGENTS.md` and `CLAUDE.md` on `init`.

See [agent setup](https://github.com/VitaliiDeveloper/Screenshot-Studio/blob/main/docs/agents.md)
for explicit invocations, project-only installs, local copies, updates and removal.

Node.js 22.13 or newer is required. The package is local-first and does not include an AI provider.
The package carries its `LICENSE`, `NOTICE`, and generated third-party notices. Upgrade
with `npm install --global @screenshot-studio/cli@latest @screenshot-studio/editor@latest` and remove
them with `npm uninstall --global @screenshot-studio/cli @screenshot-studio/editor`; projects,
exports, and the shared Chromium cache stay. See
[Releasing](https://github.com/VitaliiDeveloper/Screenshot-Studio/blob/main/docs/releasing.md) for
limitations and the release process.
