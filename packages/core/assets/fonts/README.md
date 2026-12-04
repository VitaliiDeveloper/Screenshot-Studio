# Built-in renderer fonts

The versioned filenames and checksums are part of render/export parity. Replace them deliberately and
update the visual parity baseline when changing these bytes.

Core owns this directory. Every host serves a file here at `/fonts/<file>`, the URL
`packages/core/src/fonts/built-in-fonts.css` names: the editor through its prerendered `/fonts/[file]`
route, the CLI render host from a source checkout, and the packaged CLI from the copy
`pnpm build:cli-package` stages in `runtime/fonts/`. All three resolve the files through
`@screenshot-studio/core/fonts/files`. The editor-only UI font is not a renderer font and stays in
`apps/web/public/fonts/ui/`.

## Screenshot Studio Sans

`screenshot-studio-sans-regular-v1.ttf` is Noto Sans Regular 2.007 exposed to the renderer as
`Screenshot Studio Sans` at weight 400. The initial checked-in bytes came from the compiled
`@vercel/og` distribution bundled with Next.js 15.5.20; the application no longer reads that private
dependency path at build or runtime.

- Upstream family: <https://github.com/notofonts/latin-greek-cyrillic>
- SHA-256: `d2a8188db7fdd567bbd94017cec0622373d47206d45281b7c501f0775cdee83a`
- License: SIL Open Font License 1.1; see [`OFL.txt`](OFL.txt)

## Screenshot Studio Display

Inter Display 4.1, the static `opsz` 32 cut of Inter, exposed to the renderer as
`Screenshot Studio Display` at weights 400, 600, and 800. It gives headlines real weights and covers
Latin, Latin Extended-A, Cyrillic (including Ukrainian), and Greek; Hebrew, Arabic, and CJK are not
covered. The files are the unmodified `web/InterDisplay-*.woff2` files from the upstream release.

- Upstream release: <https://github.com/rsms/inter/releases/tag/v4.1>, `Inter-4.1.zip`
  (SHA-256 `9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e`)
- License: SIL Open Font License 1.1 with no Reserved Font Name; see [`OFL-Inter.txt`](OFL-Inter.txt)

| File | Upstream file | SHA-256 |
| --- | --- | --- |
| `screenshot-studio-display-regular-v1.woff2` | `web/InterDisplay-Regular.woff2` | `3a9463a58c3e7ba1e3cd65b5dbff91a35c508ff78a104cd1121feff83efeb787` |
| `screenshot-studio-display-semibold-v1.woff2` | `web/InterDisplay-SemiBold.woff2` | `d9f63a82b826fb0117c92715c3a52a2d2247bc321bc39341420bf52d91e8277a` |
| `screenshot-studio-display-extrabold-v1.woff2` | `web/InterDisplay-ExtraBold.woff2` | `97eeee5a6f4f22fef1f607cf8836104d65968f03e59bc068a7586bf18364a8a7` |

## Arabic and Hebrew script faces

Both built-in families draw Arabic and Hebrew from bundled Noto faces instead of a system fallback.
`built-in-fonts.css` declares each file a second time under every built-in identity of the same
weight, limited by `unicode-range` to the script's own blocks, so Latin, Cyrillic, and Greek glyphs
never move to these faces. Studio Sans 400 and Studio Display 400 share the regular file.

The files are the unmodified Google Fonts `arabic` and `hebrew` subsets (static instances of the
variable fonts) as published in the `@fontsource/noto-sans-arabic@5.3.0` and
`@fontsource/noto-sans-hebrew@5.3.0` npm packages. The Hebrew instances report the family name
`Noto Sans Hebrew Thin` with the correct `usWeightClass`; the CSS family name, not the internal
name, is what the renderer matches.

- Upstream families: <https://github.com/notofonts/arabic>, <https://github.com/notofonts/hebrew>
- npm integrity: `sha512-i3t6GR0LOReyJVEk+YfYCnxv53wuIelg7Y9NGNvOq4Diq/EP0YszaGXkQwfQNigLjfO4POrLaPGM0sNliGYk7A==`
  (Arabic), `sha512-7owtzuw9D+ipt0g8mcBGOm7MS/mv/REKsjSwEUe749UUsrnG54TSmusNn7oxv2GxbUORAzADLQ8ggdtt7oKkpg==`
  (Hebrew)
- License: SIL Open Font License 1.1 with no Reserved Font Name; see
  [`OFL-NotoSansArabic.txt`](OFL-NotoSansArabic.txt) and [`OFL-NotoSansHebrew.txt`](OFL-NotoSansHebrew.txt)

| File | Upstream file | Weight | SHA-256 |
| --- | --- | --- | --- |
| `screenshot-studio-arabic-regular-v1.woff2` | `files/noto-sans-arabic-arabic-400-normal.woff2` | 400 | `4e2ca0745c908761dc5c5db951662873887c59366fa1a5693ad22c0864abf1bd` |
| `screenshot-studio-arabic-semibold-v1.woff2` | `files/noto-sans-arabic-arabic-600-normal.woff2` | 600 | `52a2cd4b0ff37ac84ef9af585af2eca0a300d49ea4934cf023827de54fdc354f` |
| `screenshot-studio-arabic-extrabold-v1.woff2` | `files/noto-sans-arabic-arabic-800-normal.woff2` | 800 | `5920e36f0f5b480d673d8136ef4ebe420ffaca08219074d8d37ee90c9160eb1f` |
| `screenshot-studio-hebrew-regular-v1.woff2` | `files/noto-sans-hebrew-hebrew-400-normal.woff2` | 400 | `330b5c315ebac6a102bea95898207a4fdae4a6180d27783dfbb2a700deb61845` |
| `screenshot-studio-hebrew-semibold-v1.woff2` | `files/noto-sans-hebrew-hebrew-600-normal.woff2` | 600 | `6d5ef398060957c6eada76470717c23f1e3286f677ef15c1aa3064549eb05aa1` |
| `screenshot-studio-hebrew-extrabold-v1.woff2` | `files/noto-sans-hebrew-hebrew-800-normal.woff2` | 800 | `0ca80bf7c302dd6aecd0946e8d072b24a6f463085271f72a32e07d2a284018f0` |

CJK is deliberately not bundled; see [`docs/typography.md`](../../../../docs/typography.md).
