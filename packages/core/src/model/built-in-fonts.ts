// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { fontIdentityKey, type FontIdentity } from "./font-identity.js";

/**
 * Renderer-owned, file-backed fonts that are available to every project without becoming
 * project-local resources. Keep this catalog aligned with the browser renderer's @font-face rules.
 */
export const BUILT_IN_FONT_IDENTITIES = [
  { family: "Screenshot Studio Sans", weight: 400, label: "Studio Sans · Regular" },
  { family: "Screenshot Studio Display", weight: 400, label: "Studio Display · Regular" },
  { family: "Screenshot Studio Display", weight: 600, label: "Studio Display · SemiBold" },
  { family: "Screenshot Studio Display", weight: 800, label: "Studio Display · ExtraBold" },
  { family: "Screenshot Studio Serif", weight: 800, label: "Studio Serif · ExtraBold" },
  { family: "Screenshot Studio Condensed", weight: 800, label: "Studio Condensed · ExtraBold" },
  { family: "Screenshot Studio Rounded", weight: 800, label: "Studio Rounded · ExtraBold" },
] as const satisfies readonly (FontIdentity & { label: string })[];

export const DEFAULT_TEXT_FONT: FontIdentity = BUILT_IN_FONT_IDENTITIES[0];

const BUILT_IN_WEIGHTS_LIST = [...new Set(BUILT_IN_FONT_IDENTITIES.map((font) => font.family))]
  .map((family) => `"${family}" ${BUILT_IN_FONT_IDENTITIES.filter((font) => font.family === family).map((font) => font.weight).join(", ")}`)
  .join("; ");

/** Suffix for "not registered" errors, so a missing built-in weight does not read as "add a font". */
export function builtInWeightsHint(family: string): string {
  if (!BUILT_IN_FONT_IDENTITIES.some((font) => font.family === family)) return "";
  return `. Built in without font add: ${BUILT_IN_WEIGHTS_LIST}`;
}

/**
 * Scripts the built-in families draw from bundled script faces instead of their primary face. The
 * Latin Extended, Cyrillic, and Greek keys name the Google Fonts subsets of the same name, one file
 * each.
 */
export type BuiltInFallbackScript = "arabic" | "hebrew" | "latin-ext" | "cyrillic" | "cyrillic-ext" | "greek" | "greek-ext" | "greek-cyrillic";

/**
 * CSS `unicode-range` of each bundled script face. The ranges stop at the script's own blocks (plus
 * the Arabic joiners, and the stress accent, numero sign, and hryvnia sign Cyrillic copy uses), so
 * existing Latin and Latin-1 text and Studio Display's own Cyrillic and Greek keep their pixels.
 * The headline cuts share the combining acute with the Greek and Cyrillic face.
 *
 * Latin Extended is the upstream subset's range less U+0131 and U+0152-0153, which Studio Sans's
 * primary face draws; less the combining macron, diaeresis, and vertical line below (U+0304,
 * U+0308, U+0329), which the primary face lacks, so an NFD base and its mark would otherwise count
 * as covered while sitting in different faces; and less the hryvnia sign, which stays on the
 * Cyrillic Extended face that draws it already.
 *
 * The stress accent is U+0301 COMBINING ACUTE ACCENT, which Latin NFD text shares (e + U+0301). No
 * narrower range can keep Cyrillic stress (а + U+0301, which has no precomposed form) on bundled
 * bytes, and none is needed: the browser shapes a base and its marks as one grapheme cluster from a
 * single face, and no non-Latin script range holds a Latin letter, so a Latin cluster never draws
 * from the Cyrillic face. HarfBuzz composes e + U+0301 into the primary face's é, and a Latin base the
 * primary face cannot compose falls back as a whole cluster exactly as it did without this face.
 * Dropping U+0301 would only move Cyrillic stress onto a host fallback font.
 */
export const BUILT_IN_SCRIPT_UNICODE_RANGES: Readonly<Record<BuiltInFallbackScript, string>> = {
  arabic: "U+0600-06FF, U+0750-077F, U+0870-088E, U+0890-0891, U+0897-08E1, U+08E3-08FF, U+200C-200D, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC",
  hebrew: "U+0590-05FF, U+FB1D-FB4F",
  "latin-ext": "U+0100-0130, U+0132-0151, U+0154-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20B3, U+20B5-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF",
  cyrillic: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116",
  "cyrillic-ext": "U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F",
  greek: "U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF",
  "greek-ext": "U+1F00-1FFF",
  "greek-cyrillic": "U+0301, U+0370-052F, U+1C80-1C8A, U+1F00-1FFF, U+20B4, U+2116, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F",
};

export interface BuiltInFontFace {
  family: (typeof BUILT_IN_FONT_IDENTITIES)[number]["family"];
  weight: (typeof BUILT_IN_FONT_IDENTITIES)[number]["weight"];
  /** Versioned file under the renderer's `/fonts/` route (`packages/core/assets/fonts`). */
  file: string;
  format: "truetype" | "woff2";
  /** Set on a script face, which joins its identity's primary face for that script only. */
  script?: BuiltInFallbackScript;
}

const SCRIPT_FILES: Readonly<Record<"arabic" | "hebrew", Readonly<Record<400 | 600 | 800, string>>>> = {
  arabic: {
    400: "screenshot-studio-arabic-regular-v1.woff2",
    600: "screenshot-studio-arabic-semibold-v1.woff2",
    800: "screenshot-studio-arabic-extrabold-v1.woff2",
  },
  hebrew: {
    400: "screenshot-studio-hebrew-regular-v1.woff2",
    600: "screenshot-studio-hebrew-semibold-v1.woff2",
    800: "screenshot-studio-hebrew-extrabold-v1.woff2",
  },
};

/**
 * Studio Sans's primary face is a Latin and Latin-1 cut of Noto Sans, so its Latin Extended, Cyrillic,
 * and Greek come from the matching Noto Sans subsets (same design, units per em, and vertical
 * metrics). Studio Display's Inter Display draws those scripts itself and takes no such face.
 */
const STUDIO_SANS_SCRIPT_FILES: Readonly<Record<"latin-ext" | "cyrillic" | "cyrillic-ext" | "greek" | "greek-ext", string>> = {
  "latin-ext": "screenshot-studio-sans-latin-ext-regular-v1.woff2",
  cyrillic: "screenshot-studio-sans-cyrillic-regular-v1.woff2",
  "cyrillic-ext": "screenshot-studio-sans-cyrillic-ext-regular-v1.woff2",
  greek: "screenshot-studio-sans-greek-regular-v1.woff2",
  "greek-ext": "screenshot-studio-sans-greek-ext-regular-v1.woff2",
};

const HEADLINE_FONTS = [
  { family: "Screenshot Studio Serif", slug: "serif" },
  { family: "Screenshot Studio Condensed", slug: "condensed" },
  { family: "Screenshot Studio Rounded", slug: "rounded" },
] as const;

const PRIMARY_FILES: readonly Omit<BuiltInFontFace, "script">[] = [
  { family: "Screenshot Studio Sans", weight: 400, file: "screenshot-studio-sans-regular-v1.ttf", format: "truetype" },
  { family: "Screenshot Studio Display", weight: 400, file: "screenshot-studio-display-regular-v1.woff2", format: "woff2" },
  { family: "Screenshot Studio Display", weight: 600, file: "screenshot-studio-display-semibold-v1.woff2", format: "woff2" },
  { family: "Screenshot Studio Display", weight: 800, file: "screenshot-studio-display-extrabold-v1.woff2", format: "woff2" },
  ...HEADLINE_FONTS.map(({ family, slug }): BuiltInFontFace => ({
    family, weight: 800, file: `screenshot-studio-${slug}-extrabold-v1.woff2`, format: "woff2",
  })),
];

/**
 * Mirrors built-in-fonts.css in declaration order. Script faces come last so the browser checks
 * them first for characters in range. The headline cuts share Inter Display for Cyrillic and Greek.
 */
export const BUILT_IN_FONT_FACES: readonly BuiltInFontFace[] = [
  ...PRIMARY_FILES,
  ...(["arabic", "hebrew"] as const).flatMap((script) => PRIMARY_FILES.map((face): BuiltInFontFace => ({
    family: face.family,
    weight: face.weight,
    file: SCRIPT_FILES[script][face.weight],
    format: "woff2",
    script,
  }))),
  ...(Object.entries(STUDIO_SANS_SCRIPT_FILES) as [keyof typeof STUDIO_SANS_SCRIPT_FILES, string][]).map(
    ([script, file]): BuiltInFontFace => ({ family: "Screenshot Studio Sans", weight: 400, file, format: "woff2", script }),
  ),
  ...HEADLINE_FONTS.flatMap(({ family, slug }): BuiltInFontFace[] => [
    { family, weight: 800, file: `screenshot-studio-${slug}-latin-ext-extrabold-v1.woff2`, format: "woff2", script: "latin-ext" },
    { family, weight: 800, file: "screenshot-studio-display-extrabold-v1.woff2", format: "woff2", script: "greek-cyrillic" },
  ]),
];

/** Every distinct font file the built-in faces load, in first-use order. */
export const BUILT_IN_FONT_FILES: readonly string[] = [...new Set(BUILT_IN_FONT_FACES.map((face) => face.file))];

/**
 * Text that touches every face of a built-in identity. `FontFaceSet.load` fetches only the faces
 * whose `unicode-range` meets its text, so render readiness loads with this sample.
 */
export const BUILT_IN_FONT_LOAD_SAMPLE = "A\u0627\u05D0\u0142\u0416\u0492\u03A9\u1F00";

const builtInFontKeys = new Set<string>(BUILT_IN_FONT_IDENTITIES.map(fontIdentityKey));

export function isBuiltInFontIdentity(identity: FontIdentity): boolean {
  return builtInFontKeys.has(fontIdentityKey(identity));
}

/** Prefer the project's first custom font while keeping empty projects immediately authorable. */
export function preferredAuthoringFont(fonts: readonly FontIdentity[]): FontIdentity {
  return fonts[0] ?? DEFAULT_TEXT_FONT;
}
