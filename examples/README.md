# Example projects

These projects are small, editable strict v1 documents and living authoring/export fixtures:

- `connected-launch` — an English launch deck in connected mode: three App Store iPhone screens plus
  Google Play phone and Web desktop frame-style screens. Its shapes and decorative image
  deliberately cross screen boundaries, while trusted icons and an editable rating-badge group
  demonstrate the current creative primitives.
- `rtl-delivery` — two-screen English and Arabic connected locale groups using an embedded Noto
  Sans Arabic font, explicit LTR/RTL text direction, and group/icon overflow across exact crops.

The examples live in this repository, not in the npm packages. Get them with
`git clone https://github.com/VitaliiDeveloper/Screenshot-Studio.git` or GitHub's **Download ZIP**,
then open or export either project with the [installed CLI](../README.md#quick-start) from the
repository root:

```bash
ss-studio ./examples/connected-launch
screenshots export --project examples/connected-launch

ss-studio ./examples/rtl-delivery
screenshots export --project examples/rtl-delivery
```

`ss-studio <folder>` opens the example in place, so editor saves change it; copy the folder first to
keep the original. In a source checkout, `pnpm screenshots dev --project <folder>` and
`pnpm screenshots export --project <folder>` do the same without an installed CLI.

The assets are local to each example so the documents render without network access. Font license
texts travel beside the font files. `pnpm test:e2e:examples` validates both documents and exports one
exact alpha-free store PNG from each.

`connected-launch` remains the editable living Panorama/screenshot reference, and `rtl-delivery` the
RTL and multi-locale one. To start from a managed copy instead, use **Import** on the project library
and choose the example folder. Each example has an `AGENTS.md` with its contract for agents.
