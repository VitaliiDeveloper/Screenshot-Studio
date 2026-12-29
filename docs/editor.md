# Editor UI & UX

This document defines durable UI/UX semantics for Screenshot Studio. It describes how the interface
communicates, behaves, and stays accessible while concrete screens, navigation, and feature placement
evolve. Data, rendering, persistence, and security mechanics belong in
[`docs/architecture.md`](architecture.md).

## 1. Product interaction principles

- The interface makes a screenshot project understandable and editable without requiring an agent.
- One visible action has one meaning. Project import, raw capture import, archive export, rendered
  store-image export, Close project, Remove from recents, and permanent deletion must never be
  presented as interchangeable operations.
- UI state is honest. A control does not claim a save, import, export, or deletion completed until
  the corresponding durable operation has succeeded.
- The current navigation shape may change. Preserve the underlying semantics: select a project,
  understand its state, edit its visual content, and leave or transfer it safely.
- Content belongs to the strict Project document; transient chrome belongs to project-keyed workspace
  state. Selection, zoom, viewport, open panels, and temporary dialogs never become exported pixels
  or persisted project content.

## 2. Shared UI language

The editor uses local primitives from `apps/web/components/editor-ui/`, not an external component
library. Reuse them before introducing one-off controls:

| Primitive | Responsibility |
|---|---|
| `editorUi` | Shared button, field, status, card, panel, tool-button, disabled, focus, and motion classes |
| `DialogShell` | Modal structure, labelled title, focus handling, Escape/close behavior, and action area |
| `OutputIdentityHeader` | Shared output-family, exact-size, editing-state, and master/variant semantics in overview UI |
| `MenuSelect` and `AddMenu` | Keyboard-accessible choice and command lists |
| `ToolButton` | Compact tool/action control with active and inactive states |
| `InsetPanel`, `EmptyResourceState`, `StatusMessage` | Grouped controls, empty states, progress, warning, and error feedback |
| `EditorSidePanel`, inspector sections, toolbar overflow | Responsive composition of persistent workspace regions |

`apps/web/components/editor-ui/tokens.css` is the token source for editor color roles, spacing,
radii, control typography, shadows, focus treatment, and motion. Prefer semantic token names such as
surface, text, accent, warning, danger, and focus over literal colors or ad-hoc spacing. Reuse
`editorUi` styles so controls share disabled treatment, focus rings, and transition timing. The
palette follows the Turn 6 handoff (accent `#2547F0`). The dark theme (mockup 6q) follows the system
`prefers-color-scheme` with no in-app switch; it only overrides token values in `tokens.css`, so the
canvas sits darker than the panels and artboards keep their ring. Artboard pixels and exports never
change with the theme. Components use no raw Tailwind palette classes. A `*-text` token colors only
text and icons, a `*-hover` token is only the hover fill of a filled button, and `badge`/`on-badge`
invert together, because a theme gives these roles different values. `tokens-contrast.test.ts` holds
body-text pairs at 4.5:1 and focus/selection lines at 3:1 in both themes; `text-subtle` hints and
placeholders are a known exception held at 3:1. Konva cannot read CSS variables, so canvas
overlays (selection, screen boundaries, snap guides, marquee, overflow marks) resolve their colors
from the tokens through `useStageColors`. The interface font is Instrument Sans, loaded under the
private family `Screenshot Studio UI` so a project font of the same name never restyles the UI; it is
not a renderer font (`apps/web/public/fonts/ui/README.md`).
Shared dialogs animate their backdrop and panel on entry and retain the panel through exit; reduced
motion removes both transitions. Async resource pickers reserve their body geometry while loading so
replacing progress with results does not move or resize the dialog.

UI copy calls App Store, Google Play, Microsoft Store, and Web **destinations**. A destination plus a
device family is an **output family**. UI surfaces take both labels from the shared core output
catalog; they do not expose persisted `platform` or `device` IDs as user-facing copy or maintain
parallel label maps. An **export size** is one exact pixel target inside that family. A **frame
preset** is only an artboard element's visual style: selecting one must not relabel the destination,
move the screen to another family, or change its export size.

## 3. Interaction semantics

The editor has five durable interaction roles even if their placement changes:

- **Navigation and context** choose the active project, layout, locale, and current editing scope.
- **Canvas and viewport** show an exact screen crop or broader composition context. Fit, zoom, pan,
  and canvas patterns affect only the workspace view, never the export.
- **Structure and resources** expose ordered screens/layers and reusable local fonts, project packs,
  templates, and assets. Their controls act on the explicit current scope.
- **Authoring and inspection** add or edit strict project literals. The Inspector has **Layer** and
  **Screen** tabs: Layer exposes only fields valid for the selected object (a text layer leads with
  Text, then Transform), and Screen exposes the artboard, output, structure, and background context
  of the screen the Inspector header names.
  Selecting a layer opens Layer and clearing the selection opens Screen; a tab the user picks holds
  until the selection changes. With nothing selected the Layer tab is dimmed but still reachable. A
  mixed multi-selection lists its layer types in the header; picking a type narrows the selection
  to those layers.
- **Feedback and recovery** show save, validation, import, export, missing-resource, and destructive
  outcomes in place, with a clear next action.

The Workspace Export dialog keeps rendered screenshots separate from the portable editable-project
archive. Project archive export flushes pending saves first and is available only when the active
managed project advertises archive-export capability.

**Screenshots** lists the active layout's exact sizes, each with its destination, its pixel target
from `store-specs.json`, and its file count, and the layout's locales, all checked by default so the
dialog's count matches the toolbar's. Checkboxes narrow the export to the checked sizes and locales;
the request names them and the export route filters the same `buildBundleEntries` list, so the path
preview shows real ZIP-relative paths (the first file of each checked size and locale) and the
download holds exactly the previewed set. The dialog reads the Issues list: a blocker on a checked
file, or a screen missing in a checked locale and size, disables Export until it is fixed in Issues
or its size or locale is unchecked; warnings on checked files are shown and do not block. Web Share
packages the same images and shows the count without the store-bundle paths.

Export feedback reports the actual completed-output count while rendering (`Rendering N of M`, with
the file being rendered), then honest indeterminate `Packaging` and download-preparation phases. The
final POST response remains the authority for success or failure; unavailable progress status must
not cancel an otherwise valid export. A file that fails to render does not fail the bundle: the
result names how many files were exported and lists each failed file with its reason and **Go to**
its screen. **Stop** packages the files already rendered into the download; a stop before the first
file reports `Stopped: 0 of N files exported` and downloads nothing. While an export runs,
Esc, the backdrop, and Close do not dismiss the dialog. The CLI keeps failing the whole export on the
first file that cannot render.

**PNG bundle** (`store-bundle`) downloads as `app-store-screenshots-bundle.zip` even for Web.
For a web page, use the PNGs in the archive's `web/` folder. **Upload to store** appears in the
**PNG bundle** profile after a PNG bundle exports at least one file and the active layout includes a
screen for a supported store. In a mixed layout, it also appears when you export just the Web files,
because the upload review uses the entire layout. If another process edits the project while
Export is open, export a new PNG bundle before opening the upload review.

For a store listing, **Upload to store** opens the upload review. It flushes pending saves,
asks the server for the plan of the active layout,
and shows per store language and image slot which screens are uploaded and that each touched slot is
replaced as a whole, the slots and languages left as they are, the screens with no store slot, the
slot limits, and preflight warnings. The plan covers every Android screen of the layout, not only the
sizes and locales checked for export, and says so. **Upload N images** sends the plan's hash; while it
runs the dialog shows rendering progress, then an indeterminate upload phase, and cannot be closed.
The result lists what was uploaded and replaced per language and slot, or the store error. A refused
or failed attempt needs **Review again**, because each confirmation allows one attempt. When the
project has no store identifier or the store has no key, the review says what is missing and **Open
Stores** opens the Stores dialog; closing it returns to the review. The store menu lists only stores
the CLI can upload to: Google Play, App Store Connect, and the Microsoft Store.

For App Store Connect the review is grouped per App Store platform and localization and lists each
display type with the screens it uploads, their size, and that each touched set is replaced as a
whole; the entries without a display type with the catalog's reason, grouped like the CLI's dry run;
and the 10-per-set limit. The plan request also reads the editable versions of each touched platform
with the stored key. A platform with one editable version shows it; a platform with several shows
an **App Store version** menu, and picking one requests a new plan, so the choice is part of what is
confirmed; a platform with none explains that a version has to be created in App Store Connect first
and the upload stays disabled. The CLI takes one version string for every platform with several
versions, so the menu offers only strings all of them list. Without a key the review is offline and
says the versions are read once a key is in Stores. The result lists each set as `replaced`,
`partial`, `failed`, or `untouched`; when a set is partial or failed, one sentence explains that App
Store Connect has no atomic commit, so earlier sets stay replaced and later ones untouched.

For the Microsoft Store the review is offline, like Google Play: it is grouped per project locale,
which `screenshots upload --store microsoft` matches to an existing store listing at upload time, and
lists each listing image type (desktop, Xbox, HoloLens screenshots) with the screens it uploads, their
size, and that each touched type is replaced as a whole; the entries skipped with the plan's reason;
the 10-desktop and 8-other limits; and that the upload creates one submission from the last published
one, commits it once, and stops before rendering when the app already has an in-progress submission.
The plan covers every Windows screen of the layout. The confirmed upload hands the CLI the stored key
file's path only; the result names the committed submission, its Partner Center status, what was
uploaded and replaced per listing and image type, and the submission's publish mode. Any failure
before the commit deletes the submission, so a store error means the live listing is unchanged unless
the error says the commit outcome is unknown.

**Stores** in the tool rail edits the project's `publishing` identifiers (Google Play package name,
Apple ID, Microsoft Store ID) with the schema's own validation, saved through the regular project save,
and manages the upload key per store: its status (`Key configured · updated …` or `No key
configured`), a file picker for the Google Play service-account `.json`, the App Store Connect key id,
issuer id, and `.p8`, or the Microsoft Store Azure AD tenant id, client id, and client secret (a
password field, cleared once saved), and **Remove key**. The Microsoft Store key is saved as the same
`microsoft-store.json` that `screenshots store-key save --store microsoft` writes, and is checked with
the upload's own parser. Stored key values are never shown or read back. Saving and removing a key are
refused while an editor-started agent runs, like the upload routes.

The Layers panel presents one **Screens → Layers** tree for the current exact-size scope. The active screen
expands to its layers, front-most first; layer reorder applies only to the active screen, and every
layer row has a direct lock toggle. Layer rows are one line. A text layer is labelled by its text
(about 30 characters, cut with `…`) unless it has been renamed, in which case the name wins; the
full text is then the row's tooltip and accessible description. Built-in templates leave text
layers unnamed, and Issues and the Inspector use the same label.
Under the Screens row, **Find screen or layer ⌘K** searches the screens and top-level layers the panel
lists, matching a screen's name and a layer's name, text, or type. The field opens a combobox: ↑ and
↓ move the active result, Enter picks it through the ordinary screen and layer selection, and Esc
closes only the search, not the panel. Esc and a pick return focus to the field. ⌘K opens the Layers
panel first when it is closed.
The Screens header names the scope as `Screens · count · locale · iPhone Dynamic Island · Large` in Focus and ends
with the number of sizes in Overview. A screen row shows its thumbnail, name, and
`N layers` (Focus, with `· N selected` for a multi-selection) or `N sizes` (Overview). A screen
whose slot has an issue on any size turns amber and shows the first issue, such as
`Dynamic Island · Medium: text overflows`, instead of that count. Thumbnails keep their order number because export
file names use it. Layer rows show a type icon (rectangle and ellipse shapes differ), the name, and the lock; a
locked layer is muted and keeps a dark, closed lock. One selected layer gets the solid accent fill, several get a light fill.
Each row's drag handle and Delete or More actions appear on hover and whenever focus is inside
the row, so the handle stays the keyboard path for reorder. Without hover (touch), hidden controls
ignore taps; they become available on the selected layer or active screen row.

Selection is explicit and owner-aware. One editing target is active for insertion and contextual
controls; multi-selection supports only operations that remain meaningful for every selected object
and states which single-layer fields it hides. Its shared actions align and distribute top-level
layers against the rotation-aware selection bounds and set one opacity for the selection; each is a
single undo step, and locked layers keep their position and opacity.
Locked content stays inspectable but cannot be changed through direct manipulation. Text editing has a
clear commit/cancel path, and keyboard interaction must match visible controls.
A plain click on blank canvas clears the element selection; a modified blank click preserves the
selection so additive selection gestures remain predictable.

Adding text is an authoring action and must never open resource management as a prerequisite. Empty
projects use the renderer-owned built-in font, while the Inspector offers built-in fonts (Studio Sans,
and Studio Display at Regular, SemiBold, and ExtraBold) and project fonts through the same semantic
font field. Uploading, downloading, or importing custom fonts remains an
explicit, separate Fonts action in the tool rail.

**Import from system** in the Fonts dialog switches the dialog to a selective import view (its Back
button returns to the font list and restores focus to the entry button). A search field filters the
installed families, each showing coverage badges for Latin, Latin Ext-A, Cyrillic, and Greek.
Choosing a family previews Latin and Cyrillic sample text for every weight, drawn with a `FontFace`
built from the file's bytes under a private preview family, never `local()` and never the project
family name, and removed when the selection changes or the view closes. Each importable weight has a
checkbox; **Import** copies the ticked weights one at a time into the project as `uploaded` fonts
named from the file's metadata, through the same registration path as Upload, so duplicates of an
existing family and weight are disabled up front and reported by the server rather than overwritten.
Fonts from machine-wide folders show a license warning (for example SF Pro is licensed only for UI
mockups for Apple platforms); the user is responsible for checking it. Fonts with the "Restricted
License embedding" flag, collections (TTC, OTC, DFont), variable fonts, files over 20 MB, missing or
out-of-range weights (outside 100 to 900), and condensed or expanded faces that share a family and
weight with another face are listed as disabled with the reason (a condensed family with no sibling
at its weight stays usable); italic faces are skipped because a font identity has no style. Each row
shows the face's style name beside its weight. Copies of the same face (same PostScript name)
collapse to one; different faces that declare the same family and weight (for example Black and
Heavy at 900) are all listed and all disabled, naming each other, because a project font identity
cannot tell them apart and choosing one would be arbitrary. Add such a file with Upload and choose a
weight. The server scans only the standard font folders of the current OS (macOS:
`/System/Library/Fonts`, `/Library/Fonts`, `~/Library/Fonts`; Windows: `%WINDIR%\Fonts`,
`%LOCALAPPDATA%\Microsoft\Windows\Fonts`; Linux: `/usr/share/fonts`, `/usr/local/share/fonts`,
`~/.local/share/fonts`, `~/.fonts`), addresses files by opaque ids, and serves them only to loopback
requests; the browser never sends a path. The scan is cached and repeats when the top level of a
folder changes (a font installed through Font Book or a package manager); a font installed into a
nested subfolder may need a restart of the editor server to appear.

Blank project starters, blank screens, and the first screen in a newly added layout use a white solid
background. Explicit duplication preserves the source screen exactly. Linear-gradient backgrounds
offer eight semantic direction presets backed by the persisted angle, while the numeric angle remains
available for precise custom direction; both editor preview and export use that same project value.

The Inspector offers an optional bounded blur for Screenshot and Image elements. Device Frame exposes
the same effect as `Content blur`, which softens only its screenshot and keeps the bezel sharp. A zero
value removes the optional field, and editor preview and export share the same rendering behavior.
New Screenshot and Image elements preserve the decoded asset aspect ratio at insertion. Their shared
Content mode control presents `Fill` for cover-and-crop and `Fit` for uncropped containment.
Screenshot layers add `1:1`, which places source pixels unscaled: choosing it sizes the box to the
source, rounds its position, and clears rotation, opacity, corner radius, blur, and crop. In 1:1 the
Inspector replaces size, rotation, and opacity with a note and hides radius and blur, bringing any of
them back only while an outside edit has set it so it can be undone. It shows **Crop
top/bottom/left/right** in source pixels (each edit resizes the box to the cropped source), the
canvas offers no resize or rotate handles, and a drag lands on whole pixels. Every `native-placement` Issue for the layer is repeated as a warning under
those fields, so a shot that export would reject is flagged before export.

Official device artwork that is not a frame preset is composed from the multi-selection Inspector.
Selecting exactly one top-level image layer (the bezel, with a transparent screen) and one top-level
screenshot layer on the same screen adds a **Device bezel** section with **Compose bezel**. It
decodes the image as the renderer draws it (EXIF orientation applied), finds the screen with the core
`detectBezelScreenArea`, and builds the group with the core `createBezelGroup`, so the result is the
same **Device bezel** group, with its **Screen** and **Bezel** children, that `screenshots element
bezel <screen> <image> --screenshot <shot>` writes with `--x`, `--y`, and `--width` set to where the
image layer shows the bezel: its aspect ratio contained and centred in the layer box. **Screen
radius** (default 0) rounds the screenshot's corners in bezel image pixels, exactly as
`--screen-radius`. The group keeps the image layer's rotation (placed so the rotated bezel stays
where the layer showed it), opacity, visibility, and lock, and its **Screen** child keeps the screenshot
layer's opacity, visibility, and lock; for layers at those defaults the group equals the CLI's. The
group takes the stacking position of the upper of the two layers, becomes the selection, and the
change is one undo step on that screen only. When the image has no transparent screen enclosed by
its frame (a JPEG or a flattened PNG), or is too large to scan, the section says so in place and
nothing changes; `screenshots element bezel --screen-area` places such a screen by hand.

Text boxes expose independent horizontal (`left`, `center`, `right`) and vertical (`top`, `middle`,
`bottom`) alignment. A **Theme role** is a semantic marker used the next time a design pack or
project pack is applied; assigning it alone does not silently change the current color or font, and
the Inspector must say so next to the control.

Layouts, output families, locales, and Panorama composition may change how content is projected, but
the interface must preserve scope: an action explains which layout, locale, output, screen, or element
it affects and must not silently mutate a sibling scope.
The Layers panel keeps the same `Add screen` action available in every exact-size editing scope. Moving
between master and variant sizes uses the sizes bar instead of a second navigation
control in the Screens header. New projects and new platform/device families normally start in
**Sync sizes**. When adding or importing the first screen in a new locale for that platform and device,
it starts in **Sync sizes** if all existing locales use it. If any existing locale uses **Separate**, so
does the new locale. Existing documents without a persisted policy retain **Separate** behavior:
adding, deleting, or reordering in an exact size changes only that size. A
new exact-size screen pairs with the next compatible unoccupied master slot when one exists; after
those slots are occupied it remains a
standalone exact-size screen and never creates a hidden master screen. Removing a master screen
preserves paired exact-size composition by detaching it into an ordinary standalone screen.
**Sync sizes** is an explicit persisted policy: add, delete, and order mirror across master and every
created exact size while each screen's layers and copy stay independently editable. Enabling it
reconciles unequal rows to the longest row and makes the resulting slot mapping visible before later
mutations follow it.
The 44 px **sizes bar** under the top bar is the one place that lists, adds, and removes exact sizes.
It shows every size of the layout for the active locale, grouped by output family
(`App Store · iPhone`) in layout order with the master first, so in isolated layouts its chips read
left to right in the order `[` and `]` step. A chip names the store slot (`Dynamic Island · Medium`; ` · Portrait` is left
out as the default), its pixels when the slot does not already name them, and its **Master** or
**Variant** role. Its tooltip spells out the App Store Connect group
(`iPhone with Dynamic Island (medium display)`), the device range with its model count
(`iPhone 14 Pro – 18 Pro · 8 models`), the full device list, and the pixels; a size the catalog lists
no devices for shows only its pixels. A family's sizes stay listed when another compatible
master screen is selected. A chip opens the active slot's screen when that size holds one, else the
size's first screen, and the current size is marked without a redundant `Current` action.
**Add size** lists each family's missing sizes under that family and the families the layout lacks
under **New destination**; adding a size to another family first opens that family. **Remove size…**
acts on the current size: on a variant it removes that complete exact-size row, on a master it removes
the whole family from the locale, and it is disabled for the last family and for a standalone
exact-size screen. Both removals use the labelled app-owned confirmation, follow the visible
Separate/Sync sizes scope, and undo as one step; deleting an individual screen changes only the slot
scope described above. The Inspector's Screen tab keeps only **Screen structure** (Separate / Sync
sizes) for the screen's family. While an agent run holds the project, chips still switch sizes like
`[` and `]`, and Add size and Remove size… are disabled.
Where people pick a size to add (the Add size menu) or edit one (Status by size), a target the
catalog lists devices for is titled by those devices, up to three and then `+N`
(`iPhone 18 Pro · 17 Pro · 17 +5`), with ` · Landscape` only for landscape targets. The App Store
slot and pixels follow as the detail (`Dynamic Island · Medium · 1206 × 2622 px`), and the full
device list is the tooltip. The sizes bar, Export, Overview rows, the Screens header, Apply to, and
the artboard caption keep the slot name, because they describe what is exported and uploaded. A
Feature graphic is one image per listing, so the Sizes bar offers it only to a **Separate** family,
and **Sync sizes** stays disabled while the family has one.

**Issues** lists pre-export problems in the active layout. It reads the core validation engine
(`@screenshot-studio/core/validation`), the single source the Export dialog and `screenshots check` share; issues
are derived on demand and never persisted. Blockers come first, and every row names its screen and
size and offers **Go to** and a fix:

- *Text overflows its layer box* (warning) is measured with the shared renderer's text layout: lines
  the fixed-height box drops, or a single line taller than the box. It is reported only once every
  project font has loaded, so fallback metrics never raise it. **Fit text** sets the largest whole
  font size that fits, on that screen only, as one undo step.
- *Missing glyphs* (warning) flags visible text set in a built-in font whose content has characters
  that font cannot draw (see `docs/typography.md`); the row names the characters, their scripts, and
  the font to register, or the registered font to set the text in. Its fix reads the live layer: **Use {font}** sets the locale's recommended
  script font (for example Noto Sans JP) once the project registers it, at the registered weight
  closest to the layer's with a tie going to the heavier weight, as `screenshots font apply` does.
  Otherwise it sets a bundled built-in identity that draws every character, for example Studio
  Display for Vietnamese set in Studio Sans (which lacks Vietnamese tone letters), at the closest
  weight. It changes only that layer on that screen, as one undo step. When neither exists, for
  example a CJK locale before its font is added in Fonts, or for emoji, Go to is the only action.
  The fix never registers a font itself. The list's footer
  explains each fix it offers and names the font of a **Use {font}** button, for example "Use Noto
  Sans JP sets the text layer in a font that draws all of its characters, on this screen only."
- *Screen missing in a locale* (blocker) compares each locale with the layout's first locale. Locale
  screens have no persisted link and may be named per locale, so a locale lacks screens only where
  one of its size rows is shorter than the first locale's row. Names then pick which screens are
  missing, because locale copies keep them; when names differ, the trailing screens are reported. A
  Sync sizes family is compared by slot, and **Create from {first locale}** copies the slot into every
  size that family has; a Separate family copies only that screen. The copy keeps the source name
  and takes the target locale's text direction. A size row that exists in one locale's Sync sizes
  family but not another's is a sizes difference, not a missing screen.
- *Highlight cannot be placed exactly* (blocker) flags a visible text layer whose colour fragment
  has an edge the shared renderer cannot place: inside a character, inside a word whose letters join
  (Arabic script), or inside a run of the other writing direction, such as "15 Pro" alone within
  "iPhone 15 Pro" in Hebrew copy. Highlighting the whole run is exact. Go to is the only action.
- *Text has no highlights* (warning) flags a visible, non-empty text layer without highlights whose
  base-locale counterpart, or else whose primary-size counterpart, has some: a translation or edit
  dropped them, or they were never added there. Counterparts pair the way copy and translation
  import pair them. Go to is the only action; `screenshots element text --markup` or a translation
  file with bracket markup sets them.
- *Image missing from the project folder* (blocker) is the editor's missing-asset placeholder: a
  background, or a visible screenshot, image, or device-frame layer, whose project image did not
  load. It is reported per screen and layer once the image cache has loaded, and the row names the
  project path. **Replace** goes to the screen and opens the existing picker for that background or
  layer. Project Home's missing-asset readiness reads the same check across every layout.
- *Screen size differs from its connected strip* (warning) flags a connected screen whose artboard
  differs from the first screen of its exact strip, because seams would then mix scales and heights.
  **Match strip** resizes every screen of that strip that differs and fits its composition, as one
  undo step.
- *Screen has no visible layers on this size* (warning) flags an exact-size screen without visible
  layers whose primary screen has some, for example when layers were added to the primary size only.
  A slot that is blank on every size is not reported. The CLI fills such sizes with
  `screen fill-sizes`.

Export folders apply only to the CLI (`--out`, or `export/` next to the project); UI export renders
into a private staging folder and hands the bundle to the browser as a download, so Issues has no
export-folder row.

**Status by size** in the Layer tab lists, for the selected text layer, every exact size of its
screen slot (the master screen and its variants) with whether the layer fits there. It reads the
same Issues, so fit is never measured twice, and shows *checking* until project fonts have loaded.
Layers keep no persisted link across sizes, so a size whose layer structure differs from the
selected screen's shows *no matching layer* rather than guessing; a hidden counterpart shows
*hidden*. **Fit** on a size sets the largest whole font size that fits that size's layer only, as
one undo step.

**Apply to** in the Inspector footer is one picker row that chooses which exact-size screens the
next edit writes to: **Only {size}** (the default), **All {destination}** (every size of the
screen's slot), or **All destinations** (that slot in every destination of the layout). The size name
drops Portrait, the default orientation, but keeps Landscape, Square, and qualifiers such as High-res;
a size without a name of its own leads with its family (`Phone · Portrait`, `Phone · High-res`). Long
names wrap between ` · ` parts instead of truncating. The text Size field repeats the same picker. One edit writes literal values into each screen in scope as a single undo step; it is never
a per-size override inside a screen, and screens of other locales are never touched. Layer edits
reach the matching layer on each size by the same structural match as Status by size and skip
unmatched or locked layers. Pixel metrics (position, size, font size, spacing, shadow, radius) are
written through the same fit used when a size is created, so they scale with each artboard; every
other field is copied. Each counterpart takes the edited layer's fitted value for every changed
field, replacing it rather than applying a delta, so editing position on one size also replaces
manual placement on the others in scope. A size that cannot take the fitted value within its limits
is skipped. In the Screen tab the scope applies to Background and Text placement. Destinations keep
no persisted slot link, so **All destinations** pairs a destination only when its master screen at
the same position has the same name, and skips it otherwise. Once the scope reaches past this screen,
the footer counts only the screens the next edit will write and names how many sizes and destinations
it skips. The scope is editor state only: it holds while the same layer (or, with nothing selected,
the same screen) stays selected and resets to **Only {size}** on any other selection or reload;
multi-selection keeps editing the selected screen only.

**Stored on this screen** at the top of the Screen tab shows, read-only, the locale and its text
direction, destination, export size in pixels, and layout that the screen
persists. Another locale or size is another screen, so none of these change in place.

**Text placement** in the Screen tab (**Top**, **Bottom**, **Side**) is a one-time preset: it writes
literal positions, stores nothing on the screen, and leaves later edits free. The screen's visible,
unlocked text layers stack in their current top-to-bottom order at the full width of a text region,
centered vertically; their font size and box height stay, so text reflows and Issues reports any
overflow with **Fit text**. A stack taller than its region grows past it but stays on the artboard,
even if it then overlaps the media. Its screenshot and device-frame layers are fitted into a media region as
one block that keeps its arrangement and aspect ratio, so a preset gives the same result whatever
was applied before. Side puts the text on the start edge of a right-to-left screen. Images, shapes,
groups, and locked or hidden layers stay put. Applying a preset again moves nothing and records no
undo step. The preset follows **Apply to**, is one undo step, and is disabled without a visible,
unlocked text layer.

**Locale matrix**, opened from **Locales**, lists the first locale's screens as rows against every
locale as columns, for the exact size the matrix was opened on. A cell says whether the screen exists
in that locale, and each cell matches the missing-locale entries of Issues. The header names the
layout, the structure, the shown destination (Sync sizes) or size (Separate), the screen and locale
counts, and how many cells are missing; blockers that Issues lists for other sizes or destinations
are counted as **in other sizes**. A missing cell offers **+ {first locale}**, the same fix as
Issues: it copies the screen with the target locale's text direction, into every size of a Sync
sizes family and into the shown size only under Separate, as one undo step through the usual save
path. Screen structure is stored per locale, so a cell's tooltip says which of the two its own click
does. Under Sync sizes a size's row is missing together with its slot.

### Canvas

Canvas overlays are editor-only: they are drawn over the stage and never reach the renderer or
export. The canvas footer holds zoom, Fit, and the canvas pattern menu; **Add** at the canvas's top
left opens the Add panel, the same entry as the Layers add button.

Each preview shows its screen name above the artwork. An Overview row shares one size and locale,
so its header names the size and its master or variant role once, for Panorama rows too, and the
screens carry no caption. Focus shows a lone screen, so it adds the caption below the artwork: size,
pixels, and locale.

On the editable artboard a selection shows a **W × H** badge below its rotation-aware bounds, in
artboard px: the layer box for one layer, the selection bounds for several. A single unlocked text
layer also gets a selection toolbar above it with **Font**, **Color**, and **Fit**, the same edits
the Layer tab makes; Fit is the Fit text fix and is enabled only while the layer overflows. Badge and
toolbar step aside while a layer is dragged or transformed, so the pink snap guides stay readable.
While a layer is edited inline the badge stays hidden, and the toolbar shows only while words are
selected in the text. With a selection, focus outside a control, and no menu open, arrows nudge it 10 px
and Shift+arrows 50 px, one undo step per press; locked layers stay put. ⌘D duplicates, ⌘G groups,
and Delete removes the selection.

The chords (⌘Z, ⇧⌘Z, Ctrl+Y, ⌘G, ⌘D, ⌘/) and the navigation keys work whenever focus is outside a
text field, select, or dialog and no menu is open, so they still work right after a click leaves
focus on a button, link, or layer row. Arrows, Delete, Backspace, T, and R also wait for focus
outside buttons and links, which use those keys themselves. `[` and `]` open the previous or next
size, the Overview rows in order, landing on the same slot when the row has it and stopping at the
first and last row; `O` switches between Focus and Overview; ⌘E (Ctrl+E) opens Export; ⌘K (Ctrl+K)
opens the search; ⌘J (Ctrl+J) toggles the Agent panel. The app cancels the browser default so Ctrl+K
and Ctrl+E do not move focus to Chrome's address bar, and Ctrl+J does not open its downloads. Letter shortcuts match the typed character, so AZERTY keeps Z on its Z key;
where the layout has no Latin letter (Cyrillic), they use the physical key instead, with the same
result for the bracket keys. `[` and `]` also work when Option or AltGr produces them.

With words selected in the inline editor, the toolbar's **Color** highlights those words instead of
recolouring the layer. A press on Color commits the text and keeps the words selected for the
picker, and the toolbar stays on them until the canvas is pressed or focus leaves for another
control. The selection grows outward to edges the shared renderer can place exactly: to whole
characters, to whole words of joined (Arabic-script) letters, and to the whole run of the other
writing direction, such as "iPhone 15 Pro" in Hebrew copy. Colouring words inside a highlight cuts
it back, touching highlights of one colour merge, and the layer's own colour removes the highlight
from those words. A ninth highlight is refused with a note in the toolbar. One picker session on
the same words is one undo step. A press on Color commits the typed text first, so typing and then
highlighting makes two undo steps: the first undo removes the highlight, the next the typing. The change follows **Apply to** and skips a counterpart that is
locked or whose text differs; each size snaps the words in its own writing direction. While a
highlighted layer is edited inline, the editor paints the highlights over the typed text, carried
over each edit as the commit carries them. This view is editor-only: the browser lays the text out a
second time over the textarea, with the same box, font, spacing, direction, and wrapping. Should a
browser ever wrap the two differently, the colours sit off the typed letters until the text is
committed; the canvas and export draw the committed highlights through the shared renderer and are
unaffected. The Layer tab lists a text layer's **Highlights** under Content, each with its colour
and words. **Remove** takes that highlight out whole, without snapping, as its own undo step and
under the same Apply to rule; focus moves to the next row, or to Content when none is left.

A text layer that Issues reports as overflowing gets an amber state on every artboard that shows it:
an amber frame on the layer box, which stays the box the layer is moved and resized by, and a dashed
amber outline over the height the text would take without the box limit. The canvas reads the same
Issues, so it never measures fit a second time and stays empty until project fonts have loaded. On
the editable artboard a **Fit text** hint at the box's bottom-left corner applies the same fix as
Issues, on that screen only, as one undo step; it is disabled when even 1 px does not fit. For the
selected text layer the selection toolbar's Fit takes its place. The state steps aside while a layer
is dragged, transformed, or edited inline.

### Agent panel

**Agent**, the rail item after Locales, opens a 288 px panel in place of the Screens → Layers tree.
It runs an official agent CLI that the user installed and signed in to with their own subscription
(server rules: [`docs/architecture.md`](architecture.md)). Its header picks the agent on one row and
the model and effort on the next, from `/api/agents`; each agent lists its sign-in state and version.
The model trigger names the exact model (**Sonnet 5.5** by default) and the effort trigger the level
(**High effort** by default, from Low to Max); an agent without listed models shows
`CLI default model` and no effort picker. Changing the agent returns both to that agent's defaults. The browser remembers the last agent, model,
and effort the user picked for the next page load while the registry still offers them; **Start with
agent** overrides them. On Windows the picker works as elsewhere, with two differences
([`docs/agents-windows.md`](agents-windows.md)): Codex becomes ready only after a check that its MXC
Windows sandbox keeps a canary folder unreadable (Windows 11 24H2 build 26100.9278, 25H2 build
26200.9278, or later), and otherwise shows **Sandbox unavailable** with the reason and **Check again**;
Claude Code shows **Not supported on this system**, because its Bash sandbox, which keeps the store
upload keys out of reach, does not run on native Windows, and the panel points to running it yourself
in the project folder (for example from WSL2). When the selected agent cannot run, the panel says why and what
to do: **No agent found** when no CLI is installed (each links to its official setup page; the
editor works without an agent), **Not signed in** or **Signed in with an API key** with the CLI's
own Terminal sign-in command, **Update needed** below the verified version, **Could not be checked** when
the CLI did not start or answer in time (**Check again** probes it anew), **Sign-in is not saved** when
Codex keeps its sign-in only in memory, with the setting to change, and **Unavailable**
with the reason. The picker shows each agent's readiness. If an agent can run but requires consent,
the panel shows the policy reason and consequences, **Read the terms** with the date the policy was
checked, and **I understand, enable {agent}**. Send stays off until you consent. **Revoke consent**
under the picker withdraws consent. An agent the editor cannot run yet says **Not supported in the editor yet**. **Check again**
reads the registry again. Agent purple marks only what a run
does; manual work keeps the blue accent.

A project created from the **Start with agent** starting point in New project opens with this
panel and its first run already started. If that agent can no longer run when the Workspace opens,
the message shows as a failed turn with **Retry** instead of being sent.

The composer sends with Enter; Shift+Enter adds a line. Each message starts one run with only that
text, so the CLI does not remember earlier messages; the history is editor memory that **New chat**
clears and is never written to the project. The browser tab keeps the latest 30 turns of each
project's chat text in session storage, so a page reload brings them back under a **Restored after
the page reloaded** divider; closing the tab drops them. Restored turns keep only a count of their
images (`2 images not kept after reload`); a turn that had images shows no **Retry** or **Ask agent
to fix**, since those would resend it without them. A run the reload cut off reads as failed. A pending edit is saved before the run starts. While
the run lasts, its message shows the agent's plan as steps (`Running · step 2 of 3`), whether it is
`Thinking` or `Changing the project`, the last command it ran, and **Stop**, and a canvas banner
says `{agent} is editing this project`. Editing pauses for the run: the canvas, Layers, and
Inspector are inert; Undo, Redo, Export, Issues, the layout menu, the resource dialogs, and Projects
are disabled; only view keys (`[` `]`, `O`, ⌘J) work. The composer still takes the next request, and Send waits for the
run to end. Esc closes the panel and leaves the run active. **Stop** ends the run. For an edit, the editor undoes changes to
`app-store-screenshots.json` and keeps other files the run changed. Stopping a comparison leaves
outside edits in place.

**Attach images** gives the agent a reference, mockup, or screenshot as context for that one request.
The paperclip button (keyboard reachable) opens the file picker, dropping files on the panel shows a
dashed drop zone, and pasting an image into the composer (⌘V / Ctrl+V) attaches it. Thumbnails sit above
the input, each with an accessible name and a **Remove** button; a file that is not an image or exceeds
a limit shows its reason beside its name, and Send stays off until it is removed. Only PNG, JPEG, and
WebP are accepted, judged by the file's bytes rather than its name; the limits are 5 images of at most
10 MB each per message. The composer notes that attached images are sent to the agent's provider with
the request, through the user's subscription. Images belong to one message and one run: the message
shows its thumbnails from editor memory, **New chat** frees them, and **Retry** and **Ask agent to fix**
send the same images again (the latter puts them back in the composer). An image reaches the project
folder only when the user asks the agent to use it: the agent runs `screenshots asset import`, which
stores a validated copy under `assets/imported/`, then assigns that path to an element. Undo run and
Stop restore `app-store-screenshots.json` only, so an imported copy stays on disk, unreferenced.

A rejected result was already rolled back by the server: the panel says so, with the schema reason
under **Show details** and **Ask agent to fix**, which prefills the composer. A usage limit names
the reset time the CLI gives and says nothing changed only when the verdict says so, with **Switch
agent** and **Retry**; other failures show the server's fixed message and **Retry**. After a run
that changed or was rejected, and after Undo run, the Workspace reloads the project from disk
through its usual resource load without saving the stale client copy, and keeps the current canvas
visible until the new project is ready; the canvas therefore shows the agent's result through the
renderer that export uses.

An accepted run that changed the project turns the panel into **Review**: the agent's summary,
**Changes** with each changed screen's locale and size and **Go to**, and **Checks** (schema
validation passed, and the Issues count with **Issues**). **Keep changes** drops the pre-run
snapshot; **Undo run** restores it as one write and is refused once the project changed after the
run. Undo run covers only `app-store-screenshots.json`, and ⌘Z history starts fresh after the
reload. A review survives an editor reload while the server still holds the snapshot.

An empty chat shows **Suggestions**: **Make it sell**, **Write store copy**, **Match a reference**,
and **Translate** prefill the composer with an editable request and never send it (Translate leaves a
`[locale, such as de]` placeholder to replace); **Critique my set** starts a critic run. The
`screenshots mcp` prompts send the same requests.

**Make it sell** checks **Compare concepts first** when the selected agent supports it.
**Compare** asks for two or three written pitches. On macOS, comparison requires Claude Code.
On Linux, Claude Code and Codex require a working Bubblewrap sandbox. Windows does not support
comparison. Claude Code comparison is also unavailable when the computer has a managed MCP
file or the editor cannot check for it. When the checkbox is absent, **Send** starts a direct edit. If the project-specific
isolation check fails, **Retry** returns the brief and attachments to the composer. If you have
already started another request, the editor asks before replacing your draft or attachments.

The editor keeps outside edits made during the run and reloads when it confirms a change
afterward. A missing or invalid file shows the load error with **Retry workspace resources**.
If the check or reload times out or the server returns a temporary error, the editor keeps the
current copy and its undo history. You can continue editing and saving.

Select a pitch to compare palettes and compositions. Choosing an image source prepares an editable
brief with the original attachments. **Send** starts the edit.
Clear the checkbox to edit directly. A reply without recognizable options stays visible as text.
Once a reload has dropped attachments, start a new comparison with the originals.

**Illustrate with Codex** appears on illustrated pitches when Codex is ready. Choosing it switches
the editor to Codex and checks the option in the composer. To skip the pitches, select Codex,
clear **Compare concepts first** if shown and check **Illustrate with Codex**. Review the attachments before
sending. The image tool uses your Codex allowance for that edit and is off again for the next one.
[How illustrated edits work](agents.md#optional-artwork).

After **Keep changes**, the chat asks once whether to get a second opinion.
**Run critic** starts a critic run and **Not now** dismisses the offer; sending anything else, Undo
run, or New chat drops it. The selected agent exports the set for a read-only review. It checks
[what stands out on each thumbnail](agents.md#review-the-set-at-thumbnail-size) against the headline
and verifies details in the full PNGs. Its message ends with **Apply findings**,
which prefills the composer with the report as an ordinary edit request, so the user deletes the
findings to skip before sending. A critic that changed the project is rolled back and its message
says so with **Retry**.

Whenever a run changed files in the project folder outside `app-store-screenshots.json` (an agent's
own edits, or the CLI's imported images, fonts, themes, and templates), the finished message and the
Review list them under **Other files · N** with each path and `added`, `changed`, or `removed`
(`AGENTS.md` and `CLAUDE.md` first, the first 50 then `and N more`), and say that Undo run and Stop
don't restore them. The message's own text then names "the project file" instead of "the project",
for example `No changes to the project file.` When the folder was too large or unreadable to compare,
the message says changes to other files are unknown.

Opening the panel focuses the composer. When Stop, the review, or the composer disappears, focus
moves to the composer or **Keep changes** instead of the page. The running status is a polite live
region, and failures are alerts.

### Projects and Workspace navigation

`/` is the source-neutral Projects surface. When no managed or recent local projects exist, it shows
the App Home first-run hero: a product headline with local-first and strict-validation assurances
beside exactly two action cards, `New project` and `Import`. Once projects exist, the same
route shows a preview-led gallery. A project card opens its source-safe active session directly in
Workspace. Its overflow menu keeps managed archive and permanent deletion behind the existing
archive-first confirmation flow; local cards can only remove recent-history entries. Slow opens show
a delayed, card-bounded `Opening workspace…` status without shifting card content.
An unavailable local source remains visible because it may live on temporarily disconnected storage,
but its card exposes a directly labelled destructive history icon beside the left-aligned recovery
message and states that project files stay untouched.

**New project** offers **Start with agent** as its first starting point, on first run and in the
gallery alike, when `/api/agents` lists an agent that can run now: signed in with a subscription,
at a verified version, and allowed by its policy (an agent at your own risk needs the consent given
in the Agent panel). Projects loads the registry once with the page; without it the dialog has no
agent starting point. Choosing it starts the project from the blank starter with the
dialog's name, destination, and layout mode, and expands the card into a composer in agent purple:
the description, the same agent, model and effort pickers as the Agent panel (inline here), and
the destination the agent builds for; the first run uses the chosen model and effort. Languages,
more stores, and sizes are requested in the description. Up to five images (app screenshots, a
logo) attach the same way as in the Agent panel composer: the Attach button, drop, or paste, each
checked by its bytes. **Create with {agent}** creates the project through the same path, then opens
its Workspace with the Agent panel, which sends the first message itself with those images: a fixed
line asking for the first screens, the destination, then the description. The request and its images
stay in page memory, never in the URL or the project, so a reload cannot start a second run. A creation failure shows in the dialog like any
other New project failure.

New project, project folder/archive import, Capture folder import, and gallery reopen all activate the
exact receiver before navigating to its canonical `/editor/[entryId]` Workspace URL. Opening that
URL in another browser activates the same Project Library entry before Workspace loads; invalid or
unavailable identities show a visible error and never fall back to another active project. `/editor`
remains a compatibility route for sessions whose Project Library entry identity is not available.
Capture folder is a choice inside `Import`, not a third top-level first-run action. The editor tool
rail exists only in Workspace. It holds the Select and Hand tools, the Layers panel toggle, one
entry per resource (Screen templates, Design packs, Fonts, Project images, Locales), each opening
its dialog rather than an intermediate panel, and the Agent panel toggle. Every item carries a short
caption under its icon (Select, Hand, Layers, Templates, Packs, Fonts, Images, Locales, Agent, Play,
Projects) that its accessible name contains, and active items get the light accent fill. Its bottom group holds Play and the
`Projects` home action, which drains pending saves, preserves project-keyed workspace state, and returns to
`/`; save failure blocks that navigation and leaves the current Workspace mounted. If the project
source was moved or deleted, an app-owned confirmation may offer an explicit `Close without saving`
recovery action; Workspace must never discard the active client state automatically.
The Workspace top bar starts with a `Screenshot Studio / project / layout` breadcrumb whose product-name
button is the same Projects home action; Focus / Overview stay centered; the locale menu, Issues with its
count, Inspect, and Export sit on the right; Issues moves into the toolbar overflow
menu with Inspect at narrow widths. Export shows how many files a store-bundle export with the
dialog's default filters writes, computed by the same bundle builder the export route uses, and
shows no number when that bundle cannot be built.
The 44 px sizes bar sits directly under the top bar and stays visible at every width (see §3).
A 34 px **status bar** closes the Workspace under the canvas and panels. It starts with the Undo
and Redo buttons, visible at every width and disabled when there is nothing to undo or redo, then
shows the save state,
the active screen, the current layer selection, and that screen's size, as in
`Save Fast · Save fast headline · iPhone Dynamic Island · Medium` (`No layer selected` or
`3 layers (2 text · 1 shape)` take the layer's place), then the key hints `[ ] Size`,
`O Focus/Overview`, `⌘K Find`, `⌘Z Undo`, and `⇧⌘Z Redo`, which hide below the medium width. The save state
reads `Saving…`, `Saved ·` with the time of the last successful save, or `Save failed · last saved`
with that time (`nothing saved yet` when no save has succeeded since the project opened), so a
failure still says how far the work is durable. The save cell is plain text, not a live region, so
autosaves are not announced; the `Save failed: …` alert keeps announcing the error. The time is
editor state, cleared when another project loads, and never part of the Project document.

The open Workspace picks up changes that the CLI or the user's own agent makes to the project file,
without a restart. Detection works as described in [`docs/architecture.md`](architecture.md). With
no unsaved edit, the canvas reloads in place through the usual resource load and keeps the current
screen and selection where they still exist. ⌘Z history then starts fresh, as it does after an agent
run. An edit made while the change is detected or loaded is never dropped or used to overwrite the
file. Its save is rejected instead, and an alert says **This project changed outside the editor.**:
the latest edits were not saved, so they did not overwrite that change. **Load latest version**
loads the file from disk and discards those unsaved edits. There is no option to keep the editor's
copy over the external change. The check pauses while an in-app agent run holds the project, because
that run reloads the Workspace itself.
Play opens a full-screen, read-only scene in the editor's current appearance with the files that bundle writes for the active
destination, size, and locale, in file order. The current screen is centered at full size with its
neighbours smaller and dimmed beside it; connected layouts show each screen's exact export crop
through the same `EditorStage`. Screens change with eased motion, not scrolling, and reduced motion
switches instantly. Autoplay advances every 3 s with a progress bar per screen and stops on the last
screen; buttons, arrow keys, dragging, a sideways wheel, or a progress-bar click pause it, and Space
toggles it. Play never changes the active screen, view, or project, and is disabled when that
bundle cannot be built.
A project saved with an older schema version stays an available Projects card and opens its Workspace
route, but Workspace shows the **Update project file** dialog instead of the canvas. It names the
file's schema version, the version the editor opens, and each migration step, and says the file stays
exactly as it is until **Update project** is chosen. That button writes the migration through the same
locked, revision-checked write as a save, then loads the project. If the file changed after the dialog
read it, nothing is written and the project loads again with its current state. **Back to Projects**,
the Close button, and Escape leave the file untouched. A project from a newer schema version shows the
load error with advice to update.
Project folder and archive import discard Finder's `.DS_Store` metadata and skip, without copying,
paths outside the portable project layout, such as `export/` output or extra root files. Hidden,
credential-bearing, or private-key paths still reject the whole import, and resources the project
document references must be present.

## 4. Responsive and accessible behavior

The workbench prioritizes the canvas while keeping controls reachable. At narrow widths, secondary
regions may collapse, overlay, or move into overflow; they must remain keyboard-reachable and retain
their labels. Important canvas controls occupy the remaining viewport rather than disappearing behind
a panel.

All interactive controls have accessible names, visible focus, disabled semantics, and keyboard use.
Menus support predictable focus movement and dismissal. Dialogs use `DialogShell`'s configured initial
focus: the heading when context must be announced, otherwise the body control that already took focus
or the first actionable one in the body, with the header Close button as the last resort. They trap
focus while open, return focus to a live trigger (a menu action focuses its menu's trigger before it
opens one), fall back to the Select tool when that trigger is gone or disabled, and allow Escape only
when cancellation is safe.
When a commit removes the focused control, focus moves to its replacement or a nearby live control,
because focus on `<body>` hands arrows and Delete to the canvas selection.
Errors use alert semantics and identify a recoverable action; progress is announced without pretending
that a durable operation is complete.

Motion is short, calm, and functional. It clarifies a change of state rather than acting as decoration,
and reduced-motion preferences remove nonessential animation.

## 5. State and destructive-action rules

Loading, empty, unavailable, validation-error, save-error, and missing-asset states leave the user
oriented and preserve safe work whenever possible. A failed save keeps the editable value visible and
identifies that it is not yet durable. A missing asset produces a visible placeholder instead of a
crash. An invalid project prevents unsafe editing rather than being silently repaired.

Destructive or irreversible actions state their scope and consequence before work begins. They require
an explicit confirmation that cannot be mistaken for an ordinary close or navigation action. Cancellation
and failure preserve the prior active project and workspace state whenever the operation has not been
durably committed.

Local and managed sources have different capabilities. The UI may reveal a local path only when that
source safely provides one; it never exposes managed server paths, source locators, credentials, or
internal recovery data. A browser file selection is an import input, not permanent authority to edit
an arbitrary local filesystem path.

## 6. UX boundaries

- Do not add UI-only fields, prompt history, translation databases, or server metadata to the Project
  document.
- Do not offer generic remote asset fetching, system-font fallback, hidden filesystem mutation, or a
  second rendering/export path.
- Do not turn templates, themes, or starter content into hidden runtime state; persisted results remain
  ordinary strict Project literals.
- The **Templates** rail item opens a preview gallery with **Built-in** and **Project** tabs. Built-in
  lists the output starters and every screen of the built-in screen packs. A search box matches
  name, description, output, and style. The **Output** filter starts on the active screen's
  destination and device family and can widen to all outputs. The **Style** filter (Built-in only)
  narrows to one Design pack's screens, and the **Orientation** filter splits portrait from landscape.
  Styled pack screens show their shipped static preview; other templates show a striped placeholder
  in their artboard proportions. Each tile is a button: choosing one creates one ordinary editable
  screen in the active layout and locale, selects it, and closes the gallery. Every tile is disabled
  while a create is in flight, and the busy tile reads **Creating…**.
- **Create a managed project** filters its starting points to the selected destination: iPhone and iPad
  portrait; Android phone, Android tablet portrait, and Play Feature Graphic; or Web desktop and Web
  mobile. **Blank** remains explicit, and the existing generic project starters remain available
  where supported. Targeted starters open on their exact persisted variant.
- The Design packs dialog lists built-in **Design packs** beside the project's own **Project packs**.
  Each built-in pack shows a sample of its background, palette, and type. Applying either source is
  explicit and bakes editable color and typography literals into the active layout; **Apply pack**
  also replaces every screen background in that layout with the pack background. The project never
  stores a global pack reference.
- The same dialog lists built-in **Screen packs** for the active screen's output family. **Add screens
  from pack** appends each pack screen as an ordinary editable screen in the active layout and
  locale, then selects the first one.
- Packs from the project's `packs/` folder list after the built-ins with a **Project** badge, design
  packs with the built-in Design packs and screen packs with the built-in Screen packs, and apply
  through the same actions. A pack that fails validation does not hide the others: the dialog shows
  one warning line per broken file with its project-relative path and reason.
- A layout whose only screen has no layers presents **Your blank screen is ready** with **Create from
  template**, **Import capture folder**, and **Keep blank screen** instead of relying on an
  unexplained empty canvas.
- **Add device mockup** creates a presentation frame with a visible empty drop target. **Place
  screenshot in mockup** is a separate action; an assigned local screenshot can be replaced or
  removed later. The inspector exposes project-image Choose, Replace, and Remove actions rather
  than making users edit the persisted project-relative `assetUrl`. Frames do not change the screen
  destination, family, or output target. Preset names and thumbnails describe brand-neutral bundled
  geometry, not official device artwork; official Apple frame artwork is not bundled. **Choose frame**
  thumbnails draw each preset through the shared renderer over a neutral demo screen, enlarge slim
  devices toward their camera end, and show a finish swatch beside the name.
- Project-image pickers combine reusable images already owned by the project with an explicit system
  file-picker import. A successful import copies the validated image into project-local `assets/`
  storage and immediately applies that resource to the current action; users never enter an asset URL
  or filesystem path by hand.
- The **Images** rail item opens **Project images**, a library of the images the project already
  owns (`assets/` and `screenshots/`) with search and **Import image…**. It has no target: import
  copies the file into `assets/` through the same asset route and selects it without changing any
  screen. **Insert as image** adds the selected image as an Image layer on the current screen and
  closes the dialog. Replace… and **+ Add → Image** keep their own target pickers.
- **Generate artwork…** opens the [optional artwork workflow](agents.md#optional-artwork).
  Each paid preview needs confirmation. Only saving imports the PNG. From a creative direction,
  **Back to brief** returns to the agent with the saved paths, leaving the canvas untouched.
- Do not make UI automation, provider-backed translation, cloud collaboration, or telemetry implicit
  product behavior.
- New UI patterns should compose the shared primitives and tokens, preserve responsive/accessibility
  behavior, and make their durable scope explicit.
