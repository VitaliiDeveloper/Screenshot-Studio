// SPDX-License-Identifier: Apache-2.0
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
] as const satisfies readonly (FontIdentity & { label: string })[];

export const DEFAULT_TEXT_FONT: FontIdentity = BUILT_IN_FONT_IDENTITIES[0];

/** Scripts the built-in families draw from bundled script faces instead of their primary face. */
export type BuiltInFallbackScript = "arabic" | "hebrew";

/**
 * CSS `unicode-range` of each bundled script face. The ranges stop at the script's own blocks (plus
 * the Arabic joiners), so no character a primary face already draws moves to a script face and
 * Latin, Cyrillic, and Greek text keeps its exact pixels.
 */
export const BUILT_IN_SCRIPT_UNICODE_RANGES: Readonly<Record<BuiltInFallbackScript, string>> = {
  arabic: "U+0600-06FF, U+0750-077F, U+0870-088E, U+0890-0891, U+0897-08E1, U+08E3-08FF, U+200C-200D, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC",
  hebrew: "U+0590-05FF, U+FB1D-FB4F",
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

const SCRIPT_FILES: Readonly<Record<BuiltInFallbackScript, Readonly<Record<400 | 600 | 800, string>>>> = {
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

const PRIMARY_FILES: readonly Omit<BuiltInFontFace, "script">[] = [
  { family: "Screenshot Studio Sans", weight: 400, file: "screenshot-studio-sans-regular-v1.ttf", format: "truetype" },
  { family: "Screenshot Studio Display", weight: 400, file: "screenshot-studio-display-regular-v1.woff2", format: "woff2" },
  { family: "Screenshot Studio Display", weight: 600, file: "screenshot-studio-display-semibold-v1.woff2", format: "woff2" },
  { family: "Screenshot Studio Display", weight: 800, file: "screenshot-studio-display-extrabold-v1.woff2", format: "woff2" },
];

/**
 * Every @font-face rule `built-in-fonts.css` declares, in declaration order. Each built-in identity
 * is one primary face plus one Arabic and one Hebrew face of the same weight; the script faces come
 * last so the browser checks them first for the characters in their range.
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
];

/** Every distinct font file the built-in faces load, in first-use order. */
export const BUILT_IN_FONT_FILES: readonly string[] = [...new Set(BUILT_IN_FONT_FACES.map((face) => face.file))];

/**
 * Text that touches every face of a built-in identity. `FontFaceSet.load` fetches only the faces
 * whose `unicode-range` meets its text, so render readiness loads with this sample.
 */
export const BUILT_IN_FONT_LOAD_SAMPLE = "A\u0627\u05D0";

const builtInFontKeys = new Set<string>(BUILT_IN_FONT_IDENTITIES.map(fontIdentityKey));

export function isBuiltInFontIdentity(identity: FontIdentity): boolean {
  return builtInFontKeys.has(fontIdentityKey(identity));
}

/** Prefer the project's first custom font while keeping empty projects immediately authorable. */
export function preferredAuthoringFont(fonts: readonly FontIdentity[]): FontIdentity {
  return fonts[0] ?? DEFAULT_TEXT_FONT;
}
