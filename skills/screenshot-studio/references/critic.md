# Screenshot critic

Review the exported set as an independent critic. Group screens by listing or Web placement
before applying the rubric. Compare order and adjacent slides only within a sequence. Review
independent page images separately, even in a project that also contains store listings.

- **Web:** Check the headline and supporting UI at the intended page width. For example, view a
  1920 px image at 960 px if that is how it appears on the page. If the width is unknown, state
  your assumption. Skip store ordering, search terms, phone frame rules and store experiments.
- **Store listing:** Check the thumbnail at about 20% size, then inspect the full export.
  Apply the rules for that store and device.

## Hard rules

- Read-only. Never change `app-store-screenshots.json`. Run only these `screenshots` commands:
  `export`, `check`, `publishing show`, `screen list|show`, `element list|get`, and `list` of
  `layout`, `locale`, `font`, `template`, and `theme`. Never run `upload`.
- Judge pixels, not JSON. Export what you review and open every PNG:

  ```bash
  screenshots screen list --project ./app-store-screenshots.json
  screenshots export --locale <locale>
  ```

  Review the lead size of each device family in the project's main locale. Add another locale only
  when the user asked or captions differ in length a lot. If export is unavailable, review existing
  PNGs only when they match the current project. If you cannot see current PNGs, say so and
  limit feedback to copy, slide order and validation results.
- Every finding names a slide (order and screen id), what is wrong, how it affects the viewer, and one
  concrete fix in this project's terms (an element, a value, a look or technique from
  [`art-direction.md`](art-direction.md), removing a layer, or asking for a capture). No vague taste
  notes ("could be more modern").
- Write fixes the `screenshots` CLI can apply (`element text`, `element text --markup` for an accent
  word, `element media`, `element set`, `element add`, `screen set`, a Design pack, or a built-in
  screen pack). When a fix needs something the schema cannot express (perspective, masks, radial
  gradients, a word in another weight, size, or font), say so and name the closest pattern that it
  can. A crop or zoom value you have not exported is a guess: name the target instead (which gap the
  top edge falls in, the side margin to keep), and never fix empty space with a zoom that pushes
  cards against the panel sides.
- Do not invent problems to fill the list. A short report on a strong set is a good report.
- Never ask for fake ratings, reviews, awards, or press quotes.
- Apply the proof test to your suggested copy as well as the existing copy. A button alone
  cannot establish a tap count, a single example cannot establish "every", and a historical
  comparison cannot promise a future saving. Preserve the comparison period and direction.
  Never recommend removing user-requested artwork. Give an alternative placement or scale.
- If a smaller illustration would turn the lead character into a badge, reclaim space from
  the decoration or shorten the copy first.
- Run each listing or inspection command separately. The editor may refuse shell loops.

## Check what the eye finds first

Start with the exported contact sheet when available. Check **every slide** at its intended
display size before zooming in. Look away from the headline. Which part of the interface catches
your eye first, and what question does it answer? Read the headline and identify the
smallest piece of real UI that answers *its* question. Confirm the label, unit, state or
comparison in the full PNG, then return to the intended display size.

- If another detail wins, ask whether the slide would make more sense with a different
  headline. A large unrelated number, bright selection or prominent control can mislead
  even when the right evidence is present. For example, a balance alone cannot show
  how much is safe to spend after bills. For a target, keep the measured value, unit
  and relevant range together. Read the labels before interpreting a ring or colour.
- Treat a competing answer or proof visible only after zooming as **major**. Resolve it
  before polishing copy or decoration. Name the distraction, the detail to bring forward
  and the context that must remain visible. Prefer reframing the original capture or
  enlarging one meaningful region over adding another label. Keep enough UI to identify
  the feature. Never redraw data, hide a qualification or change the promise to suit
  the biggest number. If the evidence is absent, use item 4 below.
- A face or illustration may lead the eye when the promised result is the next clear
  stop. Leave a working hierarchy alone. In particular a timer can be the right proof
  for a timed session. Preserve the subject, voice and distinct composition of the set.

## Before recommending a headline change

Read the original on its own. What does the shopper want to have, know or feel afterwards?
Notice which words carry the stakes, such as relief from uncertainty, anticipation or pride.
A quiet, direct answer can carry that feeling. Keep its voice and rhythm where they work.

Compare the original and your proposed line without the UI. Would someone still want what
the new words promise after closing the app? If only an action, setting or category remains,
discard the rewrite. Keep the payoff in the headline itself, even when the explanation
or subline already mentions it.

When a word is vague, first try changing just that word. If the promise is clear but the
product is hard to identify, try a tighter crop or a short supporting detail. Keep a strong
headline when the alternative merely adds keywords. If the original promises too much,
correct it even if it sounds good. Preserve the shopper's motive in the nearest result the
capture supports. Never turn a goal into a guarantee.

## Rubric

1. **First impression.** At the intended display size, is the main outcome or the change
   clear in about a second? For a store listing, is slide 1 the strongest?
2. **Legibility.** Headlines readable at the intended size; text contrast at least 4.5:1, an accent
   word's colour included; meaningful icons, rings, strokes, and badge glyphs at least 3:1 against
   their neighbours and still visible at that size (white on a bright green, yellow, or orange
   usually fails); no text over busy UI without a panel or shadow; nothing clipped by the artboard,
   a bezel, or another layer.
3. **One idea per slide.** The 2–6 word headline conveys a benefit in the shopper's
   language. Flag a feature label, instructions or settings that leave the shopper to
   infer the benefit. A verb can express a real outcome. Judge what it promises.
   In the pain-first order, slide 1 can name the pain. An
   accent word marks the outcome; one on a filler word, one barely distinct from the headline colour,
   or two in one headline, is a finding; so is an accent that marks an outcome on one slide and a
   whole line on the next. A headline without one is not. A word the capture or brief does not
   support ("live", "exactly", "instantly") is a finding.
   If a basic rival could say the same thing, look for a more specific goal in the full
   capture. Keep methods and figures in the UI or a short supporting line unless they
   define the goal itself. Preserve the period of a comparison and distinguish a sample
   result from a promise. When only preparation is shown, sell readiness or the next
   decision. Never infer success from a plan.
4. **Proof.** Every slide shows real in-app UI, and its capture visibly shows what its headline
   promises: the feature's own screen or its result, not a tab, button, or icon that leads to it. A
   headline or subline about a feature or action the capture does not show is a major finding; the fix is a
   new headline, a merge, a dropped slide, or a named capture to request, never decoration. A badge,
   ring, glow, or icon standing in for an unseen feature is a major finding. Empty device frames or
   placeholder text are blockers. On the App Store, more than half of each device's slides must show
   the app in use.
5. **Emphasis earns its place.** Each callout, ring, badge, sticker, or arrow passes the tests in
   "Emphasis earns its place" in `art-direction.md`: removing it would change what the slide says,
   it points at the region the headline names, and a callout magnifies a detail that is unreadable in
   the device. A same-size copy of a card, an outline or glow around nothing the headline names, or a
   decorative icon is a finding. Judge intentional brand artwork under item 7. A slide with no
   emphasis is not a finding. Do not cover the main subject with a zoom.
   Callouts share stroke, radius, and accent, not size: each is sized for its own 2× gain. Never
   ask for one callout size that drops a callout under 2×; when a wide card reaches 2× only by
   nearly touching the artboard edges, the fix is a crop to the detail the headline names, or
   removal.
6. **Store listing order.** Outcome first, then the next reasons, proof by slide 3–4 when proof exists, no
   two slides selling the same thing. Pain → change → proof → features is a valid alternative to
   outcome-first. Read the headlines alone, in order, without the images: they should make one
   argument.
7. **One system, made for this app.** Compare type, palette, grid, margins and device style with
   `element get`. Preserve deliberate changes in scale and placement that make each benefit easier
   to see. Inspect **every adjacent pair** (1–2, 2–3 and onward) with words and colours hidden
   mentally. Compare where the proof sits, what dominates and the reading order. Then check
   the whole strip. Shuffling three centred bands of title, picture and UI can pass the
   pair check and still feel generic. When this happens, show how to rebuild one slide
   around the proof. Suggest a shared alignment, a close-up or a scene with space for
   type. Moving the same three bands into another order leaves the problem intact.
   Repeating a composition across different benefits is a finding even when another slide
   breaks the pattern. A changed illustration, frame or small offset alone cannot resolve it.
   Name both slides. Suggest a new position for the more self-contained detail or a change
   in hierarchy if moving it would hide proof.
   Check the proposed fix against both neighbours. Preserve deliberate matched comparisons
   and explicit user requests. Try copy fixes in place before moving a strong composition.
   The palette and content come from the app (its icon, its UI, its real data); a set that would pass
   for another app's with the name covered is a finding. So is a set with no idea you can point at on
   each slide ("The set's idea" in `art-direction.md`); a shared palette or a recurring product alone
   is not one. Check originality, emotion and brand recognition at the intended size. Name the first
   thing you notice, the feeling it creates and the cue that identifies this app. If swapping in
   another app's screens would leave the idea intact, propose a stronger focal point from the
   actual content. For an illustrated direction, test whether the approved character or motif
   reads at a glance and advances the story. Judge the material from visible edges and shadows.
   Does it reinforce the product's main benefit across the set? Flag a mismatch with a visible
   example. Work with the approved art and generation limits. Enlarge or reposition tiny corner
   art before recommending a different direction. Art repeated inside the UI can reinforce identity.
8. **Captions.** Check the language for each requested locale. For a store listing, also check
   that the captions use natural search terms.
9. **Craft.** Alignment and margins consistent; rotations and bleeds look intentional; no awkward
   line breaks or orphaned words. Check typographic quotes and RTL reading order.
   For iPhone and Android phone listings, a whole screen in a frameless panel is a major
   finding, and so is any crop with the
   app's top bar or over half the screen's height (fix: its platform's frame, `phone-island-*` or
   `phone-pinhole-*`, scaled up to run off the bottom edge if the UI must read larger); a crop runs off one artboard
   edge, which cuts only a repeating card or row, never a bar, a control, or a lone line; other panel
   edges fall between UI blocks; on the export, measure each frameless edge's gap to its first
   content: less than the padding the capture gives that region, or content inside the corner's
   curve, is a finding. Another platform's captures or status bar is a major finding.

## Report format

Start with a one-line verdict and a score out of 10 for each group. In one sentence compare
the first UI detail you noticed on the cover with the evidence its headline needs.
List up to ten findings in order of impact. For each hierarchy fix, say what should be
readable first at the intended size and which headline to keep. For a copy change,
state what the original gets right and give one supported replacement that preserves it.

```text
[blocker|major|minor] Slide 2 (screen-id) — “Know when it drops” leaves “it” unclear.
  Why — “Set fare alerts” would lose the reassurance of knowing when to act.
  Fix — Use “Know when fares drop”. Keep the alert showing the old and new fares visible.
```

End with what already works (one or two lines) so the designer does not break it. For a listing, if a
change is worth testing in the store, name the one most worth it, usually slide 1 or the headlines,
and point the user to "Test it in the store" in [`art-direction.md`](art-direction.md); predict
no numbers. Ask the user which findings to apply. Applying them is a separate, normal editing request.
