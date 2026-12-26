# Project format

A Screenshot Studio project is a folder around one JSON document, `app-store-screenshots.json`. The
other files are its captures and assets, local templates, themes, and packs, the generated agent
guidance, and exports.

## The project folder

A portable screenshot project commonly has this shape:

```text
my-app-screenshots/
├── app-store-screenshots.json   # the only persisted project document
├── AGENTS.md                    # generated schema and workflow guidance
├── assets/                      # screenshots, images, fonts, and processed assets
├── screenshots/                 # organized PNG captures for import
├── templates/<id>.json          # project-local screen templates
├── themes/<id>.json             # project-local themes
├── packs/<id>/                  # project-local screen packs and Design packs
└── export/                      # generated outputs
```

The document follows a strict schema, and `screenshots check` validates it before every export.
`screenshots schema` prints a JSON Schema for completion in your code editor; never add a `$schema`
key to the document, which the strict schema rejects ([Check and schema](../packages/cli/README.md#check-and-schema)).

Built-in screen starters, Design Packs, frames, icons, and fonts are application resources and do
not become hidden project state. Applying a starter, template, or pack materializes ordinary strict
project fields that remain editable. Project-local resources stay beside the document and can travel
with its portable project archive.

The [example projects](../examples/README.md) include before and after layouts for a parcel
tracker, budget planner, and recipe app, plus a connected launch deck and a multilingual RTL
delivery. Release checks validate and export a screen from each project.

## Concepts and rendering

`app-store-screenshots.json` is the single persisted project document. Store dimensions come from
[`store-specs.json`](../store-specs.json). The visual editor and CLI both use the framework-agnostic
core and the same browser render stage; Web Share packages those rendered PNGs and never substitutes
another pixel path.

These concepts are independent:

| Concept | Example | What it controls |
|---|---|---|
| Destination | App Store or Google Play | The publishing surface and its configured output families |
| Device family | iPhone or Android phone | A destination-scoped group of compatible export targets |
| Export size | 1206×2622 or 1080×1920 | The exact pixel dimensions of one rendered PNG |
| Visual frame preset | Island Phone — Dark or Browser — Dark | Only the decorative device-frame element drawn inside an artboard |

Choosing a frame never changes a screen's destination, device family, or export size. The bundled
frames are brand-neutral vector drawings; official device artwork is not bundled, but you can use
your own with `screenshots element bezel` ([Device frames](device-frames.md)).

The sizes in [`store-specs.json`](../store-specs.json) are a curated working set: accepted Apple sizes
and recommended presets within Google Play and Microsoft Store requirements, not every historically
accepted resolution. `store-specs.json` is the runtime authority for what this version exports, while
the official
[App Store screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/),
[Google Play preview-asset requirements](https://support.google.com/googleplay/android-developer/answer/9866151?hl=en),
and [Microsoft Store screenshot guidance](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images)
remain the submission authority. Check the relevant store guidance before publishing.

Export, screen, and check rules (size resolution, bundle failures, fastlane layout, exit codes) are
in the [CLI reference](../packages/cli/README.md#export-rules); source, session, rendering, and
persistence contracts are in [Architecture](architecture.md).
