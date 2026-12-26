# Localization

Screenshot Studio localizes a screenshot set without an AI provider, a translation service, or a
network connection. A locale is a cloned set of screens. Text gets into it through a plain CSV or
JSON file that a person, a translation agency, or a coding agent fills in. The CLI writes the
translations back through the same validated path as every other edit and then checks that they fit
their text boxes.

Two file exchanges share that write path:

| Command | Use it for |
|---|---|
| `screenshots translate export\|import` | A translation job for **one** target locale: only the strings that still need translating, with the box facts a translator needs, and a fit report on import. Use this by default. |
| `screenshots copy export\|import` | Every text layer for several locales in one sheet, without context or fit checks. Good for review or bulk edits across locales. |

`screenshots translate import` follows the same rules as `copy import`: stale sources are skipped,
unknown rows write nothing, and locked layers are left alone (see [Rules on import](#rules-on-import)).

## Workflow

```bash
# 1. See which locales exist and how far each one has got.
screenshots locale list
screenshots translate status

# 2. Clone the base locale into a new one (once per locale). Pick RTL explicitly.
screenshots locale add de --from en
screenshots locale add ar --from en --direction rtl

# 3. Write the job file: one row per string that still needs translating.
screenshots translate export --locale de --out translations/de.csv

# 4. Fill the "de" column (a spreadsheet, a translator, or an agent), then check it without writing.
screenshots translate import translations/de.csv --dry-run

# 5. Write it, and measure the result with the export renderer.
screenshots translate import translations/de.csv --render

# 6. Look at the real output.
screenshots export --locale de
```

Add `--project <file-or-folder>` when you are not in the project folder, and `--layout <id>` when the
project has more than one layout.

To correct the direction of an existing locale whose artwork is already positioned, run
`screenshots locale direction ar --to rtl --preserve-geometry`. This switches left and right
text alignment, including text in groups. Centered text stays centered. Omit
`--preserve-geometry` to mirror the artwork as well. Repeating the same direction has no effect.

## Commands

### `translate status [--locale <code>[,<code>...]] [--json]`

Lists every target locale (every locale except the base) with its counts:

```text
de: 9/12 translated, 2 untranslated, 1 locked
ar: 4/12 translated, 6 untranslated, 2 unmatched
```

- **base locale**: the first locale in screen order, the one `locale add --from` cloned from.
- **untranslated**: the target layer still has the source text (which is how a fresh clone starts)
  or is empty.
- **translated**: the target text differs from the source.
- **unmatched**: there is no unambiguous target layer, because screens were reordered, renamed,
  added, or removed, or the layers differ. These rows can't be imported. Fix the structure or
  translate them with `screenshots element text`.
- **locked**: the target layer or its group is locked. Unlock it in the editor to translate it.

Base layers with blank text don't count. `--json` adds the row keys of unmatched and locked layers.

### `translate export --locale <code> --out <file.csv|file.json> [--all] [--force]`

Writes the job for one locale. By default it holds only **untranslated** rows with an empty
translation cell. Add `--all` to include translated rows too, prefilled with their current text, so
you can review or rewrite them. Unmatched and locked rows are always left out.

A relative `--out` resolves against the current directory. An existing file needs `--force`. The
command refuses to write over the project document, its lock file, or anything under `assets/`.
The file is written through the same [safe file publication](safe-file-publication.md) as
`copy export`.

### `translate import <file.csv|file.json> [--dry-run] [--render] [--strict] [--force]`

Reads the job file, writes every non-empty translation, and reports fit problems.

- `--dry-run` validates the file and reports what would be written, plus the static fit
  findings. The project is not changed.
- `--render` measures every imported layer with the export renderer after writing (see
  [Fit checks](#fit-checks)). It can't be combined with `--dry-run`.
- `--strict` also fails the run on warnings and on skipped rows.
- `--force` writes rows whose `source` no longer matches the base text.
- `--json` prints a machine-readable report.

Empty translation cells are left alone, so you can deliver a job in several passes. Re-importing the
same file is safe: rows that already hold their translation count as `unchanged` and are still
checked for fit.

## File formats

### CSV

The file starts with a byte-order mark, so spreadsheet apps read it as UTF-8. It uses RFC 4180
quoting: fields with commas, quotes, or line breaks are quoted.

| Column | Meaning |
|---|---|
| `screen`, `element` | Row key: the base-locale screen id and text layer id. Don't edit. |
| `source` | The base text when the file was exported, with any highlights as bracket markup (see [Highlights](#highlights)). Rows whose base text or highlights have changed since then are skipped on import. |
| `<locale>` (for example `de`) | **The translation.** The only column you fill in. The header names the target locale. |
| `markup` | `true` when `source` and the translation are bracket markup, `false` when brackets in them are plain text. |
| `status` | `untranslated` or `translated` (the latter only with `--all`). |
| `target_screen`, `target_element` | The target-locale screen and layer the translation is written to. Use these ids with `screenshots element text` or `element set`. |
| `screen_name`, `slide`, `size` | The screen's name, its 1-based position in its size row, and `platform/device` (plus `@<store size>` for an exact-size variant). |
| `element_name`, `role` | The layer's name in the Layers panel and its theme role (`heading`, `body`, ...), when set. |
| `box_width`, `box_height` | The target text box, in artboard pixels. |
| `font_size`, `line_height` | The target layer's font size (px) and line-height multiplier. |
| `max_lines` | How many lines the box holds: `floor(box_height / (font_size × line_height))`. The renderer drops any line beyond that. |
| `source_lines` | Hard line breaks in the source, plus one. |
| `source_length`, `length_hint` | Source length in user-perceived characters, without highlight brackets, and an advisory budget: `max(ceil(source × 1.3), source + 4)`. |

Every column after the translation is context. Import ignores those values, so editing them changes
nothing, but it rejects columns it doesn't know. A file with two locale columns belongs to
`copy import`.

Each size gets its own row, even when the source text is the same, because each size has its own
box.

### JSON

```json
{
  "format": "screenshot-studio-translation",
  "version": 1,
  "layout": "default",
  "base": "en",
  "locale": "de",
  "direction": "ltr",
  "rows": [
    {
      "screen": "hero",
      "element": "title",
      "source": "Track every run",
      "markup": false,
      "translation": "",
      "status": "untranslated",
      "context": {
        "targetScreen": "hero-de", "targetElement": "de-title", "screenName": "Hero", "slide": 1, "size": "apple/iphone", "elementName": "Headline",
        "role": "heading", "boxWidth": 500, "boxHeight": 120, "fontSize": 48, "lineHeight": 1.2,
        "maxLines": 2, "sourceLines": 1, "sourceLength": 15, "lengthHint": 20
      }
    }
  ]
}
```

Import needs `locale` and `rows`, and each row needs the string fields `screen`, `element`, `source`,
and `translation`. It ignores `status` and `context`. When `layout` is present it picks the layout,
unless `--layout` overrides it. When `base` is present it must match the layout's base locale.

## Highlights

A text layer can draw some of its words in their own colours. Rows whose **base-locale** layer has
highlights carry them as bracket markup in `source` and in every locale cell, in both
`translate` and `copy` files, and export marks them with `markup` set to `true`: a row field in
JSON, and a `markup` column after the text columns in CSV. Every other row has `markup` set to
`false` and is plain text, as before; `[NEW]` there is literal text, never escaped.

```text
source: Track every [run]
de:     Jeden [Lauf] verfolgen
```

- Put brackets around the translated words that carry the highlight, wherever they land in the
  target language. A cell without brackets writes the text without highlights.
- In markup rows, `\[`, `\]` and `\\` stand for a literal bracket and backslash, and export escapes
  the ones already in the text. A backslash before any other character is kept as written.
- Brackets must pair up and cannot nest, a highlight cannot be empty, and a layer holds at most 8.
  A cell that breaks these rules is skipped with a warning that names the character, and the rest of
  the file is written.
- **Colours.** Markup carries no colour. The n-th highlight in a cell takes the colour of the target
  layer's own n-th highlight, else the base layer's n-th, and highlights past both take the last of
  those colours. An unedited file therefore writes nothing, and when every highlight has one colour,
  the usual case, their order does not matter. A translation that reorders differently coloured
  highlights swaps their colours; set them again with `element text --markup --color`.
- `source_length`, `length_hint` and the fit checks count the text without brackets.
- Import ignores the `markup` value: whether a row uses markup follows the base layer at import
  time. When the base layer has gained, lost or moved highlights since export, the row's `source`
  differs, so the row is skipped as stale; `--force` writes it under the current rule.
- Rows of base layers without highlights take brackets literally, so copy such as `[NEW]` and files
  exported before highlights existed import exactly as before. A file without the `markup` column
  imports the same way.
- Run `screenshots check` after importing markup. A highlight edge inside a joined Arabic word, or at
  the edge of a run in the other direction, passes import but blocks export (`fragment-placement`);
  move the brackets to whole words and import again.

`screenshots check` and the editor's Issues warn (`missing-highlights`) when a text layer has no
highlights but the layer it pairs with in the base locale, or else the same layer on the primary
size, has some, which is what an import or edit that dropped them leaves. Add them back with markup;
a layer without highlights takes that layer's colours:

```bash
screenshots element text <target_screen> <target_element> --markup -- "Jeden [Lauf] verfolgen"
```

## Fit checks

After writing, import reports on every layer that now holds a translation from the file:

| Kind | Level | Meaning |
|---|---|---|
| `line-limit` | error | The translation has more hard lines than `max_lines`. The renderer would drop the rest, so this always overflows. |
| `text-overflow` | error | With `--render`: the renderer measured the text and it spills out of its box. |
| `not-measured` | error | `--render` was requested, but text could not be measured after the write (for example an unregistered font, or the renderer or editor failed while measuring). The message gives the reason. |
| `length-risk` | warning | The translation is longer than `length_hint`. It might still fit. Run `--render` to find out. |
| `whitespace` | warning | The translation has leading or trailing whitespace that the source doesn't. It renders as a gap or an extra line. |

Only `--render` measures glyphs. It runs the same check as `screenshots check --render`, on the CLI's
own render host in a terminal, or on the editor inside an editor-started agent run. So the result is
exactly what the export draws. The other checks need no browser. With `--render`, overflows in the
same locale on layers this file didn't translate are counted in one summary line.

In a terminal, `--render` readies the browser before anything is written: if it is missing or fails
to start, the import exits 2 and the project is unchanged. A failure after the write, while
measuring, is reported as a `not-measured` error (exit 1), because the translations are already in
place.

To fix an overflow, shorten the translation first. Store screenshots read best with short captions.
If that is not enough, change the layer, either with the editor's **Fit text** or with:

```bash
screenshots element set <target-screen> <target-element> --json '{"size":40}'
```

Every fit message names the target screen and element ids.

## Without a writable file

Some agents can run commands but can't edit files. An agent the editor starts with Claude Code, for
example, only has `screenshots` commands and read-only file tools. It can still read the job that
`translate export` writes and set each string directly on the target layer:

```bash
screenshots element text <target_screen> <target_element> -- "Jeden Lauf im Blick"
```

`translate status` then shows progress, and `screenshots check --render` measures overflow for the
whole layout. The import-time `line-limit` and `whitespace` checks don't run on this path, so keep
to `max_lines` by hand. When the row's `markup` is `true`, add `--markup` and keep the brackets;
without it the layer's highlights stay only on text the edit leaves unchanged. When it is `false`,
write brackets as plain text and leave `--markup` out.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Done, with no fit errors (with `--strict`: no warnings and no skipped rows either). |
| `1` | Done, but fit errors were found (with `--strict`: or warnings or skipped rows). Without `--dry-run`, the translations **were written**. Fix them and import again. |
| `2` | Nothing was done: bad arguments, an unreadable or malformed file, an unknown row key, an unknown locale, or (with `--render`) a browser that could not be readied. The project is unchanged. |

## Rules on import

- Rows are matched by base screen id and element id. An unknown key aborts the whole import before
  anything is written.
- A row whose `source` differs from the current base text is skipped with a warning, because the
  translation may be stale. `--force` writes it anyway.
- The target layer is found the same way `copy import` finds it. The target size row must have the
  same number of screens as the base row, the paired screen must have the same name, and an
  exact-size variant follows its root through `variantOf`. A layer is matched by its position among
  the layer types. Anything else is skipped as unmatched.
- Locked layers, and layers in locked groups, are skipped.
- Only `content` changes, and for a row with markup the layer's highlights. Geometry, fonts,
  direction, and every other field stay as they are, and the whole project is validated against the
  strict schema before the locked write.
- Fonts are not changed. Check that the target locale's glyphs exist in the registered font file,
  and register another font first if they don't.

## Limitations

- A string that should stay the same in every language, such as a brand name, still counts as
  untranslated and appears in every export. Leave its cell empty, or enter the source text unchanged.
  Either way nothing is written.
- `length_hint` is a heuristic, not a measurement. Only `--render` knows how wide the glyphs are.
- The translation file is a temporary exchange. Nothing about it, and no translation pairing, is
  stored in the project document.
