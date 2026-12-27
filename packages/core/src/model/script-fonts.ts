// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { isBuiltInFontIdentity } from "./built-in-fonts.js";
import { elementLeaves, mapElementLeaves } from "./element-tree.js";
import type { Element, FontAsset, Project } from "./schema.js";

/**
 * CJK is not bundled: one Noto Sans CJK weight is several megabytes, more than the whole CLI
 * package budget. A project registers the locale's font through the ordinary font flow instead
 * (`screenshots font add --google <family>`), and that font then replaces the built-in families in
 * the locale's text. Simplified and Traditional Chinese, Japanese, and Korean draw different glyph
 * shapes for the same code points, so the choice follows the locale's script, not its characters.
 */
const SCRIPT_FONT_FAMILIES = {
  Hans: { family: "Noto Sans SC", label: "Simplified Chinese" },
  Hant: { family: "Noto Sans TC", label: "Traditional Chinese" },
  HantHK: { family: "Noto Sans HK", label: "Traditional Chinese (Hong Kong)" },
  Jpan: { family: "Noto Sans JP", label: "Japanese" },
  Kore: { family: "Noto Sans KR", label: "Korean" },
} as const;

export interface ScriptFontRecommendation {
  /** Google Fonts family that `screenshots font add --google` registers. */
  family: string;
  /** Script of the locale the family is drawn for. */
  label: string;
}

/** The registered-font recommendation for a CJK locale, or undefined when the built-ins cover it. */
export function recommendedScriptFont(locale: string): ScriptFontRecommendation | undefined {
  let maximized: Intl.Locale;
  try {
    maximized = new Intl.Locale(locale).maximize();
  } catch {
    return undefined;
  }
  switch (maximized.script) {
    case "Hans":
      return SCRIPT_FONT_FAMILIES.Hans;
    case "Hant":
      return maximized.region === "HK" ? SCRIPT_FONT_FAMILIES.HantHK : SCRIPT_FONT_FAMILIES.Hant;
    case "Jpan":
      return SCRIPT_FONT_FAMILIES.Jpan;
    case "Kore":
      return SCRIPT_FONT_FAMILIES.Kore;
    default:
      return undefined;
  }
}

/** Closest registered weight; a tie goes to the heavier cut so headlines keep their emphasis. */
export function nearestFontWeight(weights: readonly number[], target: number): number | undefined {
  let best: number | undefined;
  for (const weight of weights) {
    if (best === undefined) best = weight;
    const distance = Math.abs(weight - target);
    const bestDistance = Math.abs(best - target);
    if (distance < bestDistance || (distance === bestDistance && weight > best)) best = weight;
  }
  return best;
}

/**
 * Move text set in a built-in family to a registered `family`, at the registered weight closest to
 * each layer's weight. Text in project fonts is left alone. Throws when `family` is not registered.
 */
export function retargetBuiltInText(elements: readonly Element[], fonts: readonly FontAsset[], family: string): Element[] {
  const weights = fonts.filter((font) => font.family === family).map((font) => font.weight);
  if (weights.length === 0) throw new Error(`Font "${family}" is not registered in the project`);
  return elements.map((element) => mapElementLeaves(element, (leaf) => {
    if (leaf.type !== "text" || !isBuiltInFontIdentity({ family: leaf.fontFamily, weight: leaf.weight })) return leaf;
    return { ...leaf, fontFamily: family, weight: nearestFontWeight(weights, leaf.weight)! };
  }));
}

/**
 * Built-in text materialized into `locale` uses the locale's recommended script font when the
 * project registers it, so a styled pack added to a Japanese locale sets type in Noto Sans JP.
 */
export function localizeBuiltInText(elements: readonly Element[], fonts: readonly FontAsset[], locale: string): Element[] {
  const recommendation = recommendedScriptFont(locale);
  if (!recommendation || !fonts.some((font) => font.family === recommendation.family)) return [...elements];
  return retargetBuiltInText(elements, fonts, recommendation.family);
}


/**
 * Set every built-in-family text layer in `locale`, across all layouts and sizes, in a registered
 * `family`. Returns the project unchanged (same object) when nothing needed to move.
 */
export function applyFontToLocale(
  project: Project,
  family: string,
  locale: string,
): { project: Project; changed: number } {
  if (!project.fonts.some((font) => font.family === family)) {
    throw new Error(`Font "${family}" is not registered in the project; add it with screenshots font add first`);
  }
  if (!project.layouts.some((layout) => layout.screens.some((screen) => screen.locale === locale))) {
    throw new Error(`No screen uses locale "${locale}"`);
  }
  let changed = 0;
  const layouts = project.layouts.map((layout) => {
    let layoutChanged = false;
    const screens = layout.screens.map((screen) => {
      if (screen.locale !== locale) return screen;
      const elements = retargetBuiltInText(screen.elements, project.fonts, family);
      const before = screen.elements.flatMap(elementLeaves);
      const moved = elements.flatMap(elementLeaves).filter((leaf, index) => leaf !== before[index]).length;
      if (moved === 0) return screen;
      changed += moved;
      layoutChanged = true;
      return { ...screen, elements };
    });
    return layoutChanged ? { ...layout, screens } : layout;
  });
  return changed === 0 ? { project, changed } : { project: { ...project, layouts }, changed };
}
