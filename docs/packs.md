# Design packs and screen packs

Packs give a project a finished look without starting from a blank canvas.

- A **Design pack** restyles screens you already have. **Apply pack** replaces the background of every
  screen in the layout and bakes color, font, size, line height, and letter spacing into its
  role-tagged text, shapes, and icons. It does not move or resize anything.
- A **screen pack** adds finished screens. **Add screens from pack** appends each one as an ordinary
  editable screen to the active layout and locale.
- A **panorama pack** needs a Panorama (connected) layout, where art draws across screen edges. Each
  shape belongs to the screen holding its left edge, so reordering or deleting screens shifts the art.
  Applying a Design pack with a diagonal background (Neutral default, Aurora) shows a seam at every
  screen edge. In an RTL locale the whole strip mirrors and runs right to left, so the seams stay
  continuous.

## Built-in packs

| Pack | Kind | Id | What it gives you |
|---|---|---|---|
| Neutral default | Design pack | `neutral-default` | A light slate-to-blue gradient background, dark high-contrast type, a blue accent, and white surfaces. |
| Neutral basics · iPhone | Screen pack (2 iPhone screens) | `neutral-iphone-basics` | A hero screen and a feature screen, each with a headline, a subline, and an empty mockup, styled with Neutral default. |
| Clean | Design pack | `clean` | White space, centered copy, and quiet semibold type. |
| Aurora | Design pack | `aurora` | A violet-to-pink gradient with soft glows and extra-bold type. |
| Midnight | Design pack | `midnight` | Deep navy, a cyan glow behind the device, and copy that alternates top and bottom. |
| Poster | Design pack | `poster` | Signal yellow, huge extra-bold headlines, and a device that runs off the bottom edge. |
| Sunrise | Design pack | `sunrise` | A warm peach gradient with a generated sun and light editorial type. |
| `<style>` · iPhone, `<style>` · Android phone | Screen packs (6 screens each) | `<style>-iphone`, `<style>-android-phone` | For each style above: hero, three features, social proof, and a call to action, laid out for iPhone 6.3″ or Android phone portrait. |
| `<style>` panorama · iPhone, `<style>` panorama · Android phone | Panorama screen packs (6 connected screens each) | `<style>-panorama-iphone`, `<style>-panorama-android-phone` | The same six screens over art that crosses every screen edge: Clean (one stage and a timeline), Midnight (orbit rings on each seam), Poster (a bold stripe and split discs), and Sunrise (one horizon, rolling hills, and a sun between the first two screens). Panorama layouts only. |
| Clean · iPad, Aurora · iPad, Clean · Android tablet, Aurora · Android tablet, Clean · macOS, Poster · macOS | Screen packs (6 screens each) | `clean-ipad`, `aurora-ipad`, `clean-android-tablet`, `aurora-android-tablet`, `clean-macos`, `poster-macos` | The same six screens laid out for iPad 13″, Android tablet 9:16 portrait, or Mac 2880×1800. |
| `<style>` showcase · iPhone, `<style>` showcase · Android phone | Screen packs (6 screens each) | `midnight-showcase-iphone`, `midnight-showcase-android-phone`, `poster-showcase-iphone`, `poster-showcase-android-phone` | The same six screens with a different composition on each: a large tilted hero device, two overlapping devices, copy under the device, a big-number rating proof, and tilted devices on the rest. Midnight and Poster only. |

Styled packs set type in the built-in Studio Display family, which covers Latin, Cyrillic, Greek,
Arabic, and Hebrew. Chinese, Japanese, and Korean copy needs a font registered in the project; adding
a pack to such a locale then uses it ([Typography](typography.md)).

`theme list` and `template list` print the catalog that your installed version ships.

## Apply a pack

In the editor, open the **Design packs** dialog (**Packs** in the editor tool rail), then use
**Apply pack** or **Add screens from pack**. Screen packs are listed for the active screen's output
family.

From the CLI, or for an agent, list the packs, apply one, then edit the copy:

```bash
screenshots theme list
screenshots theme set neutral-default --built-in
screenshots template list
screenshots template add neutral-iphone-basics --pack --locale en
screenshots element list --locale en
```

## Your own packs

A project can also carry its own packs in `packs/<id>/` next to `app-store-screenshots.json`; copy a
pack folder into another project to reuse a house style there. Save a finished layout as one with
`screenshots template export-pack default --out packs/house`, then apply it like a built-in pack with
`--pack`. The [CLI reference](../packages/cli/README.md#project-packs) has the manifest and image rules.
