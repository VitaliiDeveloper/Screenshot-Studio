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

`screenshot-studio-sans-regular-v1.ttf` is a Latin and Latin-1 cut of Noto Sans Regular 2.007, the
primary face of `Screenshot Studio Sans` at weight 400. The initial checked-in bytes came from the compiled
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

## Headline families

These static weight 800 files are unmodified WOFF2 cuts from the `files/` directories of
the following Fontsource packages. Each package's `LICENSE` travels with the files under
the indicated name (SIL Open Font License 1.1). The CSS aliases keep project fonts distinct.
The Latin Extended face matches the Latin design. Cyrillic and Greek reuse Inter Display 800.

- Studio Serif uses [`@fontsource/fraunces@6.0.0`](https://www.npmjs.com/package/@fontsource/fraunces/v/6.0.0) ([OFL-Fraunces.txt](OFL-Fraunces.txt)).
- Studio Condensed uses [`@fontsource/barlow-condensed@6.0.0`](https://www.npmjs.com/package/@fontsource/barlow-condensed/v/6.0.0) ([OFL-BarlowCondensed.txt](OFL-BarlowCondensed.txt)).
- Studio Rounded uses [`@fontsource/nunito@6.0.0`](https://www.npmjs.com/package/@fontsource/nunito/v/6.0.0) ([OFL-Nunito.txt](OFL-Nunito.txt)).

| File | Upstream file | SHA-256 |
| --- | --- | --- |
| `screenshot-studio-serif-extrabold-v1.woff2` | `fraunces-latin-800-normal.woff2` | `6f4fbca8024bf97611608ee79749c79bf65c107e0510287b10be87de2427b01e` |
| `screenshot-studio-serif-latin-ext-extrabold-v1.woff2` | `fraunces-latin-ext-800-normal.woff2` | `a66bc1928a0813a33f2d0a3c7720a836c8b5b5d39b871bceedc8d873157c9f63` |
| `screenshot-studio-condensed-extrabold-v1.woff2` | `barlow-condensed-latin-800-normal.woff2` | `9ed3c73ccd2e89475e331eb044c3ce83d9c7894d4cb7e73f04e74bf89a135480` |
| `screenshot-studio-condensed-latin-ext-extrabold-v1.woff2` | `barlow-condensed-latin-ext-800-normal.woff2` | `3911a313c2db7b69b20c9a6135cc0008086e9d877693efcda5be2dc4da46f1eb` |
| `screenshot-studio-rounded-extrabold-v1.woff2` | `nunito-latin-800-normal.woff2` | `c67319f41da50e4100b40203c31b289223758c4ba524b480c733186a83dfaac5` |
| `screenshot-studio-rounded-latin-ext-extrabold-v1.woff2` | `nunito-latin-ext-800-normal.woff2` | `24791c3e38d1f962eee873044074bfcfced1407a119fad6d817410d314b7d811` |

## Arabic and Hebrew script faces

All built-in families draw Arabic and Hebrew from bundled Noto faces instead of a system fallback.
`built-in-fonts.css` declares each file under every built-in identity of the same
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

## Latin Extended, Cyrillic, and Greek script faces of Studio Sans

Studio Sans's primary face covers Latin and Latin-1 only, so `built-in-fonts.css` declares five more
Studio Sans 400 faces, each limited by `unicode-range`, after the Arabic and Hebrew faces. The
Cyrillic and Greek ranges are their subsets' own ranges. The Latin Extended range is the upstream
`latin-ext` range less U+0131 and U+0152-0153 (the primary face draws them), U+0304, U+0308, and
U+0329 (combining marks the primary face lacks), and U+20B4 (kept on the Cyrillic Extended face).
Studio Display draws these scripts from Inter Display and takes none of them.

The files are the unmodified Google Fonts `latin-ext`, `cyrillic`, `cyrillic-ext`, `greek`, and
`greek-ext` subsets of Noto Sans 2.015 Regular (a static instance of the variable font) as published in the
`@fontsource/noto-sans@5.3.0` npm package. They report the family name `Noto Sans` and share the
primary face's units per em (1000), ascent (1069), and descent (-293).

- Upstream family: <https://github.com/notofonts/latin-greek-cyrillic>
- npm integrity: `sha512-fBCog2PY7DiVVTEEqtI/Qdinx/knobHYfoGpjFXdfBX5RoJaBp1Prw2G75p0OIsdlMZg3cLo0c+YbIUYOxnQJw==`
- License: SIL Open Font License 1.1 with no Reserved Font Name; see [`OFL-NotoSans.txt`](OFL-NotoSans.txt)
  (the package's `LICENSE`, with its first line reduced to the copyright notice of the files used)

| File | Upstream file | `unicode-range` | SHA-256 |
| --- | --- | --- | --- |
| `screenshot-studio-sans-latin-ext-regular-v1.woff2` | `files/noto-sans-latin-ext-400-normal.woff2` | `U+0100-0130, U+0132-0151, U+0154-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20B3, U+20B5-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF` | `c8e6bf928ae88c948ebc49dbe1df01ea5505d12408904ea3302309b26487fbca` |
| `screenshot-studio-sans-cyrillic-regular-v1.woff2` | `files/noto-sans-cyrillic-400-normal.woff2` | `U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116` | `05af9e705d3b63aedba67197d19fb448b97353e1386930716c7e835b08f126ba` |
| `screenshot-studio-sans-cyrillic-ext-regular-v1.woff2` | `files/noto-sans-cyrillic-ext-400-normal.woff2` | `U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F` | `fa8331498f2c20fe4e4288eb00ed832c9ebcd8f5e7529a45a557e870baeaed93` |
| `screenshot-studio-sans-greek-regular-v1.woff2` | `files/noto-sans-greek-400-normal.woff2` | `U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF` | `c7c42b4b60ab0553cabd0a22b12d7ac595ae1fb90f4dff814e1a42e4eb95d0d6` |
| `screenshot-studio-sans-greek-ext-regular-v1.woff2` | `files/noto-sans-greek-ext-400-normal.woff2` | `U+1F00-1FFF` | `cf9669423c4b33c00dca35269187661f7311d23c753190afb7af9f36d701e5ba` |

The Cyrillic and Greek files add 42,076 bytes, the Latin Extended file 55,640, and the license 4,394; `docs/typography.md` explains the choice.

CJK is deliberately not bundled; see [`docs/typography.md`](../../../../docs/typography.md).
