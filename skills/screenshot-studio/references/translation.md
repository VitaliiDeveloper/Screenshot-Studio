# Translating a screenshot set

You are translating store screenshots, which is closer to rewriting captions than translating a
document. Each string has to read naturally in the target language and still fit its text box,
because a caption that overflows or gets cut off costs more than a loose translation. Use only the
`screenshots` CLI and your own language skills. There is no provider, key, or network service.

## Hard rules

- Change the project only through `screenshots` commands. Never edit `app-store-screenshots.json`
  by hand, and never add translation ids, pairing fields, or sidecar databases to the project.
- Don't call a translation API or any other network service, and don't ask for API keys. Never run
  `screenshots upload` or `screenshots store-key`.
- Translate only what the user asked for: the locales they named, and only text. Leave screenshots,
  images, fonts, and layout alone unless a fit problem needs a layout change (see step 6).
- In a job file, edit only the translation cell (CSV: the column named after the locale; JSON:
  `translation`). Leave `screen`, `element`, and `source` exactly as exported. Context fields are
  read-only.
- Don't invent claims, numbers, ratings, or awards that the source doesn't make. Keep product and
  brand names as they are unless the user gives a localized name.

## Workflow

Add `--project ./app-store-screenshots.json` (or the project folder) to every command when you are
not in the project folder, and `--layout <id>` when the project has more than one layout.

1. **Survey.** Find the base locale (listed first) and the state of each target:

   ```bash
   screenshots locale list
   screenshots translate status
   ```

2. **Create the locale if it is missing.** Clone the whole base locale, and set RTL explicitly for
   Arabic, Hebrew, Persian, Urdu, and other right-to-left languages:

   ```bash
   screenshots locale add de --from en
   screenshots locale add ar --from en --direction rtl
   ```

3. **Export the job.** JSON is easiest to edit reliably. Write it outside `assets/`:

   ```bash
   screenshots translate export --locale de --out translations/de.json
   ```

   Every row is one text layer on one size that still needs translating. Use `--all` to revise
   strings that are already translated. If the export has 0 rows but `translate status` shows
   unmatched or locked layers, stop and report them to the user. Unmatched means the target
   screens no longer line up with the base, and locked means the user locked the layer.

   **If you can run commands but cannot write files** (for example Claude Code started by the
   editor, which only has `screenshots` commands and read-only file tools), read the exported file,
   translate each row as in step 4, and set it directly on the row's target layer instead of
   importing. Then use `translate status` for progress and `screenshots check --render --json` for
   overflow, and keep to `maxLines` yourself, because the import-time checks don't run:

   ```bash
   screenshots element text <targetScreen> <targetElement> -- "<translation>"
   ```

   When the row's `markup` is `true`, add `--markup` and keep the brackets in the translation:
   `screenshots element text <targetScreen> <targetElement> --markup -- "Jeden [Lauf] verfolgen"`.
   When it is `false`, write brackets as plain text and leave `--markup` out.

4. **Translate each row**, using its `context`:
   - `maxLines` is a hard limit: the renderer drops every line past it. Never put more hard line
     breaks in a translation than `maxLines - 1`. Keep the source's line breaks only when they
     still read well. Otherwise use none and let the text wrap.
   - Treat `lengthHint` as a soft budget. When a natural translation runs longer, use a shorter
     phrasing (store captions are short anyway) rather than a literal one that overflows.
   - `role` and `elementName` tell you what the string does. A `heading` is a short benefit
     statement, `body` is supporting copy, and a badge or label is a few words. Read `screenName`,
     `slide`, and the neighbouring rows to keep terminology and tone consistent across the set.
   - The same source appears once per device size, each with its own box. Use the same wording
     everywhere unless one box is clearly smaller, then shorten only that one.
   - Use the target locale's own punctuation, quotation marks, number and decimal format, and
     capitalization. Don't add leading or trailing spaces or a final newline.
   - Leave `translation` empty to skip a row, for example a brand name that stays the same. It will
     keep appearing as untranslated, which is expected.
   - **Highlights.** In a row whose `markup` is `true`, brackets in `source`, as in
     `Track every [run]`, mark words drawn in a highlight colour. Put brackets around the words of
     your translation that carry the same meaning, wherever they land: `Jeden [Lauf] verfolgen`.
     Keep the same number of highlights where the language allows, because the n-th pair takes the
     n-th colour. In these rows only, write a literal bracket as `\[` or `\]` and a backslash as
     `\\`. A row whose `markup` is `false` is plain text: brackets there, as in `[NEW]`, are literal,
     so translate them as `[NEU]`, never escaped. Never write `fragments` offsets.

5. **Check, then write:**

   ```bash
   screenshots translate import translations/de.json --dry-run --json
   screenshots translate import translations/de.json --render --json
   ```

   The dry run writes nothing and reports `line-limit` errors plus `length-risk` and `whitespace`
   warnings without rendering. Fix every error before writing. With `--render`, the translations
   are written and then measured with the export renderer. Inside an editor run the editor renders
   for you. `text-overflow` entries name the exact target layer.

   Exit codes: `0` means done with no fit errors. `1` means done but fit errors were found, and the
   translations *were* written, so fix them and import again; that includes a `not-measured` error
   when `--render` could not measure after writing. `2` means nothing happened: read the message,
   for example an unknown row, an unknown locale, a malformed file, or a browser that could not
   start. Rows reported as `skipped` because the base text changed need a fresh `translate export`,
   not `--force`, unless the user confirms the old translation still matches. A row skipped for
   `invalid highlight markup` has unpaired, nested or empty brackets: fix the cell and import again.

6. **Fix overflows.** Change the wording first: edit the translation in the same file and import it
   again. Rows already in place count as `unchanged` and are checked again. Change the layout only
   when no faithful wording fits, and then only the target layer the message names, for example a
   slightly smaller size:

   ```bash
   screenshots element set <target-screen> <target-element> --json '{"size":40}'
   ```

   Keep all sizes of one headline consistent, and never shrink text below what is legible on a
   phone.

7. **Verify the pixels.** `screenshots check --render --json` has to pass. Then export the locale
   and look at every PNG, especially RTL alignment and any glyphs that fell back to another font:

   ```bash
   screenshots export --locale de
   ```

   A `missing-highlights` warning means a translated layer has no highlights while its base-locale
   layer has some. Set them with `element text --markup` as in step 3. A `fragment-placement`
   blocker means a highlight edge falls inside a joined Arabic word or at the edge of a run in the
   other direction: move the brackets to whole words and import again.

   If glyphs are missing (boxes or a fallback font in the PNG), the registered font doesn't cover
   the script. Tell the user, who can register a suitable font with `screenshots font add` or the
   Fonts dialog. Don't switch fonts unasked.

8. **Report** the locales translated, rows written and skipped, any rows you left untranslated on
   purpose, any layout changes you made, and anything that needs the user (unmatched or locked
   layers, missing glyphs). Delete the job files if the user doesn't want to keep them.

`screenshots translate --help` lists every subcommand and flag. The full reference, including the
CSV columns, every fit check, and the import rules, is `docs/localization.md` in the Screenshot
Studio source repository; it is not part of the installed CLI package.
