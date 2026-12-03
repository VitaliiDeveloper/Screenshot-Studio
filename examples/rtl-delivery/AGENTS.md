# AGENTS.md — RTL Delivery example

This directory is a living Screenshot Studio example. Keep it self-contained, editable, and valid
against the repository's current strict v1 schema. The root [`AGENTS.md`](../../AGENTS.md),
[`RULES.md`](../../RULES.md), and [`docs/testing.md`](../../docs/testing.md) also apply.

## Project contract

- `app-store-screenshots.json` is the only persisted project document. Unknown fields fail schema
  validation; do not widen the schema from this example.
- Preserve stable layout, screen, and element ids unless the example is intentionally demonstrating
  a new object. Array order owns layout order, screen order, and element z-order. The export check
  renders the `arabic-rtl` screen, so keep that id.
- The single connected layout holds matching `en` and `ar` locale groups. Keep both locales
  complete, with the same screen structure, so each locale exports the same slots.
- Direction is explicit on each screen: `ltr` for the `en` screens and `rtl` for the `ar` screens.
  The schema allows one direction per locale, so change it for a whole locale, never one screen.
- Text in both locales uses the registered Noto Sans Arabic font at `assets/fonts/noto-sans-arabic-700.ttf`.
  Every text font identity must match a file registered in `fonts`, and `OFL.txt` travels beside the
  font file.
- Asset and font paths stay project-relative. Do not add remote URLs, absolute paths, or system-font
  dependencies.
- Groups and icons deliberately overflow across exact crops in connected mode. Keep required copy
  useful inside each exported artboard.
- Store upload is a human-only action. Never run `screenshots upload` or `screenshots store-key`, or
  handle store keys; the commands refuse to run inside an agent the editor started
  (`SCREENSHOT_STUDIO_AGENT` is set).

## Editing

Prefer CLI commands over hand-editing the JSON; they take the project lock and validate the complete
project before writing. From the repository root (in a downloaded copy outside a source checkout,
use the installed `screenshots` in place of `pnpm screenshots` and point `--project` at this folder):

```bash
pnpm screenshots element list --locale ar --project examples/rtl-delivery
pnpm screenshots element text <screen-id> <element-id> "<copy>" --project examples/rtl-delivery
pnpm screenshots check --project examples/rtl-delivery
```

`copy import` changes only text content and never flips direction or geometry, so it is safe for
translation updates here.

## Verification

From the repository root, run the exact living-example owner after changing this project:

```bash
pnpm test:e2e:examples
```

That check parses the current schema and exports an exact opaque PNG of `arabic-rtl` through the
shared browser renderer. Do not run the full local E2E suite for an example-only change.
