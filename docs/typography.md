# Typography and script coverage

Screenshot Studio renders text only from font bytes it controls: the renderer's built-in families and
fonts registered in the project. A character that neither covers falls back to whatever font the
machine has, so the same project would look different in the editor, on a teammate's laptop, and in
CI. This page explains which scripts render from bundled bytes, how Arabic, Hebrew, Latin Extended,
Cyrillic, and Greek reach the built-in families, and how a Chinese, Japanese, or Korean locale gets a font of its own.

## Coverage of the built-in families

| Identity | Primary face | Bundled script faces | Not covered |
| --- | --- | --- | --- |
| Studio Sans · Regular (default text font) | Noto Sans, Latin and Latin-1 | Noto Sans Arabic 400, Noto Sans Hebrew 400, Noto Sans Latin Extended, Cyrillic, and Greek 400 | Vietnamese tone letters, CJK, other scripts, emoji |
| Studio Display · Regular, SemiBold, ExtraBold (styled packs) | Inter Display 4.1: Latin, Latin Extended-A, Cyrillic (including Ukrainian), Greek | Noto Sans Arabic and Noto Sans Hebrew at the same weight | CJK, other scripts, emoji |
| Studio Serif · ExtraBold | Fraunces 800, Latin | Matching Latin Extended, Inter Display 800 for Cyrillic and Greek, Noto Sans Arabic and Hebrew 800 | Some Latin Extended characters, CJK, other scripts, emoji |
| Studio Condensed · ExtraBold | Barlow Condensed 800, Latin | Matching Latin Extended, Inter Display 800 for Cyrillic and Greek, Noto Sans Arabic and Hebrew 800 | Some Latin Extended characters, CJK, other scripts, emoji |
| Studio Rounded · ExtraBold | Nunito 800, Latin | Matching Latin Extended, Inter Display 800 for Cyrillic and Greek, Noto Sans Arabic and Hebrew 800 | Some Latin Extended characters, CJK, other scripts, emoji |

For an offline headline, choose a built-in face in the editor or set `fontFamily` to
`Screenshot Studio Serif`, `Screenshot Studio Condensed` or `Screenshot Studio Rounded` and
`weight` to `800`. These faces need no installation. Preview localized line breaks because
a script change can change the width and character of a headline.

The exact code points of every identity are generated from the font files into
`packages/core/src/model/built-in-font-cmaps.ts`. After changing a font file or a `unicode-range`,
regenerate it with:

```sh
UPDATE_BUILT_IN_FONT_CMAPS=1 pnpm vitest run packages/cli/src/built-in-font-cmaps.test.ts
```

The test fails whenever the checked-in table drifts from the files.

## Arabic and Hebrew in built-in families

Each built-in identity is a composite family. `packages/core/src/fonts/built-in-fonts.css` declares
the primary face first, then a Noto Sans Arabic face and a Noto Sans Hebrew face of the same weight
under the same family name, each limited by `unicode-range`:

| Script face | `unicode-range` |
| --- | --- |
| Arabic | `U+0600-06FF, U+0750-077F, U+0870-088E, U+0890-0891, U+0897-08E1, U+08E3-08FF, U+200C-200D, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC` |
| Hebrew | `U+0590-05FF, U+FB1D-FB4F` |

The browser picks a face per character, and it checks later faces of a family first, so Arabic and
Hebrew letters come from the script faces while everything else stays on the primary face. The
ranges deliberately leave out characters the upstream subsets also contain but the primary faces
already draw, such as hyphens (`U+2010-2011`) and combining dot and diaeresis (`U+0307-0308`), so
Latin, Cyrillic, and Greek text keeps its exact pixels and existing golden references do not change.
The Arabic face keeps the zero-width joiners (`U+200C-200D`) so they shape with the letters around
them.

Existing projects keep their family names and weights. Arabic and Hebrew copy in a styled pack, a template, or a hand-made text
layer now renders from bundled bytes in the editor and in CLI export alike. The browser's own shaping
engine joins Arabic letters and orders bidirectional runs; the screen's direction (`screenshots
locale direction <locale> --to rtl`) mirrors the layout and right-aligns text as before.

Render readiness loads every face. `FontFaceSet.load` fetches only the faces whose `unicode-range`
meets its text, so `registerProjectFonts` loads each built-in identity with `BUILT_IN_FONT_LOAD_SAMPLE`
(one Latin, Arabic, and Hebrew character, and one from each Latin Extended, Cyrillic, and Greek
subset) before the first frame.

A project that wants a different Arabic or Hebrew design can still register its own font and set the
text in it; registered fonts are never replaced.

## Latin Extended, Cyrillic, and Greek in Studio Sans

Studio Display's Inter Display draws Latin Extended-A (Polish, Czech, Turkish, Romanian, Hungarian),
Cyrillic (including Ukrainian, Kazakh, and Serbian), and Greek itself. Studio Sans, the default text
font, has a primary face that stops at Latin-1, so until now Polish, Russian, or Greek copy in a new
text layer raised a `missing-glyphs` warning and fell back to a system font. Studio Sans now takes
five more script faces after its Arabic and Hebrew faces, the Google Fonts subsets of Noto Sans
Regular, the same design as its primary face with the same units per em (1000), ascent (1069), and
descent (-293), so mixed lines such as `Zażółć` or Latin next to Cyrillic keep one baseline and line
height:

| Script face | Covers | `unicode-range` |
| --- | --- | --- |
| Latin Extended | Polish, Czech, Slovak, Turkish, Romanian, Hungarian, Croatian, Baltic, and other Latin letters beyond Latin-1; Latin Extended-B and Additional outside Vietnamese, IPA, `₫ ₹ ₺` and other currency signs | `U+0100-0130, U+0132-0151, U+0154-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20B3, U+20B5-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF` |
| Cyrillic | Russian, Ukrainian, Belarusian, Bulgarian, Serbian, Macedonian; stress accent, `№` | `U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116` |
| Cyrillic Extended | Kazakh, Kyrgyz, Tatar, Bashkir, Mongolian, and other Cyrillic letters; `₴` | `U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F` |
| Greek | Monotonic Greek | `U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF` |
| Greek Extended | Polytonic Greek | `U+1F00-1FFF` |

The Cyrillic and Greek ranges are the upstream subsets' own ranges. The Latin Extended range is the
upstream `latin-ext` range with three cuts: `ı` (U+0131) and `Œ œ` (U+0152-0153), which the primary
face already draws; the combining macron, diaeresis, and vertical line below (U+0304, U+0308,
U+0329), which the primary face lacks, so decomposed text such as `a` + U+0304 is not counted as
covered while its base and mark sit in different faces (precomposed `ā` is covered, and text typed or
pasted from a store listing is precomposed); and `₴` (U+20B4), which stays on the Cyrillic Extended
face that drew it before. None of the ranges meets a character the Latin primary face draws, so Latin
and Latin-1 text keeps its exact pixels; `built-in-font-cmaps.test.ts` checks that against the font
files for every Studio Sans script face. Studio Display takes none of these faces, so its pixels do not change
either. Polish, Cyrillic, or Greek copy that is already set in Studio Sans now renders in Noto Sans
instead of the machine's fallback font, which is the intended change. A word that mixes Latin-1 and
Latin Extended-A letters, such as `Zażółć`, draws them from two cuts of the same design (Noto Sans
2.007 and 2.015), so no kerning pairs apply across that boundary.

Vietnamese tone letters (U+1EA0-1EF1) are a separate Google Fonts subset that Studio Sans does not
bundle; Vietnamese copy in Studio Sans still raises `missing-glyphs`, and the Issues fix moves it to
Studio Display, which draws it.

### Size impact

The script subsets and headline cuts ship as compressed WOFF2 files.

| Files | Bytes |
| --- | ---: |
| Noto Sans Arabic 400, 600, 800 | 48,840 + 53,260 + 53,820 = 155,920 |
| Noto Sans Hebrew 400, 600, 800 | 7,068 + 7,072 + 7,104 = 21,244 |
| Two OFL license files for Arabic and Hebrew | 8,760 |
| Noto Sans 400 Cyrillic, Cyrillic Extended, Greek, Greek Extended | 7,096 + 22,220 + 7,888 + 4,872 = 42,076 |
| Noto Sans 400 Latin Extended | 55,640 |
| One OFL license file for Noto Sans | 4,394 |
| Fraunces, Barlow Condensed and Nunito 800, Latin and Latin Extended | 33,388 + 35,228 + 30,872 = 99,488 |
| Three headline OFL licenses | 13,150 |
| Total for these files in each bundle before packing | 400,672 (about 0.40 MB) |

The Cyrillic and Greek faces add 46,470 bytes, a quarter of what Arabic and Hebrew cost, because only
Studio Sans needs them and only at one weight. The two base subsets alone (Russian, Ukrainian, and
monotonic Greek) would be 14,984 bytes; the two extended subsets add 27,092 bytes so Kazakh, Kyrgyz,
Mongolian, and polytonic Greek copy renders as fully in Studio Sans as in Studio Display. The Latin
Extended face is the largest Studio Sans subset, 55,640 bytes, because Latin Extended-A, Extended-B,
and Additional hold several hundred letters. The release audit checks the complete CLI against its
4 MB packed budget (`MAX_CLI_PACKED_BYTES` in `scripts/release-audit.mjs`). Provenance, checksums, and licenses are in
`packages/core/assets/fonts/README.md` and the repository `NOTICE`.

## Chinese, Japanese, and Korean

CJK is not bundled. The numbers rule it out:

| Package (`@fontsource`, OFL-1.1) | Unpacked size, 9 weights in WOFF and WOFF2 |
| --- | ---: |
| `noto-sans-sc@5.3.1` | 74,648,760 bytes |
| `noto-sans-tc@5.3.1` | 69,451,611 bytes |
| `noto-sans-jp@5.3.1` | 84,039,732 bytes |
| `noto-sans-kr@5.3.1` | 51,580,098 bytes |

Even one weight of one locale is several megabytes of WOFF2 (roughly 3 to 5 MB, estimated from those
totals), so the three weights the styled packs use would exceed the whole 4 MB CLI budget for a single
locale. Simplified Chinese, Traditional Chinese, Japanese, and Korean also draw different glyph shapes
for the same code points, so one shared font cannot serve every CJK locale. A subset of common
characters would still cost megabytes per locale and would silently miss names, places, and rarer
characters, which then fall back to a system font: the exact failure bundling is meant to prevent.

Instead, a CJK locale registers its font on demand through the existing font flow, which downloads the
full-coverage file once and copies it into the project's `assets/fonts/`. After that it renders from
project bytes like any other registered font, offline and on every machine.

| Locale script | Examples | Font to register |
| --- | --- | --- |
| Simplified Chinese | `zh`, `zh-CN`, `zh-Hans`, `zh-SG` | Noto Sans SC |
| Traditional Chinese | `zh-TW`, `zh-Hant`, `zh-MO` | Noto Sans TC |
| Traditional Chinese, Hong Kong | `zh-HK`, `yue` | Noto Sans HK |
| Japanese | `ja` | Noto Sans JP |
| Korean | `ko` | Noto Sans KR |

The script comes from the locale's likely script (`Intl.Locale#maximize`), so region-only tags resolve
as shown. `recommendedScriptFont` in core holds this table.

### Workflow

Register one weight for each weight your text uses. The styled packs use 400, 600, and 800:

```sh
screenshots font add --google "Noto Sans JP" --weight 400
screenshots font add --google "Noto Sans JP" --weight 600
screenshots font add --google "Noto Sans JP" --weight 800
```

Then:

- **New screens.** Adding a template or a screen pack to the `ja` locale (`screenshots template add
  <id> --locale ja`, or **Add screens from pack** in the editor) sets every built-in-font text layer
  in Noto Sans JP. Applying a Design pack keeps it: the pack bakes Studio Display, and screens in a
  CJK locale with the registered font switch back to it.
- **Existing screens.** `screenshots font apply "Noto Sans JP" --locale ja` moves every
  built-in-font text layer of that locale, in every layout and size, to Noto Sans JP. Text already in
  a project font is left alone.

Each layer takes the registered weight closest to its own; a tie goes to the heavier weight, so with
only 400 and 800 registered, 600 becomes 800. Without the font registered, nothing changes: built-in
text stays in Studio Display.

### Missing-glyph warning

`screenshots check` and the editor's Issues list report a `missing-glyphs` warning for each visible
text layer set in a built-in identity whose content has characters that identity cannot draw. The
message names up to eight of the characters, their scripts, and the fix. In a CJK locale it names the
font to register, and `screenshots check` adds the exact commands:

```text
Studio Display · ExtraBold has no glyphs for "今日の予定" (CJK ideographs, Japanese kana), which would
render in a machine-dependent system font; register Noto Sans JP for this locale: screenshots font add
--google "Noto Sans JP" --weight 800, then screenshots font apply "Noto Sans JP" --locale ja
```

Once the project registers that font, at any weight, the message asks to set the text in it instead
(`...; set this text in Noto Sans JP`), and `screenshots check` gives only the
`screenshots font apply "Noto Sans JP" --locale ja` command.

Elsewhere (Thai, Devanagari, emoji, Vietnamese tone letters such as `ế` or `ậ` in Studio Sans, and so
on) it asks for any registered font that covers the characters. Latin Extended-A (Polish `ł`, Czech
`č`), Cyrillic, and Greek no longer raise it in either family: Studio Display draws them itself and
Studio Sans through its Noto Sans script faces (see
[Latin Extended, Cyrillic, and Greek in Studio Sans](#latin-extended-cyrillic-and-greek-in-studio-sans)).
Whitespace, control, and format characters such as joiners and direction
marks are ignored. Text in a project font is never checked, because core cannot read the font file;
choosing a font that covers the copy is the author's responsibility there. It is a warning, so
`screenshots check --strict` fails on it while plain export does not.

In the editor, the Issues row offers a one-click **Use {font}** fix. When the locale has a recommended
font (Noto Sans JP for `ja`, for example) and the project already registers it, the fix sets that one
layer to it at the registered weight closest to the layer's, with a tie going to the heavier weight as
`screenshots font apply` picks it. Otherwise it switches to a bundled built-in identity that draws
every character, for example Studio Display for Vietnamese `ế` set in Studio Sans, at the closest
weight. Either way it is one undo step on that screen. When neither applies, for example in a
CJK locale before its font is added in **Fonts**, or for emoji, **Go to** is the only action. The fix
never registers a font itself.

## RTL and panorama packs

Panorama screen packs work in RTL locales with the same mirroring rules as every other screen. The
strip art is authored left to right; adding the pack to an RTL locale mirrors each screen in its own
artboard, and a connected RTL group runs right to left with the pack's first screen at the right end.
Together those mirror the art as one strip, so every seam stays continuous. Each shape still leads its
owner screen's layers, and after mirroring it reaches only screens that render after its owner, so it
stays behind every screen's copy and device. `packages/core/src/templates/template-packs.test.ts` asserts both
the whole-strip mirror and that layering in each direction.

## Verification

| Behavior | Check |
| --- | --- |
| Font bytes, CSS faces, declaration order, licenses | `apps/web/app/built-in-font-assets.test.ts` |
| Generated coverage table, Arabic/Hebrew coverage, LTR ranges untouched | `packages/cli/src/built-in-font-cmaps.test.ts` |
| Render readiness loads script faces | `packages/core/src/fonts/index.test.ts` |
| Locale-to-font table, weight choice, retargeting | `packages/core/src/model/script-fonts.test.ts` |
| Pack and Design pack materialization in a CJK locale | `packages/core/src/templates/template-packs.test.ts` |
| `missing-glyphs` issue and its messages | `packages/core/src/validation/issues.test.ts`, `packages/cli/src/check-command.test.ts`, `apps/web/lib/editor/editor-issues.test.ts` |
| Editor **Use {font}** fix | `apps/web/lib/editor/editor-issues.test.ts`, `apps/web/lib/editor/editor-glyph-fix.test.ts` |
| `font apply` | `packages/cli/src/font-commands.test.ts` |
| Pixels in a real browser | `e2e/rtl-parity.test.ts`, `e2e/template-pack-parity.test.ts`, and `pnpm golden:check` on Linux CI |
