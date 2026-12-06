# Art direction for store screenshots

Use this when the user wants screenshots that sell: "make it pop", "less boring", "like top apps",
or a restyle from a reference image. The project guide your run names (otherwise the project's
`AGENTS.md`) is still the contract for commands, schema, and ids; this guide decides *what* to build
with them.

Build only with what the strict schema has: text (a headline word may take another colour),
screenshots with crop, zoom, and corner radius, device frames, images, rect and ellipse shapes with a
stroke, two-stop linear gradients, blur, opacity, rotation, icons, one-level groups, and text shadow.
If a look needs perspective, masks, radial gradients, or a word in another weight, size, or font, say
so and offer the closest build.

## Art brief: this app, not a template

A set looks templated when its choices could belong to any app. Before any layout, read the brief,
every capture in `assets/`, the app icon if any, and the target locale's screens, then write a short
brief in your reply, every answer drawn from them:

1. **Who and when:** who opens the app, in what moment or with what problem.
2. **Category cues:** the two or three cues that tell a shopper what kind of app this is (a status
   timeline and a lock-screen alert for a parcel tracker, a balance and a card for a bank). Keep
   them. Do at most one or two things differently from what every rival does alike (background
   colour, opening message, layout rhythm). Unseen rivals are assumptions; say so.
3. **The app's own look:** brand hue, UI accent, light or dark surfaces, and type character, sampled
   from the icon and captures. The background must separate from the capture at thumbnail size: a
   dark UI on a background clearly lighter or more saturated than its surfaces, a light UI on a deep
   one. Use the brand hue as background only when it separates; otherwise make it the accent and take
   the background from another colour the app owns (its content, the icon's second hue). The deck
   accent also comes from a colour the app or its content owns, yet differs from the UI's own accent,
   so emphasis never reads as a selected state in the app.
4. **Tone:** two or three words, each tied to a choice ("calm": muted gradient, wide margins;
   "quick": heavy type, tight crops).
5. **Proof inventory:** for every claim, the capture and region that shows it, or "none".
6. **Look:** one from "Looks" for the whole set.
7. **The set's idea:** one composition idea on every slide that no other app could reuse unchanged:
   the parcel's route line continuing across slides, each slide cropped to the card its headline
   names on the app's own coral, the real balance figure as large as the headline. It is something
   you can point at on each slide; a shared palette, a shared device, or the same product recurring
   is not an idea on its own. Build it from the captures (their crop, scale, colours, or real data);
   a layer added to carry it, such as a redrawn copy of the app's UI, must pass "Emphasis earns its
   place".
8. **Fixed tokens:** frame treatment (one device or all frameless), device scale and position,
   margins, headline size and position, accent colour, corner radius. Slides vary in message and in
   the region of the app they show. A device frame always shows its whole capture, so a set with few
   captures uses Frameless crop, or one callout per slide, to show different regions. Slide 1 may be
   larger, bleed, or tilt up to about 8°; from slide 2 the tokens hold. Copy fits the tokens: when a
   line wraps where its neighbours do not, shorten the copy rather than move layers. Compare the
   tokens with `element get` on every slide, not by eye.

## Story and proof

1. Outline one line per slide: the user outcome, the capture region that proves it, and the
   treatment, with each headline written first. If you cannot say what changes for the user in about
   eight words, the slide is not understood yet.
2. Order for the store shelf. Search shows only the first slides (on the App Store one to three, and
   an app preview video takes one place), so they carry the decision:
   - Slide 1: the main outcome in the user's words ("Fall asleep in 10 minutes", not "Sleep tracking
     feature"), with the strongest real UI.
   - Slides 2–3: the next two reasons to install, or problem → solution.
   - Social proof by slide 3 or 4, only with real numbers from the brief. Never invent ratings,
     reviews, awards, or press quotes; without real numbers there is no proof slide, so say which
     figure would earn one.
   - Then secondary features. No call-to-action slide.

   When the brief frames the app around a pain users already know, slide 1 may name the pain, slide 2
   the change, slide 3 the proof, then the features that deliver it. Say which order you chose.
3. Proof gate: count the claims your captures prove before planning, and plan only those slides.
   What a headline promises must be visible in its slide's capture: the feature's own screen or its
   result. A tab, button, icon, or label that leads to the feature does not prove it. When no capture
   proves a claim, in this order: rewrite the headline to what a capture shows; merge the claim into
   a slide whose capture shows it, cropped there; drop the slide (five to eight strong slides beat ten
   with filler); ask the user for the capture, naming screen, state, data, and framing ("package
   detail, In transit, a realistic route between two cities, clean status bar, no real personal
   data"). Never stand in for missing proof with a badge, glow, ring, or icon.
4. Store rules: the App Store approves a set only when more than half of each device's screenshots
   show the app in use and overlays do not crowd it out. Google Play asks for real in-app UI, tagline
   text on at most about 20 % of the image, no "#1", "best", award, price, or call-to-action claims,
   and recommends against device imagery.
5. Captions are search text: use the words users search for, naturally, and translate per locale.

## Copy rules

- Headline: 2–6 words, one idea, a verb or an outcome, readable at thumbnail size.
- Subline: optional, at most about ten words of proof or context, never repeating the headline.
- Sell the change, not the feature: "Cloud sync" → "Your notes on every device". Say "so you can …"
  after the feature; the end of that sentence is the headline. When the audience searches for a
  capability by name ("RAW editing", "2FA codes"), keep the name and put the outcome in the subline.
- One idea per slide; a slide that needs "and" is two slides.
- Every word is true of the capture and the brief: no "live", "exactly", "instantly", or "all" the
  app does not show.
- Break headline lines evenly; never leave one word alone on the last line.
- Numbers beat adjectives when the brief supports the number. One voice across the deck.

## Looks

Pick one look for the set from the brief's category, brand, and tone, and keep it on every slide.

| Look | Defined by | Suits |
|---|---|---|
| **Type-led** | Large headline on a plain ground, UI smaller or cropped below | Productivity, writing, apps with a point of view |
| **Colour block** | One saturated palette colour per slide, heavy sans, flat UI | Consumer, education, fitness with a loud brand |
| **Dark premium** | Near-black ground, one accent; at most a glow made of a blurred low-opacity `ellipse` | Finance, pro tools, audio |
| **Frameless crop** | Real UI cropped and enlarged with `cornerRadius`, no device | Dense UIs, photo, social, Google Play |
| **Framed device** | Upright device at one scale and position, caption above | Utilities, finance, business |
| **Photo-led** | A project photo sets the mood, UI cards beside or on it, a gradient `shape` as text scrim | Travel, food, fitness; only with the project's photos |
| **Content-led** | The user's content (maps, photos, recipes) is the hero; colours sampled from it | Media, maps, photo |
| **Illustrated** | The app's own illustrations share the frame with UI | Kids, wellness; only with the app's art, never invented characters |

Let the captures decide too: a single dense list suits Frameless crop better than four identical
phones. Never tilt a device to fill space. Crop or scale so the region that proves the headline fills
the slide and reads at thumbnail size, not empty UI around it. A rounded panel with all four corners
inside the artboard reads as the whole screen, so it shows the whole capture; a crop runs off an
artboard edge.

## Emphasis earns its place

A slide is a headline and a capture. Every other layer, including ones already in the set or from a
pack (accent bars, badges, rings, stickers, arrows, callouts), stays only when it passes every test:

- **Removal:** describe the slide with and without it; if the sentence does not change, remove it.
- **Reference:** it points at the region the headline names, visible in the capture.
- **Gain:** measured on the export, text in a callout is at least twice its height inside the
  device, and readable at thumbnail size where the device's is not; a same-size copy fails.
- **Real:** a callout crops the same capture, never redrawn UI, and covers no text or control of
  the device except the region it magnifies; a badge states a fact from the brief.

At most one per slide, in the accent colour. Techniques, used only when the content asks:

| Technique | Build | When |
|---|---|---|
| **Callout zoom** | `screenshot` leaf, same `assetUrl`, `fit: "cover"`, `crop: { x, y, zoom: 2–3 }`, `cornerRadius` about 4 % of its width, overlapping the device edge; optionally a `shape` 2–4 % larger behind it | The named detail is too small in the device |
| **Big number** | `text` at 2–3× headline size with a real figure and a short label | Proof from the brief |
| **Two devices** | Two `device-frame` leaves, different captures, the back one 80–90 % size, offset | A real pair: before/after, two roles |
| **Badge** | One-level `group` of `icon` and `text` on a rounded `shape` | A real rating or award; not on Google Play |
| **Depth** | The capture full-bleed, `blur` 20–40, `opacity` 0.3–0.5, under the device | A flat ground needs depth in the brief's tone |
| **Panorama** | A `connected` layout (`layout mode … --mode connected`) with decoration across seams; text and critical UI complete per artboard | The set's idea is one continuous scene |

## Colour, type, and contrast

- One accent colour for emphasis; background and text from the brief's palette or the theme.
- Accent word: colour the word or phrase that carries the outcome, never a filler word ("Fall asleep
  in [10 minutes]"). Set it on every exact size of the slot:

  ```bash
  screenshots element text <screen-id> <element-id> --all-sizes --markup --color <accent> -- "Fall asleep in [10 minutes]"
  ```

  `<accent>` is the deck's one accent: the applied theme's `accent` (`themes/<id>.json`), the
  `color` of a layer whose `role` is `accent` (`element get`), or the user's choice. `--color` is
  required while neither this layer nor its paired layers (base locale, primary size) has a
  highlight; later `--markup` edits reuse it. The accent must stand apart from the headline colour
  (in the built-in `poster` and `sunrise` Design packs it does not: skip the accent word or agree
  another accent). At most one per headline, the same colour and the same kind of phrase (an outcome,
  a figure) on every slide, colour only. Write
  highlights only with `--markup`, never as `fragments` through `element set`. `theme set` and Design
  packs do not recolour highlights, so set the accent word again after a restyle. Translate with the
  brackets ([`translation.md`](translation.md)); `screenshots check` warns `missing-highlights` and
  blocks on `fragment-placement`.
- Text at least 4.5:1 against what is behind it, the accent word included; on busy backgrounds use a
  `shape` panel or a text `shadow`.
- Meaningful icons, rings, strokes, and badge glyphs at least 3:1 against every neighbouring colour.
  Bright greens, yellows, and oranges fail with white (white on `#34C759` is 2.2:1): use a black
  glyph (9.5:1) or a darker fill (white on `#15803D` is 5.0:1). Thin lines fade more than their
  colour suggests: set `strokeWidth` on icons and `stroke.width` on shapes to at least about 1 % of
  the artboard width (about 13 px at 1320); the icon default of 2 px vanishes.
- Headline weight 700–900, about 6–9 % of the artboard's short side on phones; body copy never below
  about 3 %. Built-in bold without `font add`: `Screenshot Studio Display` 800 (`Screenshot Studio
  Sans` has 400 only). Neither has CJK glyphs: add the locale's Noto Sans family at each weight with
  `font add --google "<family>" --weight <weight>`, then `font apply "<family>" --locale <locale>`.
- Gradients are two-stop linear; complementary hues read as loud.

## Build it through the CLI

`element get` prints fields; `element set <screen-id> <element-id> --json '{…}'` moves, resizes,
rotates, or restyles; `element add <screen-id> --type <type> --json '{…}'` adds a leaf; `element rm`
removes one; `screen set <screen-id> --background '{…}'` changes a background; `element text` and
`element media` change copy and media. `element add`, `element rm`, and `screen set` write one
screen only: finish the primary size, then carry the layers to the other sizes as "Command map"
describes (`screen fill-sizes`). Coordinates are artboard pixels; `rotation` pivots on the top-left
corner, so recentre with "Recipe: lay out slides" in the project guide.

Built-in screen packs (`built-in-pack` lines in `template list`) vary tilt, pairing, and text
position from slide to slide and ship sample figures and a "Download now" slide. Use one only when it
fits the brief's look and idea: add it with `template add <pack-id> --pack`, set its screens to the
fixed tokens, recolour it to the palette, delete sample figures and calls to action, and remove the
screens it replaces.
`screen reorder` sets the story order.

## Restyle from a reference image

List the reference's composition, device treatment, colour logic, type character, and matching
look; mark each adopt, adapt, or reject with a reason from the brief, naming substitutes for what the
schema cannot do. Keep the user's captures, copy, and fonts; never copy the reference's brand, logo,
illustrations, exact colours, or text. Apply to one slide, review its export, then roll it out. Do
not import the reference unless the user asks.

## Export and look before you finish

Layout JSON is not evidence. After changing a slide, run `screenshots export --screen <screen-id>`
and open the PNG it wrote at full size and as a store thumbnail (imagine it about 20 % wide). Fix and
re-export until:

- the headline reads at thumbnail size and nothing important is clipped or covered, by the
  artboard, the device's camera cutout, or another layer;
- the slide's outcome is obvious in about a second and its capture visibly proves it;
- every emphasis element passes "Emphasis earns its place", and meaningful marks survive the
  thumbnail;
- the fixed tokens match on every slide, and adjacent slides differ in message and crop;
- the set's idea and the app's colours show; with the app name covered, the set would not pass for
  another app's;
- the headlines alone, in order, make one argument (what changes for me, why believe it, how it
  works), not a list of release notes.

Export one screen at a time while iterating and the locale once at the end. In your final reply, list
any capture you asked for.

## Offer the critic

When the set is done, ask whether the user wants an independent critic pass; do not start it
without a yes. Then follow [`critic.md`](critic.md) as a separate read-only step, and apply fixes
only after the user picks findings.

## Test it in the store

Store tests are the user's to run; never set one up. For a material change (headlines, slide 1,
order), hand over a plan: the live listing is the control, the new set the treatment (have the user
copy the current export first, since re-exports replace files); one change per test, slide 1 or the
headlines first; the exported files; and where: App Store product page optimization (up to three
treatments, 90 days, no new app version for screenshots, wait for 90 % confidence) or Google Play
store listing experiments (up to five languages, six months). Promise no lift.
