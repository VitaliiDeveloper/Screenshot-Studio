// SPDX-License-Identifier: Apache-2.0
import {
  BUILT_IN_FONT_IDENTITIES,
  elementLeaves,
  getLayout,
  layoutLocales,
  localeCounterpartScreen,
  missingLocaleScreens,
  nativeCroppedSize,
  nativePlacements,
  recommendedScriptFont,
  rectsOverlap,
  sameScreenGroup,
  scriptLabels,
  slotCounterpart,
  uncoveredBuiltInCharacters,
  type DesignLayout,
  type LeafElement,
  type Project,
  type Screen,
  type TextElement,
} from "@screenshot-studio/core/model";
import { fragmentPlacementReasons, type FragmentPlacementReason } from "./fragment-placement.js";

export type IssueLevel = "blocker" | "warning";

export type ProjectIssue =
  | {
    kind: "missing-locale-screen";
    id: string;
    level: "blocker";
    layoutId: string;
    /** Locale that lacks the screen. */
    locale: string;
    sourceLocale: string;
    sourceScreenId: string;
    allSizes: boolean;
  }
  | {
    kind: "missing-image";
    id: string;
    level: "blocker";
    layoutId: string;
    screenId: string;
    /** The screenshot, image, or device-frame layer; null for the screen background. */
    elementId: string | null;
    assetUrl: string;
  }
  | {
    kind: "text-overflow";
    id: string;
    level: "warning";
    layoutId: string;
    screenId: string;
    elementId: string;
  }
  | {
    kind: "unequal-connected-artboard";
    id: string;
    level: "warning";
    layoutId: string;
    screenId: string;
    elementId: null;
    /** The strip's first screen, which the rest of the strip is compared with. */
    stripArtboard: { width: number; height: number };
  }
  | {
    kind: "empty-variant";
    id: string;
    level: "warning";
    layoutId: string;
    screenId: string;
    elementId: null;
    /** The primary screen of the slot, which does have visible layers. */
    rootScreenId: string;
  }
  | {
    kind: "missing-glyphs";
    id: string;
    level: "warning";
    layoutId: string;
    screenId: string;
    elementId: string;
    /** The built-in identity the text layer is set in. */
    fontFamily: string;
    weight: number;
    /** Distinct characters the built-in font cannot draw, at most `MISSING_GLYPH_SAMPLE_SIZE`. */
    characters: string[];
    /** How many distinct characters are missing in all. */
    missingCount: number;
    /** Script names of the missing characters, such as "CJK ideographs" or "emoji". */
    scripts: string[];
    /** Google Fonts family to register for the screen's locale, when its script has one. */
    recommendedFamily: string | null;
    /** Whether the project already registers `recommendedFamily`, at any weight. */
    recommendedFamilyRegistered: boolean;
  }
  | {
    kind: "missing-highlights";
    id: string;
    level: "warning";
    layoutId: string;
    screenId: string;
    elementId: string;
    /** The counterpart that has highlights: the base-locale layer first, else the primary size's. */
    relation: "base-locale" | "primary-size";
    counterpartScreenId: string;
    counterpartElementId: string;
    counterpartLocale: string;
    counterpartHighlights: number;
  }
  | {
    kind: "native-placement";
    id: string;
    level: "blocker";
    layoutId: string;
    screenId: string;
    elementId: string;
    /** Every reason the export check would reject this 1:1 screenshot. */
    reasons: NativePlacementReason[];
  }
  | {
    kind: "fragment-placement";
    id: string;
    level: "blocker";
    layoutId: string;
    screenId: string;
    elementId: string;
    /** Why the shared renderer cannot place this text layer's highlights exactly. */
    reasons: FragmentPlacementReason[];
  };

export type NativePlacementReason =
  | "export-scale"
  | "fractional-position"
  | "transform"
  | "effect"
  | "insets-exceed-image"
  | "size-mismatch"
  | "off-artboard"
  | "covered";

const NATIVE_REASON_TEXT: Record<NativePlacementReason, string> = {
  "export-scale": "the artboard is not at the export size, so export would scale it",
  "fractional-position": "its position is not on whole pixels",
  transform: "it or its group is rotated or semi-transparent",
  effect: "it has a corner radius or blur",
  "insets-exceed-image": "its crop insets remove the whole image",
  "size-mismatch": "its box differs from the cropped screenshot size",
  "off-artboard": "it is not entirely on the artboard",
  covered: "another layer is drawn over it",
};

/** One sentence for a native-placement issue, shared by the editor and `screenshots check`. */
export function nativePlacementMessage(reasons: readonly NativePlacementReason[]): string {
  return `1:1 screenshot cannot be exported pixel-exact: ${reasons.map((reason) => NATIVE_REASON_TEXT[reason]).join("; ")}`;
}

export const MISSING_GLYPH_SAMPLE_SIZE = 8;

/**
 * One sentence for a missing-glyphs issue, shared by the editor and `screenshots check`. Missing
 * glyphs fall back to whatever font the host has, so editor and export can differ by machine.
 */
export function missingGlyphsMessage(issue: Extract<ProjectIssue, { kind: "missing-glyphs" }>): string {
  const label = BUILT_IN_FONT_IDENTITIES.find((identity) => (
    identity.family === issue.fontFamily && identity.weight === issue.weight
  ))?.label ?? `"${issue.fontFamily}" ${issue.weight}`;
  const more = issue.missingCount > issue.characters.length ? ` and ${issue.missingCount - issue.characters.length} more` : "";
  const fix = !issue.recommendedFamily
    ? "set this text in a registered font that covers them"
    : issue.recommendedFamilyRegistered
      ? `set this text in ${issue.recommendedFamily}`
      : `register ${issue.recommendedFamily} for this locale`;
  return `${label} has no glyphs for "${issue.characters.join("")}"${more} (${issue.scripts.join(", ")}), which would render in a machine-dependent system font; ${fix}`;
}

/** One sentence for a missing-highlights issue, shared by the editor and `screenshots check`. */
export function missingHighlightsMessage(issue: Extract<ProjectIssue, { kind: "missing-highlights" }>): string {
  const count = `${issue.counterpartHighlights} ${issue.counterpartHighlights === 1 ? "highlight" : "highlights"}`;
  return issue.relation === "base-locale"
    ? `Text has no highlights, but the ${issue.counterpartLocale} text it pairs with has ${count}`
    : `Text has no highlights, but the same layer on the primary size has ${count}`;
}

export interface IssueChecks {
  /**
   * Shared-renderer text measurement (`textOverflows` from the engine). Omit it until project fonts
   * have settled so fallback-font metrics never produce overflow issues.
   */
  textOverflows?: (element: TextElement, screen: Screen) => boolean;
  /**
   * Whether a project image failed to load from the project folder (the host's image cache).
   * Omit it until the cache has loaded so images still in flight never report as missing.
   */
  imageMissing?: (assetUrl: string) => boolean;
  /** Decoded pixel size of a project image; omit or return undefined until it is known. */
  imageSize?: (assetUrl: string) => { width: number; height: number } | undefined;
  /** Export pixel ratio of a screen (`exportPixelRatio`); omit or return undefined when unknown. */
  exportScale?: (screen: Screen) => number | undefined;
}

function nativePlacementReasons(screen: Screen, checks: IssueChecks) {
  const scale = checks.exportScale?.(screen);
  return nativePlacements(screen).flatMap((placement) => {
    const { element } = placement;
    const reasons: NativePlacementReason[] = [];
    if (scale !== undefined && Math.abs(scale - 1) > 1e-9) reasons.push("export-scale");
    if (!Number.isInteger(placement.x) || !Number.isInteger(placement.y)) reasons.push("fractional-position");
    if (placement.rotations.some((rotation) => rotation % 360 !== 0)
      || placement.opacities.some((opacity) => opacity !== 1)) reasons.push("transform");
    if (element.cornerRadius > 0 || (element.blur ?? 0) > 0) reasons.push("effect");
    const image = checks.imageSize?.(element.assetUrl);
    if (image) {
      const cropped = nativeCroppedSize(image, element.nativeInsets);
      if (cropped.width === 0 || cropped.height === 0) reasons.push("insets-exceed-image");
      else if (cropped.width !== element.width || cropped.height !== element.height) reasons.push("size-mismatch");
    }
    const box = { x: placement.x, y: placement.y, width: element.width, height: element.height };
    if (box.x < 0 || box.y < 0 || box.x + box.width > screen.artboard.width
      || box.y + box.height > screen.artboard.height) reasons.push("off-artboard");
    if (placement.above.some((rect) => rectsOverlap(box, rect))) reasons.push("covered");
    return reasons.length > 0 ? [{ elementId: element.id, reasons }] : [];
  });
}

/**
 * Visible text layers whose highlights the renderer cannot place exactly, with the reasons. Issues
 * report them, and export refuses them (`validateBundleFragments`).
 */
export function screenFragmentPlacements(
  screen: Screen,
): Array<{ elementId: string; reasons: FragmentPlacementReason[] }> {
  return visibleLeaves(screen).flatMap((leaf) => {
    if (leaf.type !== "text" || !leaf.fragments) return [];
    const reasons = fragmentPlacementReasons(leaf.content, screen.direction, leaf.fragments);
    return reasons.length > 0 ? [{ elementId: leaf.id, reasons }] : [];
  });
}

/**
 * Visible, non-empty text layers without highlights whose base-locale counterpart, or else whose
 * primary-size counterpart, has some: an import or edit dropped them, or they were never added
 * there. Pairing is the copy exchange's (`localeCounterpartScreen`, then `slotCounterpart`), so
 * the layer an import or `element text --markup` would write is the one reported.
 */
function missingHighlights(layout: DesignLayout): Array<Omit<Extract<ProjectIssue, { kind: "missing-highlights" }>, "kind" | "id" | "level" | "layoutId">> {
  const [baseLocale, ...locales] = layoutLocales(layout);
  const baseScreenOf = new Map<string, Screen>();
  for (const base of layout.screens.filter((screen) => screen.locale === baseLocale)) {
    for (const locale of locales) {
      const target = localeCounterpartScreen(layout, base, locale);
      if (target) baseScreenOf.set(target.id, base);
    }
  }
  return layout.screens.flatMap((screen) => {
    const root = screen.variantOf ? layout.screens.find((candidate) => candidate.id === screen.variantOf) : undefined;
    const others = [["base-locale", baseScreenOf.get(screen.id)], ["primary-size", root]] as const;
    return visibleLeaves(screen).flatMap((leaf) => {
      if (leaf.type !== "text" || leaf.fragments || leaf.content.trim() === "") return [];
      for (const [relation, other] of others) {
        if (!other) continue;
        const counterpart = slotCounterpart(screen, leaf.id, other);
        if (counterpart?.type === "text" && counterpart.fragments) {
          return [{
            screenId: screen.id,
            elementId: leaf.id,
            relation,
            counterpartScreenId: other.id,
            counterpartElementId: counterpart.id,
            counterpartLocale: other.locale,
            counterpartHighlights: counterpart.fragments.length,
          }];
        }
      }
      return [];
    });
  });
}

/** Leaves the renderer draws: a hidden group or layer hides everything under it. */
export function visibleLeaves(screen: Screen): LeafElement[] {
  return screen.elements
    .filter((element) => element.visible)
    .flatMap(elementLeaves)
    .filter((leaf) => leaf.visible);
}

/**
 * The single validation source for Issues and Export: issues are derived from the project on
 * demand and never persisted. Blockers come first; each kind keeps the layout's screen order.
 */
export function collectLayoutIssues(
  project: Project,
  layoutId: string,
  checks: IssueChecks = {},
): ProjectIssue[] {
  const layout = getLayout(project, layoutId);
  const missing = missingLocaleScreens(layout).map((entry): ProjectIssue => ({
    kind: "missing-locale-screen",
    id: `missing-locale-screen:${entry.locale}:${entry.sourceScreenId}`,
    level: "blocker",
    layoutId: layout.id,
    ...entry,
  }));
  const imageMissing = checks.imageMissing;
  const missingImages = imageMissing
    ? layout.screens.flatMap((screen) => [
      ...(screen.background.type === "image" ? [{ elementId: null, assetUrl: screen.background.assetUrl }] : []),
      ...visibleLeaves(screen).flatMap((leaf) =>
        (leaf.type === "screenshot" || leaf.type === "image" || leaf.type === "device-frame") && leaf.assetUrl
          ? [{ elementId: leaf.id, assetUrl: leaf.assetUrl }]
          : []
      ),
    ]
      .filter(({ assetUrl }) => imageMissing(assetUrl))
      .map(({ elementId, assetUrl }): ProjectIssue => ({
        kind: "missing-image",
        id: `missing-image:${screen.id}:${elementId ?? "background"}`,
        level: "blocker",
        layoutId: layout.id,
        screenId: screen.id,
        elementId,
        assetUrl,
      })))
    : [];
  const textOverflows = checks.textOverflows;
  const overflows = textOverflows
    ? layout.screens.flatMap((screen) => visibleLeaves(screen)
      .filter((leaf): leaf is TextElement => leaf.type === "text" && textOverflows(leaf, screen))
      .map((leaf): ProjectIssue => ({
        kind: "text-overflow",
        id: `text-overflow:${screen.id}:${leaf.id}`,
        level: "warning",
        layoutId: layout.id,
        screenId: screen.id,
        elementId: leaf.id,
      })))
    : [];
  // Only built-in families are checked: core cannot read a project font file's character map.
  const missingGlyphs = layout.screens.flatMap((screen) => visibleLeaves(screen)
    .flatMap((leaf): ProjectIssue[] => {
      if (leaf.type !== "text") return [];
      const identity = { family: leaf.fontFamily, weight: leaf.weight };
      const missing = uncoveredBuiltInCharacters(identity, leaf.content);
      if (missing.length === 0) return [];
      const recommendedFamily = recommendedScriptFont(screen.locale)?.family ?? null;
      return [{
        kind: "missing-glyphs",
        id: `missing-glyphs:${screen.id}:${leaf.id}`,
        level: "warning",
        layoutId: layout.id,
        screenId: screen.id,
        elementId: leaf.id,
        fontFamily: leaf.fontFamily,
        weight: leaf.weight,
        characters: missing.slice(0, MISSING_GLYPH_SAMPLE_SIZE),
        missingCount: missing.length,
        scripts: scriptLabels(missing),
        recommendedFamily,
        recommendedFamilyRegistered: recommendedFamily !== null
          && project.fonts.some((font) => font.family === recommendedFamily),
      }];
    }));
  const highlightGaps = missingHighlights(layout).map((gap): ProjectIssue => ({
    kind: "missing-highlights",
    id: `missing-highlights:${gap.screenId}:${gap.elementId}`,
    level: "warning",
    layoutId: layout.id,
    ...gap,
  }));
  const unequalArtboards = layout.mode === "connected"
    ? layout.screens.flatMap((screen): ProjectIssue[] => {
      const { artboard } = layout.screens.find((candidate) => sameScreenGroup(candidate, screen))!;
      return artboard.width === screen.artboard.width && artboard.height === screen.artboard.height
        ? []
        : [{
          kind: "unequal-connected-artboard",
          id: `unequal-connected-artboard:${screen.id}`,
          level: "warning",
          layoutId: layout.id,
          screenId: screen.id,
          elementId: null,
          stripArtboard: artboard,
        }];
    })
    : [];
  // A slot that is blank on every size can be intentional, so only a difference from the root counts.
  const emptyVariants = layout.screens.flatMap((screen): ProjectIssue[] => {
    if (!screen.variantOf || visibleLeaves(screen).length > 0) return [];
    const root = layout.screens.find((candidate) => candidate.id === screen.variantOf);
    return root && visibleLeaves(root).length > 0
      ? [{
        kind: "empty-variant",
        id: `empty-variant:${screen.id}`,
        level: "warning",
        layoutId: layout.id,
        screenId: screen.id,
        elementId: null,
        rootScreenId: root.id,
      }]
      : [];
  });
  const nativeIssues = layout.screens.flatMap((screen) => nativePlacementReasons(screen, checks)
    .map(({ elementId, reasons }): ProjectIssue => ({
      kind: "native-placement",
      id: `native-placement:${screen.id}:${elementId}`,
      level: "blocker",
      layoutId: layout.id,
      screenId: screen.id,
      elementId,
      reasons,
    })));
  const fragmentIssues = layout.screens.flatMap((screen) => screenFragmentPlacements(screen)
    .map(({ elementId, reasons }): ProjectIssue => ({
      kind: "fragment-placement",
      id: `fragment-placement:${screen.id}:${elementId}`,
      level: "blocker",
      layoutId: layout.id,
      screenId: screen.id,
      elementId,
      reasons,
    })));
  return [...missing, ...missingImages, ...nativeIssues, ...fragmentIssues, ...overflows, ...missingGlyphs, ...highlightGaps, ...unequalArtboards, ...emptyVariants];
}
