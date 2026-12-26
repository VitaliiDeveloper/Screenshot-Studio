# Example projects

Compare the same three iPhone captures before and after editing in each project.

- [Parcel tracker](#parcel-tracker) enlarges details across a connected set.
- [Budget planner](#budget-planner) turns figures from the app into headlines.
- [Pasta Night](#pasta-night) pairs food photos with serving controls and a sauce timer.

These editable projects are strict v1 documents with local assets. They ship in this repository.
After [installing Screenshot Studio](../docs/install.md), use GitHub's **Download ZIP** or clone
the repository. Run the examples from its root.

```bash
git clone --depth 1 https://github.com/VitaliiDeveloper/Screenshot-Studio.git
cd Screenshot-Studio
```

## Parcel tracker

Open the [parcel tracker project](parcel-tracker/) to compare two layouts of a fictional
parcel tracker. **Original** has three iPhone slides. **Campaign** uses those same captures and
adds three Google Play slides with Android versions of the screens.

```bash
ss-studio ./examples/parcel-tracker
```

In the layout menu, switch between **Original** and **Campaign**. In **Overview**, select the
enlarged alert in **Campaign** and use **Cover crop** in the inspector to adjust its zoom and
position. The phone and the close-up both point to the same image. The
headline is a separate text layer. In **Panorama** mode, one route runs across all three slides
for each store. To move it, unlock **Delivery route** on that store's first slide.

<details>
<summary>Original · three iPhone slides</summary>

![Real-time notifications, package tracking, and shipping rates on three framed iPhone screens](../docs/images/readme/parcel-original.webp)

</details>

### App Store

![The app's notification shows three stops left, the map gives a 4:00–4:30 PM delivery window, and the rate comparison shows prices and dates](../docs/images/readme/parcel-ios.webp)

### Google Play

![The same three headlines with Android captures, a different phone frame, and crops fitted to the Android interface](../docs/images/readme/parcel-android.webp)

The demo uses original mock app screens and fictional shipment data. The lock-screen wallpaper
was generated for this example. The layouts were built with the CLI, then checked in the editor.
The [14-second walkthrough](../docs/images/readme/parcel-tracker.mp4) shows a headline edit,
word highlighting, and export.

### Try a release update

These commands edit the example in place. To try them on a copy, duplicate the project folder
first. Change “parcel” to “package” on both platforms and keep the accent on “3 stops away”
with `--markup`. The brackets mark the words that get the accent color.

```bash
cd examples/parcel-tracker
screenshots element text hero headline --layout Campaign --markup "Your package is [3 stops away]"
screenshots element text android-alert headline --layout Campaign --markup "Your package is [3 stops away]"
screenshots check --layout Campaign --render
screenshots export
```

The default export writes **Campaign** to `export/` with three PNGs per store. To compare it
with the first version, run `screenshots export --layout Original --out export/original`.
When replacing a capture, update both the `phone` and `detail` layers and check the crop.

## Budget planner

“Spending trends” becomes “$63 less on dining.” The chart shows $312 spent on June 1–18,
compared with $375 over the same dates in May. All figures are fictional.

<picture>
  <source media="(max-width: 640px)" srcset="../docs/images/readme/budget-planner-mobile.webp">
  <img src="../docs/images/readme/budget-planner.webp" alt="Three budgeting screens shown twice. The second set leads with the remaining budget, change in dining expenses, and progress toward a trip.">
</picture>

In the [budget project](budget-planner/), switch from **Original** to **Campaign** and select
**Amount**. Each figure is editable text. Update it when replacing the underlying capture.

```bash
ss-studio ./examples/budget-planner
screenshots export --project examples/budget-planner
```

## Pasta Night

One recipe takes you from choosing a 20-minute dinner to adjusting the portions and timing
the sauce. Each finished slide uses two crops of one screen. The photos were generated for
this fictional cooking app.

<picture>
  <source media="(max-width: 640px)" srcset="../docs/images/readme/pasta-night-mobile.webp">
  <img src="../docs/images/readme/pasta-night.webp" alt="Three framed recipe screens become frameless slides with large photos above the recipe details, serving controls, and eight-minute timer.">
</picture>

In the [recipe project](pasta-night/), select **Recipe photo** in **Campaign** and adjust
**Cover crop**. The **Recipe controls** layer keeps its own crop. Switch to **Original** to
see the full screens.

```bash
ss-studio ./examples/pasta-night
screenshots export --project examples/pasta-night
```

## Other examples

- `connected-launch` — an English launch deck in connected mode: three App Store iPhone screens plus
  Google Play phone and Web desktop frame-style screens. Its shapes and decorative image
  deliberately cross screen boundaries, while trusted icons and an editable rating-badge group
  demonstrate the current creative primitives.
- `rtl-delivery` — two-screen English and Arabic connected locale groups using an embedded Noto
  Sans Arabic font, explicit LTR/RTL text direction, and group/icon overflow across exact crops.

From the repository root, open or export either project.

```bash
ss-studio ./examples/connected-launch
screenshots export --project examples/connected-launch

ss-studio ./examples/rtl-delivery
screenshots export --project examples/rtl-delivery
```

`ss-studio <folder>` opens a project in place. To work on a managed copy, choose **Import** in
the project library and select the example folder. From a source checkout, use
`pnpm screenshots dev --project <folder>` or `pnpm screenshots export --project <folder>`.

Each example has an `AGENTS.md` with its editing rules. Font licenses travel with their files.
`pnpm test:e2e:examples` validates the projects and exports an exact-size, opaque PNG from each.
