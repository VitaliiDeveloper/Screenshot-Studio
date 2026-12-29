# Example projects

Compare the same three iPhone captures before and after editing in each project.

- [Parcel tracker](#parcel-tracker) enlarges details across a connected set.
- [Budget planner](#budget-planner) answers everyday spending questions with figures from the app.
- [Pasta Night](#pasta-night) brings the tomato chef from the app’s cooking tips into the store listing.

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

“Is dining out costing less?” The chart shows $312 spent on June 1–18, down $63 from
the same dates in May. The next slide asks whether there’s enough saved for a trip to Lisbon.
All figures are fictional.

<picture>
  <source media="(max-width: 640px)" srcset="../docs/images/readme/budget-planner-mobile.webp">
  <img src="../docs/images/readme/budget-planner.webp" alt="Three budget screens shown twice. The campaign pairs spending questions with a wallet, a café breakfast, and a Lisbon tram.">
</picture>

In the [budget project](budget-planner/), switch from **Original** to **Campaign** and select
**Amount**. Each figure is editable text. Update it when replacing the underlying capture.
The wallet, café breakfast, and tram from the app’s cards each have their own image layer.

```bash
ss-studio ./examples/budget-planner
screenshots export --project examples/budget-planner
```

## Pasta Night

The tomato chef in the cooking tips gets a starring role on the store page. Pick a
20-minute dinner, scale the recipe from two servings to four, then start the sauce timer.
The photos and illustrations were generated for this fictional app and supplied as local assets.

<picture>
  <source media="(max-width: 640px)" srcset="../docs/images/readme/pasta-night-mobile.webp">
  <img src="../docs/images/readme/pasta-night.webp" alt="Three cooking screens shown twice. The campaign places the tomato chef above the recipe, four tomatoes above the serving controls, and a clock beside the chef stirring the sauce.">
</picture>

In the [recipe project](pasta-night/), select **Pasta Night illustration** in **Campaign**.
Move it independently of the phone, then edit **Headline**. The project includes
[Fraunces](pasta-night/assets/fonts/OFL-Fraunces.txt) for the headlines.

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
