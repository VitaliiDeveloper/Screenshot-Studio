# Art direction for store screenshots

Use this when the user wants screenshots that sell: "make it pop", "less boring", "like top apps",
or a restyle from a reference image. The project's `AGENTS.md` is still the contract for commands,
schema, and ids. This guide only decides *what* to build with them.

Every pattern below uses fields the strict schema already has. Do not invent effects, element types,
or fields to imitate something you saw elsewhere. If a look needs perspective, masks, or radial
gradients, say so and offer the closest pattern here instead. A headline can colour one of its words
(the accent word, section 4), but a word cannot take another weight, size, or font.

## 1. Write the story before touching layout

1. Read the product brief, every capture in `assets/`, and the current screens of the target locale.
2. Write a slide outline, one line per slide: the user outcome, the capture that proves it, and the
   pattern from section 4 or the screen pack you will use. Write each headline into the outline
   before any layout work; if you cannot say what changes for the user in about eight words, the
   slide is not understood yet. The headline itself stays 2–6 words (section 2).
3. Order it for the store shelf. Store search shows only the first few slides; on the App Store that
   is one to three (three portrait, one landscape), and an app preview video, if present, shows
   first and takes one of those places. They carry the decision:
   - Slide 1: the main outcome, in the user's words ("Fall asleep in 10 minutes", not "Sleep
     tracking feature"), with the strongest real UI.
   - Slides 2–3: the next two reasons to install, or problem → solution.
   - Social proof (rating, award, user count) by slide 3 or 4 when the brief supplies real numbers.
     Never invent ratings, review counts, awards, or press quotes; leave a clear placeholder and tell
     the user instead.
   - Remaining slides: secondary features, then a closing slide.

   For an app that fixes a pain users already recognise, an alternative order works: slide 1 names
   the pain, slide 2 the change the app brings, slide 3 proof (real numbers from the brief, otherwise
   a result shown in real UI), then the one or two features that deliver slide 2's promise. Use it
   when the brief or the user frames the app around that pain, and say in the outline which order
   you chose. The pain slide still shows real UI, and outcome-first stays the default.
4. Captions are search text. Store search may index caption text, so put the words users search for
   into headlines naturally, and translate captions per locale rather than reusing English.
5. Store rules: every slide shows real in-app UI. Decoration frames the product; it never replaces it.

## 2. Copy rules

- Headline: 2–6 words, one idea, a verb or an outcome (in the pain-first order, slide 1 names the
  pain instead). It must read at thumbnail size (section 6).
- Subline: optional, at most about ten words, adds proof or context, never repeats the headline.
- Sell the change, not the feature. A headline that only names a feature reads like release notes:
  "Cloud sync" → "Your notes on every device", "Smart reminders" → "Never miss a refill", "Offline
  maps" → "Find your way without signal". Test: say "so you can …" after the feature; the end of
  that sentence is the headline.
- Exception: when the audience searches for a capability by its name ("RAW editing", "2FA codes"),
  the name is the benefit. Keep it in the headline and put the outcome in the subline.
- One idea per slide. If a slide needs "and", split it.
- Numbers beat adjectives: "3× faster" over "blazing fast", when the brief supports the number.
- Keep the deck's voice consistent; vary composition, not tone.

## 3. Build it through the CLI

Every pattern below can be built with `screenshots` commands, which lock and validate each write:
`element get` prints an element's fields, `element set <screen-id> <element-id> --json '{…}'` moves,
resizes, rotates, or restyles it, `element add <screen-id> --type <type> --json '{…}'` adds a leaf,
`element rm` removes one, and `screen set <screen-id> --background '{…}'` changes a background. Copy
and media keep their own commands (`element text`, `element media`). `element set` edits one screen,
so repeat it on each exact size and locale that should change.

For a fast start, built-in screen packs already vary their compositions: run `template list`, prefer
`built-in-pack` lines whose name or description promises varied layouts (tilted or paired devices, a
stat slide, a panorama), add one with `template add <pack-id> --pack`, fill its copy and media, and
remove the screens it replaces. `theme set` restyles colour and type; `screen reorder` sets the story
order.

## 4. Pattern catalog

Pick a pattern per slide so that adjacent slides differ visibly. Coordinates are artboard pixels.
`rotation` is in degrees and pivots on the element's top-left corner (`x`, `y`), so after rotating,
check the export and shift `x`/`y` to recentre. Set geometry with `element set` and add leaves with
`element add` (section 3).

| Pattern | Build it with | Use for |
|---|---|---|
| **Hero bleed** | One `device-frame` 75–90 % of artboard width, bottom 15–30 % below the artboard edge, `rotation` −8…8. Headline above, large. | Slide 1, the main outcome |
| **Callout zoom** | The device as usual, plus a `screenshot` leaf with the *same* `assetUrl`, `fit: "cover"`, `crop: { x, y, zoom: 2–3 }` aimed at one UI detail, `cornerRadius` ≈ 4 % of width, placed overlapping the device edge. Behind it, a `shape` rect 2–4 % larger with the same radius as a card or outline (`stroke`). | Showing one control, number, or result that is too small inside the phone |
| **Two devices** | Two `device-frame` leaves with different captures: the front one larger, the back one 80–90 % size, offset, `rotation` of opposite signs (e.g. −6 and 5), the back one optionally `opacity` 0.9. | Before/after, two related flows, light/dark |
| **Big number** | A `text` leaf at 2–3× headline size with the stat ("4.9★", "2M+", "−40 %"), a short label under it, a small device or none. | Proof slide, results apps |
| **Rating / award badge** | A one-level `group` of `icon` (`star`, `sparkles`, `check`, `heart`) and `text` leaves on a rounded `shape`. | Proof, inside or under the headline |
| **Frameless UI card** | A `screenshot` leaf (no device) with `cornerRadius`, 85–92 % width, on a contrasting `shape` card or background. | Dense UI, tablets and desktops, a fresher look than phone frames |
| **Depth background** | The same capture as a full-bleed `screenshot` or `image` with `blur` 20–40 and `opacity` 0.3–0.5 under the device; or 2–3 large `ellipse` shapes with low `opacity` (0.1–0.25) as glows. | Making a flat gradient feel rich |
| **Panorama** | A `connected` layout (`layout mode … --mode connected`) whose decoration (a stripe, a device, a shape) crosses screen seams. Required text and critical UI stay complete inside each artboard. | Sets that read as one continuous banner in the store |

Colour and type:

- One accent colour for emphasis (badges, stats, one shape, one headline word); background and text
  from the theme.
- Accent word: colour the word or short phrase of the headline that carries the outcome, never a
  filler or decorative word: "Fall asleep in [10 minutes]", not "[Fall] asleep in 10 minutes". Set
  it with bracket markup, on every exact size of the slot:

  ```bash
  screenshots element text <screen-id> <element-id> --all-sizes --markup --color <accent> -- "Fall asleep in [10 minutes]"
  ```

  `<accent>` is the deck's one accent colour: the `accent` colour of the theme you applied
  (`themes/<id>.json`), the `color` of a layer whose `role` is `accent` (`element get`), or the
  accent the user chose. `--color` is required the first time, while neither this layer nor the
  layers it pairs with (base locale, primary size) has a highlight; later edits with `--markup`
  reuse the colour. The accent must stand apart from the headline colour. Where the two match or
  nearly match, as in the built-in `poster` and `sunrise` Design packs, skip the accent word or
  agree another accent with the user. Use at most one accent word per headline, in the same colour
  on every slide, and none where no single word carries the outcome. It changes colour only: the
  word keeps the headline's weight and size. Write highlights only with `--markup`, never as `fragments` through
  `element set`. `theme set` and Design packs recolour a layer's text but not its highlights, so
  after a restyle set the accent word again with the new accent colour. For other locales, translate
  with the brackets ([`translation.md`](translation.md)); `screenshots check` warns
  `missing-highlights` and blocks on `fragment-placement`.
- Contrast: headline against its background at least 4.5:1, and the accent word as well: check the
  accent colour against the background behind that word, not only the headline colour. On busy
  backgrounds put text on a `shape` panel or add a text `shadow`.
- Headline weight 700–900 and size about 6–9 % of the artboard's short side on phones; never set
  body copy below about 3 %. For built-in bold, with no `font add`, use `Screenshot Studio Display`
  800; `Screenshot Studio Sans` has 400 only. Neither has CJK glyphs: for Chinese, Japanese, or
  Korean copy, add the locale's Noto Sans family at each weight the text uses with
  `font add --google "<family>" --weight <weight>`, then run
  `font apply "<family>" --locale <locale>`.
- Gradients are two-stop linear (`background` or `shape.gradient`). Neighbouring hues read as
  premium; complementary hues read as loud.

## 5. Restyle from a reference image

When the user attaches a competitor or inspiration screenshot:

1. Describe it back in one short list: layout (where text, device, decoration sit), device treatment
   (size, tilt, bleed, frameless), colour (background, accent), type (weight, case, size relative to
   width), and the pattern names from section 4 that match.
2. Name what the schema cannot reproduce (perspective, masks, radial gradients, a word in another
   weight, size, or font, photos the project lacks) and the substitute you will use. A word in
   another colour is an accent word (section 4).
3. Map it onto the project: keep the user's captures, copy, and fonts; take only composition, scale,
   and colour. Never copy the reference's brand, logo, illustrations, or text.
4. Apply to one slide, export it, review (section 6), then roll the treatment out to the rest.

The reference image is context only. Do not import it into the project unless the user asks.

## 6. Export and look before you finish

Layout JSON is not evidence. After changing a slide:

```bash
screenshots export --screen <screen-id>
```

Open the PNG it wrote (the command prints the folder) with your file-reading tool and check it at two scales: full size, and as a
store thumbnail (imagine it about 20 % wide). Fix and re-export until:

- the headline is readable at thumbnail size and nothing important is clipped by the artboard,
  the device bezel, or another layer;
- the outcome of the slide is obvious in about a second;
- an accent word, where there is one, marks the outcome and stays readable against its background
  at thumbnail size;
- rotated or bled elements look intentional, not misplaced;
- adjacent slides use different compositions while sharing theme and type;
- the headlines alone, read in slide order without the images, make one argument (what changes for
  me, why believe it, how it works) rather than a list of release notes.

Export one screen at a time while iterating; export the locale once at the end.

## 7. Offer the critic

When the set is done, ask the user whether they want an independent critic pass. Do not start it
without a yes. If they agree, follow [`critic.md`](critic.md) as a separate, read-only step: switch
to its rules, judge the exported PNGs, and report findings without editing the project. Apply fixes
only after the user picks which findings to act on.

## 8. Test it in the store

A new set is a guess until store traffic confirms it. Store tests run in App Store Connect and Play
Console, which are the user's to operate, like uploads: never set one up, and hand the user a plan
instead. When a change is material (new headlines, a new slide 1, a new order):

1. The control is the listing that is live in the store; the user uploads only the new set, as a
   treatment or variant. The project holds one version and re-exports replace files in place, so if
   the user may want to roll back and the live set is not stored elsewhere, tell them to copy the
   current export before you re-export, then continue.
2. Change one thing per test when you can, starting with slide 1 or the headlines, so the result says
   what worked.
3. Finish with a short plan: what changed against the live listing, which exported files make the
   variant, and where to run it:
   - App Store product page optimization: up to three treatments against the original, one test at
     a time, running up to 90 days or until stopped. Screenshot-only treatments go through App Review
     without a new app version, and a running test cannot be changed. Apple advises waiting for at
     least 90 % confidence before applying a treatment.
   - Google Play store listing experiments: screenshot variants in the default language, or in up to
     five languages with a localized experiment; experiments stop after six months.
4. Promise no lift. Store tests often end without a clear winner, and published lift figures are
   anecdotes.
