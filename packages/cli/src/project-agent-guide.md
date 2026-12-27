# AGENTS.md — Screenshot Studio project

This directory is a screenshots project, not the Screenshot Studio application source. Work through
the strict `app-store-screenshots.json` contract and the `screenshots` CLI. Keep the project usable
without an agent: agent assistance generates ordinary copy, layout literals, and localized assets.

## Read by task

Always read "Command spelling", "Source of truth and guardrails", "Check before export", and
"Completion checklist". Then read only what the task needs:

| Task | Also read |
|---|---|
| Copy or headlines | "Recipe: generate or refresh copy" |
| Layout, restyle, or product marketing | "Enforced v1 shape", "Recipe: lay out slides" |
| A ready-made look (screen packs, themes, Design packs) | "Recipe: choose a style", "Recipe: apply a theme or design pack" |
| Translation | "Recipe: translate a locale" |
| Captures, images, or assets | "Recipe: replace a screenshot or image", "Recipe: import PNG captures", "Recipe: process a local asset" |
| Direct JSON edits | "Enforced v1 shape" |
| A read-only review | nothing more |

Before running a command no section you read shows, read its lines in "Command map" or run
`screenshots <command> --help`. When a task spans rows, read every row it touches.

## Command spelling

The recipes use the packaged command name:

```bash
screenshots <command> --project ./app-store-screenshots.json
```

Use that plain spelling whenever `screenshots` is on `PATH`. Otherwise write
`npx @screenshot-studio/cli <command>`, also in commands you hand to the user. Only when you work
from a Screenshot Studio source checkout, run the same command from this project folder as
`node <checkout>/packages/cli/bin/screenshots.mjs <command>`, so that relative paths keep pointing
here. `--project` takes this project's JSON or its folder.

## Source of truth and guardrails

- `app-store-screenshots.json` is the only persisted project state. It is strict v1 JSON; unknown
  keys fail validation.
- Use CLI commands for structural changes to layouts, screens, templates, locales, fonts, themes,
  and imports, and for element edits (`element text`, `element media`, `element set`, `element add`,
  `element rm`). Each command takes the project lock, validates the complete strict Project, and
  writes atomically. Directly edit JSON only for literals the CLI does not manage.
  `screenshots schema` prints the file's JSON Schema; it cannot check cross-field rules such as
  unique ids or references (`schema --help` lists them), so run `screenshots check` after any JSON edit.
  Never add a `$schema` key to the project file: it fails validation as an unknown key.
- The visual editor may be open on this project. It refuses to save over a newer file ("Project
  changed on disk"), so reload it after CLI or JSON changes made outside it.
- Preserve layout, screen, and element ids unless intentionally creating a new object. Layout ids
  are immutable. Array order is layout order, layout-local screen order, and z-order inside `elements`.
- Asset and font paths are project-relative. Do not embed remote URLs, machine-only absolute paths,
  or system-font fallbacks.
- Every text `(fontFamily, weight)` must be a built-in font or match a registered file in `fonts`.
  Set `fontFamily` and `weight` together. Built-ins need no `font add` and no `fonts` entry.
  Use `Screenshot Studio Sans` 400 for body copy or `Screenshot Studio Display` 400, 600, or 800
  for clean type. Three more headline families ship offline at 800 only. Choose
  `Screenshot Studio Serif` (Fraunces), `Screenshot Studio Condensed` (Barlow Condensed), or
  `Screenshot Studio Rounded` (Nunito) for their Latin letterforms. All three use Inter Display
  for Cyrillic and Greek. All five use Noto for Arabic and Hebrew. For Chinese,
  Japanese, or Korean copy, add the locale's Noto Sans family at each weight the text uses with
  `font add --google "<family>" --weight <weight>`, then run `font apply "<family>" --locale <locale>`.
  `font list` shows added fonts only, so it prints nothing on a new project. Add any other font before
  assigning that identity.
- Layout is literal. There is no responsive constraint engine: write final `x`, `y`, `width`, and
  `height` values for each artboard.
- Choose layout mode explicitly with `screenshots layout add "Name" --mode isolated|connected`.
  Change an existing layout without rewriting its content with
  `screenshots layout mode "Name" --mode isolated|connected`. `layout duplicate`, `layout rename`,
  `layout prefer` (the layout `export` ships), and `layout rm` cover the rest.
- RTL is explicit and baked. Never reflect screenshot or device media pixels.
- Do not add prompt history, translation-pair ids, nested groups, clipping/scale state, new element
  types, or any other field outside the enforced schema.
- Keep each exported artboard useful by itself and preserve render/export parity.
- Store upload is a human-only action. Never run `screenshots upload` or
  `screenshots store-key`, never ask for or handle store keys, and never set
  `GOOGLE_PLAY_SERVICE_ACCOUNT_PATH`, `MICROSOFT_STORE_CREDENTIALS_PATH`, or `APP_STORE_CONNECT_*` variables. When the user wants to publish, do everything up to the upload: set the app identifiers with
  `screenshots publishing set`, run `screenshots check`, and hand over two commands for them to run in
  their own terminal, with the absolute project folder filled in and the key values left as
  placeholders:

  ```bash
  screenshots upload --store apple --project "/abs/project-folder" --dry-run
  screenshots upload --store apple --project "/abs/project-folder" --key-id KEY_ID --issuer-id ISSUER_ID --key-path "/path/to/AuthKey.p8"
  ```

  For Google Play use `--store google` and `--service-account "/path/to/key.json"`; for the Microsoft
  Store use `--store microsoft` and `--credentials "/path/to/msstore.json"`. The first command
  only prints the plan and needs no key. A user who saved the key, once, with
  `screenshots store-key save` (same key flags) or in the editor's **Stores** leaves the key flags out of
  the second: it then shows the plan and waits for a typed `yes`. That answer is the
  user's alone; never type it, pipe it, or run the command in a terminal you control. Say once that the
  second replaces the current screenshots of every slot it touches, and that key variables never belong
  in a shell profile, where agents inherit them. The editor (**Stores**, export, **Upload to store**)
  runs the same upload. Both commands refuse to run inside an agent the editor started
  (`SCREENSHOT_STUDIO_AGENT` is set).
- `screenshots` or `ss-studio` with no command or with only a folder starts the editor for a person
  and keeps running until stopped. Never run it; always name a command such as `screenshots check`.

## Enforced v1 shape

```text
Project
├── meta: { name, appIcon?, schemaVersion: 1 }
├── fonts: FontAsset[]                    # file-backed project fonts
├── preferredExportLayoutId: string
├── publishing?: { apple?: { appId }, google?: { packageName }, microsoft?: { storeId } }  # store app ids only, never keys
└── layouts: DesignLayout[]
    ├── id, name, mode: isolated | connected
    ├── screenSetPolicies?: ScreenSetPolicy[] # per output family/locale; independent | synchronized
    └── screens: Screen[]
        ├── id, name, platform, device, locale, direction
        ├── variantOf?, storeTargetId?      # paired only on explicit target variants
        ├── artboard: { width, height }
        ├── background: solid | linear-gradient | project image
        └── elements: Element[]             # array order is z-order
```

Leaf element types are `text`, `shape`, `screenshot`, decorative `image`, trusted built-in `icon`,
and `device-frame`; `group` contains a
non-empty, non-nested `children` array of those leaves in group-local coordinates. All top-level
elements share literal position, size, rotation, opacity, lock, and visibility fields. A group is
non-clipping and occupies one screen z-order slot; child array order is z-order inside it. Inspect
the current project and its registered fonts before changing copy or layout; do not reconstruct
objects from this summary.

Badges are compositions, not a `badge` element type. Rating and “as seen on” badges are ordinary
one-level groups of shape/icon/text leaves; official store badges are ordinary contain-fit `image`
elements. Preserve and edit their literal children like any other group/image.

Screenshot and decorative-image leaves may store normalized `crop: { x, y, zoom }`: focal `x/y`
are in `0…1`, zoom is `1…4`, and the literal affects `cover` only. `contain` keeps but ignores it.
A `screenshot` may instead use `fit: "native"` (1:1): its source pixels are drawn unscaled from the
box's top-left, optionally cropped by `nativeInsets: { top, right, bottom, left }` in whole source
pixels (allowed only with `native`). Keep the box equal to the cropped source size, on whole pixels,
unrotated, opaque, without radius or blur, not covered by later layers, on an artboard at export
size, and use an 8-bit opaque PNG without a non-sRGB color profile. Export fails when the finished
PNG's region differs from the cropped source; `screenshots check` reports `native-placement` first.
Text may store one literal shadow. Shapes may be rect or ellipse and may add a two-stop linear
gradient and stroke; do not invent generic effects, paths, or extra stops.
Device frames use one of the current strict preset ids below. The first eight ids are retained for
backward compatibility; all presets use shared-core, brand-neutral vector geometry, and rendering
never downloads vendor artwork.

<!-- DEVICE_FRAME_IDS:START -->
```text
iphone
android-phone
tablet
desktop
laptop
browser
tv
watch
phone-modern-dark
phone-modern-light
phone-punch-hole-dark
phone-outline
frameless-phone
tablet-rounded-dark
tablet-rounded-light
tablet-outline
frameless-tablet
browser-light
browser-dark
browser-minimal
frameless-browser
laptop-silver
laptop-dark
display-stand
display-minimal
tv-flat
watch-rounded
watch-square
frameless-watch
foldable
foldable-tall
phone-flip
automotive-display
xr-viewport
phone-island-dark
phone-island-silver
phone-pinhole-dark
phone-pinhole-silver
tablet-slim-dark
tablet-slim-silver
tablet-widescreen-dark
phone-island-dark-landscape
phone-island-silver-landscape
phone-pinhole-dark-landscape
phone-pinhole-silver-landscape
tablet-slim-dark-landscape
tablet-slim-silver-landscape
tablet-widescreen-dark-landscape
```
<!-- DEVICE_FRAME_IDS:END -->

The `phone-island-*`, `phone-pinhole-*`, `tablet-slim-*`, and `tablet-widescreen-dark*` presets are
realistic, brand-neutral drawings whose screens match native phone and tablet captures; each
`-landscape` id is the same device turned sideways for a landscape capture. When the user
supplies official bezel artwork, never download or invent it; import their file (`screenshots asset
import <file>`, adding `--width <px>` for an SVG) and run `screenshots element bezel <screen-id>
<bezel-path> --screenshot <screenshot-path>`, which adds a group with the screenshot under the bezel's
detected transparent screen area. Pass `--screen-area x,y,width,height` in bezel pixels when
detection explains that it cannot find the screen.

Background literals are strict. `solid` stores `color`; `linear-gradient` stores `from`, `to`, and
an `angle` from 0 to 360; `image` stores a project-relative `assetUrl`, `cover | contain` fit, and
an RGB or alpha-bearing RGBA fallback/letterbox `color`. Keep background assets inside the project and use the same
shared render/export path as every element.

Each layout is independent and has one persisted mode. Screen ids, locale sets, variants, and
elements are layout-local; fonts and asset paths are shared. Trimmed layout names are
case-insensitively unique. `preferredExportLayoutId` is the CLI export default, not editor state.
Use `screenshots layout list` to inspect ids/names/modes. Layout-aware mutations infer the layout
only when exactly one exists; in multi-layout projects pass `--layout <id-or-full-name>`.

`screenSetPolicies` records the authoring behavior for one platform/device/locale output family.
Missing policy rows retain `independent` behavior; `synchronized` is the persisted form of the
editor's **Sync sizes** mode and requires every exact-size target to match the root screen count and
order. The policy changes structural screen operations, not rendered pixels.

`isolated` clips every screen independently. In `connected`, each exact
platform/device/locale/`storeTargetId` group forms a gapless horizontal strip in layout order, running
right to left in an RTL locale so the first screen is rightmost and its left edge meets the second;
root screens have no `storeTargetId`, while explicit variants pair `variantOf` with a target id and
must not be mistaken for duplicate roots. Elements stay owned by one screen with owner-local coordinates,
and export crops the requested artboard through the
shared renderer. Connected Overview authors the complete exact group; Focus previews one exact crop.
Selecting a cross-screen element resolves to its owner screen, and transforms stay owner-local.

The recipes below omit `--layout` only for a one-layout project. In a multi-layout project, first
run `screenshots layout list`, choose the intended id or full name, and add
`--layout <id-or-full-name>` to every screen, template, element, locale, theme, import, capture,
check, and export command.

## Command map

Inspect before mutating. Every listing prints one line per item with ids you pass back verbatim:

```bash
screenshots layout list --project ./app-store-screenshots.json      # id, name, mode
screenshots screen list --project ./app-store-screenshots.json      # order, screen id, family, locale, name
screenshots locale list --project ./app-store-screenshots.json      # locale, direction, screen count
screenshots template list --project ./app-store-screenshots.json    # source, id, family, target, name
# screen packs: built-in-pack or project-pack, id, family, style (a Design pack id), screen count, name
# invalid-pack lines name a broken packs/ file and the reason; invalid-template and invalid-theme
# lines name a broken templates/ or themes/ file
screenshots theme list --project ./app-store-screenshots.json       # source, id, name (built-in, project-pack = Design packs)
screenshots element list --locale en --project ./app-store-screenshots.json
# screen id, locale, element id, type, role, then JSON-quoted text or the media path ("-" when empty)
screenshots screen show <screen-id> --json --project ./app-store-screenshots.json            # full screen JSON
screenshots element get <screen-id> <element-id> --project ./app-store-screenshots.json  # full element JSON
```

| Request | Commands |
|---|---|
| New screen from a starter or project template | `template add <id> --locale <locale> [--built-in]` |
| Blank screen | `screen add --platform <p> --device <d> --locale <locale>` |
| Change copy on every exact size of a slot | `element text <screen-id> <element-id> --all-sizes "<copy>"` |
| Highlight words of a text layer in their own colour | `element text <screen-id> <element-id> --markup [--color <hex>] -- "Track every [run]"` |
| Replace a screenshot or image | `element media <screen-id> <element-id> <project-relative-path>` |
| Use an image from outside the project | `asset import <file>`, then `element media` with the printed path |
| Same geometry on every exact size of a slot | `element set <screen-id> <element-id> --all-sizes --json '{"x":76,"rotation":-6}'` |
| Add a locale | `locale add <target> --from <source> [--direction rtl]` |
| Add every screen of a built-in or project screen pack | `template add <pack-id> --pack --locale <locale>` |
| Restyle with a theme or Design pack | `theme set <id> [--built-in\|--pack]` |
| Save a layout as a reusable project pack | `template export-pack <layout-id> --out packs/<name> [--locale <locale>] [--force]` |
| Fill the blank exact sizes of a screen | `screen fill-sizes <screen-id>` |
| Copy one screen into another locale | `screen copy <screen-id> --locale <locale>` (fixes `missing-locale-screen`) |
| Add an exact size to a slot (every slot when `synchronized`) | `screen add-size <screen-id> --size <target-id>` |
| Remove an exact size from the whole platform/device/locale family | `screen rm-size <screen-id> --size <target-id>` (deletes every screen of that size, with its edits; `independent` slots that share it need `--cascade`, and `screen rm <id>` removes one) |
| Mirror screens across sizes, or stop | `screen sync-sizes <screen-id> --mode <synchronized\|independent>` |
| Reorder or remove screens | `screen reorder <id> --to <n>` (`n` counts every screen of the layout, or only the family's primary screens when `synchronized`), `screen rm <id> [--cascade]` |
| Register a font | `font add <file> --family <family> [--weight <100..900>]` |
| Set CJK copy in a bundled-byte font | `font add --google "Noto Sans JP" --weight 800` (SC, TC, HK, KR likewise; one per weight the text uses), then `font apply "Noto Sans JP" --locale ja` (fixes `missing-glyphs`) |
| Import raw captures | `import <dir>` |
| Refresh re-captured screens | `import <dir> --refresh` |
| Capture a booted iOS Simulator (macOS) or an adb device or emulator | `capture devices`, then `capture <ios\|android> --locale <l> --name <name>[,...] [--udid <udid>[,...]\|--serial <serial>[,...]] [--device <d>[,...]] [--delay <s>] [--save-raw <dir>] [--refresh]`; several names need `--delay` |
| Find problems before export | `check --render [--json] [--strict]` |
| Look at many images at once | `sheet <image>... [--name <name>]` (one downscaled image of them all in `export/contact-sheets/<name>.png`, listed tile by tile; it costs a vision model about as much as one full-size slide) |
| JSON Schema of the project file | `schema` (no `--project`; `check` stays the authoritative validation) |
| Export a bundle | `export [--locale <l>] [--platform <p> --device <d>]` (writes every good slide, prints a `Failed:` line for each other one, and exits 1 if any failed) |
| Export one screen | `export --screen <id> [--size <target-id>]` (no bundle filters; writes `<platform>-<device>-<size>-locale-<locale>.<screen id>.png`; another export size is usually its own screen, so export that variant's id) |
| Export for fastlane deliver/supply | `export --profile fastlane [--locale <l>]` (writes `fastlane/` and removes stale generated images unless filtered; if any slide fails it lists the failed ones, writes and removes nothing, and exits 1; ambiguous locales such as `pt` or `zh` abort it) |
| Store app identifiers for upload | `publishing set [--google-package <name>] [--apple-app-id <id>]`, `publishing show`, `publishing clear <google\|apple>` |
| Upload to Google Play or App Store Connect | Human-only: the user runs `upload --store google\|apple [--dry-run]`, or uploads from the editor; agents never do either |
| Save a store key for later uploads | Human-only: the user runs `store-key save --store google\|apple` with the key flags, or `store-key remove --store google\|apple`; agents never run it |
| Move, resize, restyle, hide, or lock any element | `element set <screen-id> <element-id> --json '{"x":80,"color":"#FFFFFF"}'` |
| Add an element | `element add <screen-id> --type <text\|shape\|screenshot\|image\|icon\|device-frame> [--json '<props>']` |
| Remove an element | `element rm <screen-id> <element-id>` |
| Change a screen background | `screen set <screen-id> --background '{"type":"linear-gradient","from":"#101828","to":"#344054","angle":90}'` |

Element ids are fresh UUIDs after a template add or locale clone, so list before every edit.
`element set` takes the field names and values printed by `element get`: every schema field except
`id`, `type`, and a group's `children`, and the error for an unknown field lists the settable ones.
`null` removes `role`, `shadow`, `gradient`, `stroke`, `crop`, `blur`, or a device frame's `assetUrl`. It edits one element
on one screen, so repeat it on each locale that should change; for geometry, `--all-sizes` covers
the slot's other exact sizes. Render the screen with
`export --screen <id>` and look at the PNG after layout or style edits: the schema accepts geometry
that overlaps or leaves the artboard.
Store target variants are separate screens with their own elements and ids. `element text
--all-sizes` and `element set --all-sizes` also write the same layer on every other exact size of
that slot, matched by layer position like the editor's Status by size and Apply to, in one locked
write. `element set --all-sizes` accepts only `x`, `y`, `width`, `height`, `rotation`, and
`opacity`, and fits the edited layer into each size's artboard the way Apply to does, so
pixel values scale with the artboard while rotation and opacity copy. Both report each size they
skip: a size whose layer structure has diverged, whose matching layer or its group is locked, or
(for `element set`) whose fitted layer would leave a schema range. Edit those individually.
`screen set`, `element add`, and `element rm` write one screen only. In a `synchronized` family
`screen add` also creates a blank screen for every exact size the family has. Finish the primary
screen first, then run `screen fill-sizes <screen-id>`: it copies the background and the layers,
fitted to each artboard, into every size of that slot that has no layers. It never overwrites a size
that has any layer, so a layer added to the primary screen later must be added to each size, with
its pixel values scaled to that artboard. `check` warns about a size left without visible layers
(`empty-variant`, which fails only under `--strict`), but not about a single layer missed on it.

`element set` writes only the fields in the patch; the other fields keep their values. Values are
artboard pixels and degrees, and a group child's `x`/`y` are relative to its group. With
`--all-sizes` it targets leaf layers, so move a group by moving each child. Copy that starts with `--` goes after a `--` terminator:
`element text <screen-id> <element-id> -- "--flag-like copy"`.

A text layer can highlight words in their own colours. Write them with bracket markup, never as raw
`fragments` offsets: `element text <screen-id> <element-id> --markup -- "Track every [run]"`. With
`--markup`, `\[`, `\]` and `\\` are a literal bracket and backslash. The n-th highlight takes the
layer's n-th highlight colour, else that of the layer it pairs with in the base locale, else on the
primary size, and later ones the last colour; `--color <hex>[,<hex>...]` sets the colours instead,
and is required when none of these layers has highlights. Plain text with `--markup` removes the
highlights. Without `--markup`, `element text` keeps a highlight only on text the edit leaves
unchanged and drops one the edit cuts through.

## Check before export

Inside a run the editor started, the editor renders `export` and `check --render` for you, so
`--out` and `--project` are not available on them and PNGs land in the project's `export/` folder.
There `export` also writes a contact sheet, one downscaled image of the slides of each device set it
rendered, to `export/contact-sheets/` and prints its path with the screen id of each tile.
A slide whose image is missing or cannot be loaded is never written: `export` names its screen, size,
locale, and reason, and exits 1. A default bundle also warns about generated PNGs in `export/` that it
did not write; it deletes nothing, so do not treat those files as current.

The CLI rejects a flag the subcommand does not read and an extra positional argument with exit 1 (2 for
`check`), and `screenshots <command> --help` prints that command's usage.

`screenshots check --render --json` lists the editor's Issues
and export preflight for the layout `export` ships (or `--layout`) without writing anything. It exits
1 on any blocker; `--strict` also fails on warnings. Without `--render` it is browser-free and skips
text overflow. The JSON report is:

```json
{
  "layoutId": "default",
  "layoutName": "Default",
  "textMeasured": true,
  "strict": false,
  "ok": false,
  "counts": { "blockers": 1, "warnings": 0 },
  "issues": [
    { "id": "missing-image:hero:shot", "kind": "missing-image", "level": "blocker",
      "message": "Image missing from the project folder: assets/hero.png", "layoutId": "default",
      "screenId": "hero", "size": "6.9", "locale": "en", "elementId": "shot" }
  ]
}
```

`kind` is one of `missing-locale-screen`, `missing-image`, `text-overflow`,
`unequal-connected-artboard`, `empty-variant`, `missing-highlights`, `native-placement`, `fragment-placement`, `invalid-project`,
`unresolved-font`, `missing-font-file`, `unknown-size`, `artboard-size`, `export-path`,
`android-tablet-screen-count`, `size-set-mismatch`, or `duplicate-promotion`; fields that do not apply
are `null`. For `missing-locale-screen`, `screenId` is the first-locale screen to copy and `locale` is
the locale that lacks it (`screen copy <screenId> --locale <locale>`). Fix each
issue with the commands above, then run `check` again.

Even with `--render`, `textMeasured` is `false` while a font blocker remains: text is never measured
on fallback fonts, so fix the fonts and run `check --render` again before trusting a pass. A failure
that is not a report (missing project, unknown `--layout`, bad `--store-specs`, or a render-host
error) exits 2 and prints no JSON, only an error on stderr; treat it as a tool error, not as a list
of issues.

## Recipe: generate or refresh copy

1. Read the product brief, current captures, and every screen in the target locale. Group them by
   listing or Web placement. Outline one user outcome per screen before editing.
2. For Web, check the headline and supporting UI at the intended page width. For each store listing,
   order the slides as a coherent story and check headlines at thumbnail size. Supporting copy
   should add proof or context.
3. Edit only the target locale's text content. List it, then set each string:

   ```bash
   screenshots element list --locale en --project ./app-store-screenshots.json
   screenshots element text <screen-id> <element-id> --all-sizes "Track every run" --project ./app-store-screenshots.json
   ```

   The command changes only `content` and keeps ids, roles, font identities, and unrelated locales.
   For a headline with a coloured word, pass `--markup` and brackets instead: plain text drops a
   highlight the edit cuts through.
   Prefer `--all-sizes` so exact-size variants do not drift, and handle any reported skipped size.
   If copy no longer fits, adjust that text element's box or typography with `element set` and then
   visually inspect it; do not add an automatic runtime layout rule.
4. Keep one device treatment, scale, and margin system across the set; vary the message and the
   region shown between adjacent slides.
5. Validate and inspect the affected set:

   ```bash
   screenshots screen list --project ./app-store-screenshots.json
   screenshots check --render
   screenshots export --locale en
   ```

## Recipe: lay out slides

1. Prefer an existing screen or a template that already fits the platform/device. A template is an
   input: adding one appends an ordinary screen with literal fields and fresh ids, and never changes
   existing screens. Built-in starters need `--built-in`; project templates live in
   `templates/<id>.json` with `id`, `name`, `platform`, `device`, optional store `targetId`,
   `artboard`, `background`, and `elements`. Every template text font must already be registered.

   For a Web page, choose `web-desktop-starter` or `web-mobile-starter`. If you just ran `init`
   for a Web-only project, add the Web starter first. Verify that it exists and that `hero` is
   the untouched empty Apple screen from that initialization before running `screenshots screen rm hero`.
   Never delete a screen by name alone in an existing project.

   ```bash
   screenshots template list --project ./app-store-screenshots.json
   screenshots template add iphone-starter --built-in --locale en --project ./app-store-screenshots.json
   screenshots template add hero-card --locale en --project ./app-store-screenshots.json
   ```
2. Establish the hierarchy first: headline, proof/supporting copy, product media, then decoration.
   Keep required text and critical UI inside one artboard.
3. Write final element geometry against that screen's exact artboard with `element set`. Keep all
   finite dimensions positive, scale media by multiplying `width` and `height` by the same factor to
   preserve its aspect ratio, and remember that `elements` order is back-to-front z-order.

   Rotation turns the element about its top-left corner (`x`, `y`), not its centre. To tilt an
   upright element by `θ` degrees and keep its centre in place, start from its unrotated box
   (`x0`, `y0`, `w`, `h` with `rotation` 0) and set:

   ```text
   x = x0 + w/2 − (w/2)·cos θ + (h/2)·sin θ
   y = y0 + h/2 − (w/2)·sin θ − (h/2)·cos θ
   ```

   For an element that is already rotated, set `rotation` to 0 first or recompute from the
   original upright `x`/`y`. For example, a 420×860 device at `x0` 120, `y0` 500 tilted −6°:

   ```bash
   screenshots element set <screen-id> <element-id> --json '{"rotation":-6,"x":76,"y":524}' --project ./app-store-screenshots.json
   ```
4. Keep one device treatment, scale, and margin system across the set; vary the message and the
   crop between adjacent slides. In `isolated` mode, never make
   one slide depend on a neighbouring crop. In `connected` mode, cross-screen decoration may span an
   exact platform/device/locale strip, but required text and critical UI must remain complete in
   every exported artboard.
5. Inspect Focus and Overview in the editor, then export the affected locale. Exported PNGs, not the
   editor chrome, are the final layout evidence.

## Recipe: translate a locale

1. Inspect the available source sets and their directions:

   ```bash
   screenshots locale list --project ./app-store-screenshots.json
   ```

2. Clone the complete source locale before translating. Choose RTL explicitly when needed:

   ```bash
   screenshots locale add es --from en --project ./app-store-screenshots.json
   screenshots locale add ar --from en --direction rtl --project ./app-store-screenshots.json
   ```

3. Translate only text content in the cloned target set with `element list --locale <target>` and
   `element text --all-sizes`. Preserve the fresh ids, roles, geometry, and source locale. Adapt the wording
   to the audience and placement. Shorten translations that no longer fit.
   For a translator or translation service, `screenshots copy export --locale <target>[,<target>...] --out copy.csv`
   writes one row per base-locale text layer (`screen`, `element`, `source`, one column per target
   locale; `.json` works too). The base is the first locale in screen order. `--locale` takes a comma
   list; a repeated `--locale` keeps only the last value. A relative `--out` resolves against the
   current directory, an existing file needs `--force`, and the project document, its lock file and
   `assets/` are refused. Fill the target cells, then `screenshots copy import copy.csv`. Every
   non-empty cell overwrites the target text, so export only the locales being translated and do not
   edit them in the editor meanwhile. Empty cells stay untouched, rows whose `source` text or
   highlights changed since export are skipped with a warning (`--force` overrides), locked layers and locked groups are
   skipped, and an unknown row key writes nothing. Use `--layout` when the project has several
   layouts and `--json` for machine-readable counts.

   A row whose base layer has highlights carries them as bracket markup in `source` and in every
   locale cell (`Track every [run]`), and export marks it with `markup` set to `true`: a row field in
   JSON, a `markup` column after the locale columns in CSV. Keep brackets around the translated
   words that carry the highlight; a cell without brackets writes no highlights. In rows marked
   `true` only, write a literal bracket as `\[` or `\]` and a backslash as `\\`. A row marked
   `false` is plain text: write brackets such as `[NEU]` as they are, never escaped. Highlights take
   the target layer's colours in order, then the base layer's. Run `screenshots check` after
   importing markup: a highlight edge inside a joined Arabic word or at the edge of a run in the
   other direction passes import but blocks export (`fragment-placement`).

   Target cells are paired by name and position: the target size row must have as many screens as the
   base row, the paired screen must have the same name, and an exact-size variant follows its target
   root through `variantOf`. If any of that differs (reordered, renamed, added or removed screens),
   or the layer type sequence differs, the cell is skipped with a warning. The layer match compares
   only the type sequence, so swapping two same-type layers in one locale is not detected.

   For one target locale, prefer the translation job, which uses the same pairing and import rules
   and adds fit checks:

   ```bash
   screenshots translate status
   screenshots translate export --locale es --out translations/es.json
   screenshots translate import translations/es.json --dry-run
   screenshots translate import translations/es.json --render
   ```

   Export lists only untranslated layers (`--all` adds translated ones). Each row's `context` gives
   the target layer ids, the box size, the font size, `maxLines` (the renderer drops any further
   line), and an advisory `lengthHint`. Fill only `translation` and leave a cell empty to skip it.
   Import exits 1 when a translation has more lines than its box holds or, with `--render`,
   overflows when measured by the export renderer. Without `--dry-run` the text is written anyway,
   so shorten it and import again; a `not-measured` error means `--render` could not measure after
   writing. Exit 2 means nothing was written. Without file-editing tools,
   write each row with `screenshots element text <targetScreen> <targetElement> -- "<text>"` instead,
   adding `--markup` only when the row's `markup` is `true`. `check` warns `missing-highlights` for
   a layer that has no highlights while its base-locale layer has some.
4. Replace screenshots or other media only when a locale-specific asset exists (see the media
   recipe). Shared asset paths are intentional until then.
5. Verify that every target glyph is covered by the registered file-backed font. If a different font
   is required, register it first and update `fontFamily` plus `weight` as one identity.
6. Inspect and export only the target locale:

   ```bash
   screenshots screen list --project ./app-store-screenshots.json
   screenshots export --locale ar --project ./app-store-screenshots.json
   ```

Locale copies are independent after cloning. Do not create a sidecar translation database or add
pairing fields to the project.

## Recipe: replace a screenshot or image

1. Put the file inside the project first, for example `assets/captures/uk/03.png`. The command
   accepts only an existing project-relative PNG, JPEG, or WebP file of 25 MB or less, and refuses
   absolute paths, `..`, and symlinks that leave the project. For a file outside the project, such
   as an image attached in the editor's agent chat, run
   `screenshots asset import <file> --project ./app-store-screenshots.json` instead of copying it:
   it validates the image, stores it under `assets/imported/`, and prints the path to assign.
   Relative `<file>` paths resolve from the current directory.
2. Find the target leaf and assign the path:

   ```bash
   screenshots element list --screen <screen-id> --project ./app-store-screenshots.json
   screenshots element media <screen-id> <element-id> assets/captures/uk/03.png --project ./app-store-screenshots.json
   ```

   `screenshot`, decorative `image`, and `device-frame` leaves (including group children) accept
   media. Only `assetUrl` changes; fit, crop, and geometry stay as they were. On a `device-frame`
   the path is the screenshot shown inside the frame, the same as the editor's **Replace
   screenshot**. The frame preset (`deviceType`) and its geometry are not media; change them with the
   editor's **Choose frame**. Media is per screen, so assign it on each exact size that should show
   it. Screen backgrounds are JSON literals, not elements.
3. Inspect the affected screen in the editor or with a targeted export.

## Recipe: choose a style

Use this when the user wants a ready-made look. Built-in packs are read-only application resources;
applying one writes ordinary literals, and the pack id is not stored anywhere in the project.

1. List what exists and offer only ids that appear. Design packs come from `theme list` (`built-in`
   lines, and `project-pack` lines for the project's own `packs/<id>/design-pack.json`). Screen packs
   come from `template list` (`built-in-pack` lines, and `project-pack` lines for
   `packs/<id>/screen-pack.json`); a built-in screen pack's style is the id of the Design pack its
   screens were baked from. Report `invalid-pack` lines to the user instead of editing pack files.

   ```bash
   screenshots theme list --project ./app-store-screenshots.json
   screenshots template list --project ./app-store-screenshots.json
   ```

2. Choose one path:
   - Restyle the screens you have with a Design pack:
     `screenshots theme set <design-pack-id> --built-in` (or `--pack` for a project pack). It
     replaces the background of every screen in the layout.
   - Add finished screens from a screen pack:
     `screenshots template add <pack-id> --pack --locale <locale>`. It appends every pack screen to
     the layout in one write and prints the new screen ids. A project screen pack's images are
     copied into `assets/packs/<pack-id>/` and the new screens point there.
     A fresh `screenshots init` project starts with a blank `hero` screen that stays first and would
     be exported, so remove it with `screenshots screen rm hero` when the pack screens replace it.
3. Edit the copy. The screens carry placeholder text and an empty mockup, so list the leaves and
   replace each string and screenshot (see the copy and media recipes):

   ```bash
   screenshots element list --locale <locale> --project ./app-store-screenshots.json
   screenshots element text <screen-id> <element-id> --all-sizes "Track every run" --project ./app-store-screenshots.json
   ```

After this the result is plain project JSON: add or remove layers freely.

To reuse a finished layout in other projects, save it as a project pack with
`screenshots template export-pack <layout-id> --out packs/<name>`. It writes
`packs/<name>/screen-pack.json` and copies every image the screens use. It exports one locale's main
screens of one output family and refuses right-to-left locales. `--out` is relative to the project
folder. An existing pack is overwritten only with `--force`, file by file, and files the new export
does not write are kept. Copy the folder into another project's `packs/` to use it there.

## Recipe: apply a theme or design pack

```bash
screenshots theme list --project ./app-store-screenshots.json
screenshots theme set neutral-default --built-in --project ./app-store-screenshots.json
screenshots theme set midnight --project ./app-store-screenshots.json
```

Both bake literals into role-tagged leaves (`role`: `heading`, `body`, `accent`, `surface`). A
theme sets text color, swaps the text font when the theme names one, and sets shape fill, and leaves
backgrounds alone. A Design pack also sets the font, text size, line height, and letter spacing,
recolors icons, and replaces the background of every screen in the layout. Neither moves or resizes
elements, nor changes untagged elements, media paths, or the colors of text highlights: set an
accent word again with `element text --markup --color <hex>`. No theme or pack id is persisted, so
re-apply after adding screens. A project theme is `themes/<id>.json`:

```json
{
  "id": "midnight",
  "name": "Midnight",
  "colors": { "heading": "#F8FAFC", "body": "#CBD5E1", "accent": "#38BDF8", "surface": "#0F172A" },
  "fonts": { "heading": { "family": "Inter", "weight": 700 } }
}
```

`fonts` is optional, and each font it names must be registered first. For a dark look, write a dark
theme, apply it, then set each screen's `background` literal in JSON and inspect contrast.

## Recipe: import PNG captures

Use the capture import command for raw screenshots, not for a complete Project transfer. The input is
either the project root or its `screenshots/` directory. Organize captures under the exact current
destination/device paths below; Apple, Android, Windows, and Web families all use the same
`{locale}/NN.png` convention:

<!-- SCREEN_CAPTURE_DESTINATIONS:START -->
```text
screenshots/apple/iphone/{locale}/NN.png
screenshots/apple/ipad/{locale}/NN.png
screenshots/apple/macos/{locale}/NN.png
screenshots/apple/tvos/{locale}/NN.png
screenshots/apple/watchos/{locale}/NN.png
screenshots/apple/visionos/{locale}/NN.png
screenshots/android/phone/{locale}/NN.png
screenshots/android/tablet-7/{locale}/NN.png
screenshots/android/tablet-10/{locale}/NN.png
screenshots/android/chromebook/{locale}/NN.png
screenshots/android/tv/{locale}/NN.png
screenshots/android/wear/{locale}/NN.png
screenshots/android/automotive/{locale}/NN.png
screenshots/android/xr/{locale}/NN.png
screenshots/windows/desktop/{locale}/NN.png
screenshots/windows/xbox/{locale}/NN.png
screenshots/windows/holographic/{locale}/NN.png
screenshots/web/desktop/{locale}/NN.png
screenshots/web/laptop/{locale}/NN.png
screenshots/web/tablet/{locale}/NN.png
screenshots/web/mobile/{locale}/NN.png
```
<!-- SCREEN_CAPTURE_DESTINATIONS:END -->

When importing from the project root, project-relative files under `assets/` are also supported.

Choose the receiving layout explicitly in a multi-layout project, then run:

```bash
screenshots import . --layout "Feature campaign" --project ./app-store-screenshots.json
```

The command uses the same bounded, path-safe discovery and deterministic plan as launcher preview,
creates fresh screen/element ids, validates the complete strict Project, and commits Project plus
copied resources atomically. Warnings identify skipped unsupported inputs; invalid or colliding paths
block apply. Do not use **Import project** Folder/ZIP/JSON terminology for this command, and do not
manually copy captures into `assets/imports/` or precompute ids.

After re-capturing the app, add `--refresh` to update designed screens instead of adding new ones:

```bash
screenshots import ./screenshots --refresh --layout "Feature campaign" --project ./app-store-screenshots.json
```

Refresh swaps the new bytes into every element or background in the layout that still uses the
earlier import of the same `<platform>/<device>/<locale>/<file>.png` capture. It never adds, moves,
or resizes screens. A capture no screen uses is reported as unmatched; run the import without
`--refresh` to add it. Keep capture file names stable between runs, since the name is the match key.
Point refresh at `screenshots/`, not the project root: replaced import files stay under `assets/` and
a root input would re-read all of them on every run.

## Recipe: process a local asset

Both asset commands are explicit and non-destructive. Relative input paths resolve from the project
root; results are new collision-safe PNGs under `assets/processed/`. The command prints the exact
project-relative path, but never rewrites an element automatically.

```bash
screenshots asset auto-crop assets/icons/product.png --threshold 10 --project ./app-store-screenshots.json
screenshots asset remove-background assets/icons/product.png --background FFFFFF --tolerance 24 --project ./app-store-screenshots.json
```

- `auto-crop` removes edge-connected margins matching the top-left colour within the threshold.
- `remove-background` makes matching edge-connected pixels transparent. Omit `--background` to use
  the top-left colour; use a six-digit RGB value when the intended background is known.
- Background removal is for flat or near-uniform backgrounds. It is not semantic object/person
  segmentation; do not apply it blindly to a complex photographic scene.
- Inspect the processed PNG before assigning its printed path to `assetUrl`. Preserve the source and
  keep processed assets in git when project elements depend on them.

## Completion checklist

- The CLI can list the project without a validation error.
- `screenshots check --render` exits 0: no blockers, and any warning is deliberate.
- Copy and media changes are limited to the intended layout, locale, and screens.
- Every text font identity is built in or registered, and contains the required glyphs.
- Focus and Overview show no accidental overlap, clipping, or broken hierarchy.
- A targeted export succeeds with the selected dimensions and an opaque PNG.
- The git diff contains only deliberate project and asset changes.
