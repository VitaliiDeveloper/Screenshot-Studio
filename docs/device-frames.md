# Device frames

Screenshot Studio offers two ways to show a screenshot inside a device:

1. **Built-in frame presets.** These are vector drawings that ship with the app and render the same
   way in the editor and in exports. All of them are brand-neutral. The realistic phone and tablet
   presets follow the proportions of current devices closely enough for store artwork.
2. **Your own bezel artwork.** You can use an official device image, such as a PNG or SVG from a
   device maker's marketing resources. You import it into the project like any other image, and
   `screenshots element bezel` places your screenshot underneath it, inside its screen opening.

Neither option changes export sizes. A frame is a layer inside the artboard, and the artboard size
always comes from the exact store target in `store-specs.json`.

## Why Screenshot Studio does not ship vendor artwork

Device makers publish bezel artwork under their own terms, and those terms usually limit how it can
be redistributed. That is why the bundled presets contain no Apple or Google artwork, copied bezel
images, logos, or product names. If you use official artwork, you download it yourself and are
responsible for following the terms it comes with.

Your bezel becomes a file in the project's `assets/` folder. Before you commit that folder to a
public repository or share a project archive, check that the artwork's terms allow it.

## Realistic presets

Each realistic preset is modeled in millimetres on a whole class of current devices. It has a thin
black glass border, a metal rim, side buttons, and a camera cutout. The screen area has the same
proportions as a full-screen capture from that class of device, so with `fit: cover` a native
screenshot fills it with almost nothing cropped.

| Preset id | Picker name | Modeled on | Screen fits captures of |
|---|---|---|---|
| `phone-island-dark` | Island Phone — Dark | ~6.3" flagship phone with a floating pill cutout, graphite rim | 1206 × 2622 (≈ 9 : 19.5) |
| `phone-island-silver` | Island Phone — Silver | Same body with a silver rim | 1206 × 2622 |
| `phone-pinhole-dark` | Pinhole Phone — Dark | ~6.3" Android flagship phone with a centered hole-punch camera | 1080 × 2424 (20 : 9) |
| `phone-pinhole-silver` | Pinhole Phone — Silver | Same body with a silver rim | 1080 × 2424 |
| `tablet-slim-dark` | Slim Tablet — Dark | ~13" slim-bezel tablet | 2064 × 2752 (3 : 4) |
| `tablet-slim-silver` | Slim Tablet — Silver | Same body with a silver rim | 2064 × 2752 |
| `tablet-widescreen-dark` | Widescreen Tablet — Dark | ~11" 16:10 Android tablet in portrait | 1600 × 2560 (10 : 16) |

Each of these also comes as a landscape variant: add `-landscape` to the id (for example
`phone-island-dark-landscape`). The picker lists them under Phone and Tablet as
"Island Phone Landscape — Dark" and so on, and the catalog tags them `landscape`.

| Landscape preset id | Screen fits captures of |
|---|---|
| `phone-island-dark-landscape`, `phone-island-silver-landscape` | 2622 × 1206 (the 6.3" iPhone landscape store size) |
| `phone-pinhole-dark-landscape`, `phone-pinhole-silver-landscape` | 2424 × 1080 (20 : 9) |
| `tablet-slim-dark-landscape`, `tablet-slim-silver-landscape` | 2752 × 2064 (the 13" iPad landscape store size) |
| `tablet-widescreen-dark-landscape` | 2560 × 1600 (the Android 10" tablet landscape store size) |

A landscape variant is the same device turned a quarter turn counter-clockwise: the camera is on the
left, the side buttons move to the top and bottom edges, and the screen keeps its proportions turned
sideways. The shadow still falls downwards and has the same physical size as on the upright device,
so a portrait and a landscape frame of the same device look alike side by side. Use a landscape
variant on a landscape artboard or for a landscape capture; rotating an upright frame by 90° would
put its shadow on the side. On a landscape phone or tablet artboard the editor's frame picker
recommends a landscape variant, and **Add device mockup** and **Place screenshot in mockup** insert
it: Island Phone for iPhone and web mobile, Pinhole Phone for Android phones, Slim Tablet — Silver
for iPad and web tablet, and Widescreen Tablet for Android tablets.

The buttons stick out from the body, so each realistic preset's layer box is a little wider (or
taller) than the body itself. Nothing is drawn outside the layer box, so layout guides and bounds
checks still see the whole device.

Every preset that existed before these were added still renders pixel-for-pixel as it did. The
complete list of preset ids is in the project agent guide that `screenshots init` writes.

### Using a preset

- **Editor:** choose **Add device mockup**, then pick a preset in the frame picker. Realistic presets
  are listed under Phone and Tablet. Assign the screenshot with **Place screenshot in mockup**.
- **CLI:**

  ```sh
  screenshots element add hero --type device-frame --json '{"deviceType":"phone-island-dark","assetUrl":"screenshots/en/home.png"}'
  screenshots element set hero <element-id> --json '{"deviceType":"tablet-slim-silver"}'
  screenshots element add game --type device-frame --json '{"deviceType":"phone-island-dark-landscape","assetUrl":"screenshots/en/level.png"}'
  ```

  A frame added without a `width` or `height` gets the preset's own aspect ratio. If you switch an existing frame to a
  different preset, keep its proportions right by setting `height` to `width / aspect`; the aspect is
  the preset's width divided by its height.

## Using your own bezel

### 1. Get artwork with a transparent screen

You need a PNG or WebP, or an SVG, with these properties:

- The device frame is opaque.
- The screen area is transparent and fully enclosed by the frame.
- Everything outside the device is either transparent or part of the frame.

The official device images that device makers publish usually meet all three. A JPEG has no
transparency, so it can't work as a bezel.

### 2. Import it into the project

```sh
screenshots asset import ~/Downloads/phone-bezel.png
screenshots asset import ~/Downloads/phone-bezel.svg --width 1500   # SVGs are rasterized to PNG
```

The command prints the path inside the project, for example `assets/imported/phone-bezel.png`.

The renderer draws only raster images, so an SVG is converted to PNG during import. `--width`
chooses the PNG's width in pixels; without it, the SVG's own size is used. Pick a width at least as
large as the device will appear on your largest artboard, or the export will look soft. The SVG is
read from memory, so links to other files or URLs inside it are ignored. Images embedded as `data:`
URIs still render.

In the editor, **Project images → Import image…** imports a PNG or WebP in the same way.

### 3. Put a screenshot inside it

```sh
screenshots element bezel hero assets/imported/phone-bezel.png --screenshot screenshots/en/home.png
```

Example output:

```text
Added device bezel hero/0b6f… (1147x2294)
  screen area 1206x2622 at 72,69 of the 1350x2760 bezel (detected)
  screenshot 5d1e…, bezel image 9a40…
```

This command adds a layer group named **Device bezel** with two children:

- **Screen** is a screenshot layer covering the bezel's screen area, set to `fit: cover`.
- **Bezel** is your bezel image, drawn on top of the screenshot at its own aspect ratio.

The bezel's opaque frame covers the edges of the screenshot, and its rounded corners and camera
cutout mask it, so the screenshot shows only through the transparent screen. Both layers sit at the
same scale, so the screen area stays aligned when you move, resize, or rotate the group.

**How the screen area is found.** The command starts at the center of the bezel image and collects
the connected transparent pixels: those with alpha 250 or lower. An opaque shape in the middle, such
as a camera cutout, doesn't get in the way. The screen area is the bounding box of what it collects,
which keeps every transparent screen pixel covered. Detection stops with an explanation if:

- the bezel has no transparency near its center,
- the transparent area reaches the edge of the image, or
- the transparent area is too small to be a screen.

**Options:**

| Flag | Meaning |
|---|---|
| `--screen-area x,y,width,height` | Use this screen area, in bezel-image pixels from the top-left corner, instead of detecting it. Use it for unusual artwork or a screen that isn't fully enclosed. |
| `--screen-radius <px>` | Corner radius of the screenshot, in bezel-image pixels. The default of 0 is safe whenever the frame around the screen is opaque. Set a radius only if the corners of your bezel are partly see-through. |
| `--x`, `--y`, `--width` | Where the device goes on the artboard and how wide it is, in artboard pixels; the height follows the bezel's aspect ratio. By default the device is 80% of the artboard height (at most 90% of its width) and centered. |
| `--layout <id>` | Choose the layout, as with the other `element` commands. |

### 4. Adjust it

The group behaves like any other layer group:

```sh
screenshots element set hero <group-id> --json '{"x":120,"y":300,"rotation":-6}'
screenshots element media hero <screen-id> screenshots/en/search.png   # swap the screenshot
```

In the editor, select the group to move, resize, or rotate the whole device. Select its **Screen**
child and use **Replace** to change the screenshot.

### Building the same thing in the editor

The editor builds the same group with the same screen detection:

1. Add the screenshot as a layer.
2. Insert the bezel from **Project images** with **Insert as image**, and place and size it where
   the device should go.
3. Select both layers (they must be top-level layers on the same screen). The Inspector shows a
   **Device bezel** section; choose **Compose bezel**.

The result is the same **Device bezel** group, with its **Screen** and **Bezel** children, that
`screenshots element bezel` writes. The device keeps the bezel image's aspect ratio, centred and
upright in the image layer's box, and the group takes the stacking position of the upper of the two
layers. It is one undo step. When the image has no transparent screen enclosed by its frame (a JPEG
or a flattened PNG), or is too large to scan, the section says so and nothing changes; use
`screenshots element bezel --screen-area` for such artwork. The editor's agent can also run the
command for you.

## Image quality and store sizes

- Export resolution is set by the exact store target; frames and bezels never change it.
- Built-in presets are vector shapes and stay sharp at any size.
- A custom bezel is a raster image. For sharp results it should be at least as large, in pixels, as
  the device appears on the largest artboard you export. The same applies to the screenshot inside
  the screen area.

## Troubleshooting

| Message | Cause and fix |
|---|---|
| `has no transparent screen area near its centre` | The image is flattened (JPEG, or a PNG without alpha), or its screen is filled in. Export it with transparency, or pass `--screen-area`. |
| `reaches the edge of the bezel image` | The screen isn't enclosed, for example because the artwork was cropped through the screen. Use uncropped artwork or pass `--screen-area`. |
| `too small to be the screen` | The transparent region at the center is a small hole rather than the screen. Pass `--screen-area`. |
| `must lie inside the … bezel image` | The `--screen-area` you passed extends past the edges of the image. |
| A thin line of background shows around the screen | The bezel's screen edge is semi-transparent beyond the detection threshold. Pass a `--screen-area` one or two pixels larger on each side. |

## For contributors

- Realistic presets are defined in millimetres in `packages/core/src/model/device-frame-realistic.ts`.
  `recipeFromPhysicalGeometry` in `device-frame-geometry.ts` converts them into the box-relative
  recipe that the shared renderer reads. `landscapeGeometry` derives each `-landscape` variant from
  its portrait device, so the two never drift apart; it needs no renderer change.
- To add a preset, add its id to `DEVICE_FRAME_IDS` (strict schema), the catalog, both agent-guide
  id lists, and the catalog tests. Also add a screen-proportion test against `store-specs.json`
  (or the documented native capture size).
- `packages/core/src/engine/device-frame-baseline.test.ts` locks the node configs of every
  previously shipped preset, including the portrait realistic presets. Don't regenerate its snapshot to make a renderer change pass; a
  mismatch there means existing frames, and the golden images that contain them, would change.
- Custom bezels use only existing schema fields: a group holding a screenshot and an image. The
  project's existing handling of image layers (archives, image-usage checks, missing-image warnings)
  therefore covers bezel files with no special cases.
