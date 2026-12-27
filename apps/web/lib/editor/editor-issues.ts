// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import {
  BUILT_IN_FONT_IDENTITIES,
  elementLeaves,
  getLayout,
  layoutLocales,
  nearestFontWeight,
  slotCounterpart,
  slotScreens,
  type LeafElement,
  type Project,
  type Screen,
  type FontIdentity,
  type TextElement,
  uncoveredBuiltInCharacters,
} from "@screenshot-studio/core/model";
import {
  DEFAULT_STORE_SPECS,
  type StoreSpecs,
} from "@screenshot-studio/core/export";
import type { ImageCache } from "@screenshot-studio/core/assets";
import {
  collectLayoutIssues,
  fragmentPlacementMessage,
  missingGlyphsMessage,
  missingHighlightsMessage,
  nativePlacementMessage,
  visibleLeaves,
  type ProjectIssue,
} from "@screenshot-studio/core/validation";
import {
  conciseStoreTargetLabel,
  distinctSizeLabels,
  outputFamilyEditorLabel,
  screenStoreTarget,
  storeTargetDeviceCopy,
} from "./store-target-labels.js";
import { elementLabel } from "@web/lib/panel-helpers.js";

export interface IssueCounts {
  blockers: number;
  warnings: number;
}

export function countIssues(issues: readonly ProjectIssue[]): IssueCounts {
  const blockers = issues.filter((issue) => issue.level === "blocker").length;
  return { blockers, warnings: issues.length - blockers };
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** "2 blockers · 1 warning", or "No issues". */
export function issueSummary({ blockers, warnings }: IssueCounts): string {
  const parts = [
    ...(blockers > 0 ? [plural(blockers, "blocker")] : []),
    ...(warnings > 0 ? [plural(warnings, "warning")] : []),
  ];
  return parts.length > 0 ? parts.join(" · ") : "No issues";
}

/** A screen's exact size, e.g. `6.9"`; null when the store specs no longer list it. */
export function screenTargetLabel(screen: Screen, specs: StoreSpecs): string | null {
  const target = screenStoreTarget(screen, specs);
  return target ? conciseStoreTargetLabel(target, screen.platform, screen.device, specs) : null;
}

export function screenSizeLabel(screen: Screen, specs: StoreSpecs = DEFAULT_STORE_SPECS): string {
  const family = outputFamilyEditorLabel(screen.platform, screen.device, specs);
  const target = screenTargetLabel(screen, specs);
  return target ? `${family} ${target}` : family;
}

function findLeaf(
  project: Project,
  layoutId: string,
  screenId: string,
  elementId: string,
): { screen: Screen; element: LeafElement | undefined } | null {
  const screen = getLayout(project, layoutId).screens.find((candidate) => candidate.id === screenId);
  return screen
    ? { screen, element: screen.elements.flatMap(elementLeaves).find((candidate) => candidate.id === elementId) }
    : null;
}

/** The screen and text layer a text-overflow issue points at, or null once either is gone. */
export function overflowTarget(
  project: Project,
  issue: Extract<ProjectIssue, { kind: "text-overflow" }>,
): { screen: Screen; element: TextElement } | null {
  const found = findLeaf(project, issue.layoutId, issue.screenId, issue.elementId);
  return found?.element?.type === "text" ? { screen: found.screen, element: found.element } : null;
}

export type MissingImageLayer = Extract<LeafElement, { type: "screenshot" | "image" | "device-frame" }>;

/**
 * The screen and media layer a missing-image issue points at (null element: the background), or
 * null once either is gone.
 */
export function missingImageTarget(
  project: Project,
  issue: Extract<ProjectIssue, { kind: "missing-image" }>,
): { screen: Screen; element: MissingImageLayer | null } | null {
  if (issue.elementId === null) {
    const screen = getLayout(project, issue.layoutId).screens.find((candidate) => candidate.id === issue.screenId);
    return screen ? { screen, element: null } : null;
  }
  const found = findLeaf(project, issue.layoutId, issue.screenId, issue.elementId);
  const element = found?.element;
  return element && (element.type === "screenshot" || element.type === "image" || element.type === "device-frame")
    ? { screen: found.screen, element }
    : null;
}

/** The font a missing-glyphs Fix sets on its text layer, and the button that offers it. */
export interface MissingGlyphsFix extends FontIdentity {
  /** Button label, e.g. `Use Noto Sans JP` or `Use Studio Display · Regular`. */
  label: string;
}

/**
 * The font that fixes a missing-glyphs issue, read from the live layer, or null when none applies
 * and Go to is the only action. The locale's recommended script font wins when the project already
 * registers it, at the registered weight closest to the layer's (as `screenshots font apply` picks
 * it). Otherwise a bundled built-in identity that draws every character of the text, for example
 * Studio Display for Polish or Czech set in Studio Sans, at the closest weight. Fonts are never registered
 * here: core cannot read a project font's character map, and registering the CJK font is the
 * explicit Fonts action.
 */
export function missingGlyphsFix(
  project: Project,
  issue: Extract<ProjectIssue, { kind: "missing-glyphs" }>,
): MissingGlyphsFix | null {
  const found = findLeaf(project, issue.layoutId, issue.screenId, issue.elementId);
  const element = found?.element;
  if (element?.type !== "text") return null;
  const current = { family: element.fontFamily, weight: element.weight };
  // The layer may have changed since the issue was derived; only a still-missing glyph is fixed.
  if (uncoveredBuiltInCharacters(current, element.content).length === 0) return null;
  const recommended = issue.recommendedFamily;
  const registeredWeights = recommended
    ? project.fonts.filter((font) => font.family === recommended).map((font) => font.weight)
    : [];
  const registeredWeight = nearestFontWeight(registeredWeights, element.weight);
  if (recommended && registeredWeight !== undefined) {
    return { family: recommended, weight: registeredWeight, label: `Use ${recommended}` };
  }
  // Built-ins differ in coverage (Studio Display draws Vietnamese, Studio Sans does not).
  const covering = BUILT_IN_FONT_IDENTITIES.filter((identity) =>
    uncoveredBuiltInCharacters(identity, element.content).length === 0
  );
  const weight = nearestFontWeight(covering.map((identity) => identity.weight), element.weight);
  if (weight === undefined) return null;
  // Several families can share the closest weight; the layer's own family wins, then catalog order.
  const atWeight = covering.filter((identity) => identity.weight === weight);
  const identity = atWeight.find((candidate) => candidate.family === element.fontFamily) ?? atWeight[0]!;
  return { family: identity.family, weight: identity.weight, label: `Use ${identity.label}` };
}

/** "A", "A and B", or "A, B, and C". */
function listLabels(labels: readonly string[]): string {
  if (labels.length <= 2) return labels.join(" and ");
  return `${labels.slice(0, -1).join(", ")}, and ${labels.at(-1)}`;
}

/**
 * The Issues footer: one sentence per kind of one-click Fix the list offers, naming each font Fix
 * by its button label; null when the list offers neither Fit text nor a font Fix.
 */
export function issuesFooterNote(project: Project, issues: readonly ProjectIssue[]): string | null {
  const notes: string[] = [];
  if (issues.some((issue) => issue.kind === "text-overflow" && overflowTarget(project, issue))) {
    notes.push("Fit text sets the largest size that fits, on this screen only.");
  }
  const fontLabels = [...new Set(issues.flatMap((issue) => {
    const label = issue.kind === "missing-glyphs" ? missingGlyphsFix(project, issue)?.label : undefined;
    return label ? [label] : [];
  }))];
  if (fontLabels.length === 1) {
    notes.push(`${fontLabels[0]} sets the text layer in a font that draws all of its characters, on this screen only.`);
  } else if (fontLabels.length > 1) {
    notes.push(`${listLabels(fontLabels)} each set a text layer in a font that draws all of its characters, on this screen only.`);
  }
  return notes.length > 0 ? notes.join(" ") : null;
}

/** Project-folder images that visible layers of any layout still reference but failed to load. */
export function missingProjectImages(project: Project, images: ImageCache): string[] {
  const imageMissing = (assetUrl: string) => !images.has(assetUrl);
  return [...new Set(project.layouts.flatMap((layout) => collectLayoutIssues(project, layout.id, { imageMissing })
    .flatMap((issue) => issue.kind === "missing-image" ? [issue.assetUrl] : [])))];
}

export interface IssueRowCopy {
  title: string;
  detail: string;
  /** Null when no one-click fix exists; Go to is the only action. */
  fixLabel: string | null;
}

/** Row copy for the Issues list; null when the issue no longer resolves in the project. */
export function issueRowCopy(
  project: Project,
  issue: ProjectIssue,
  specs: StoreSpecs = DEFAULT_STORE_SPECS,
): IssueRowCopy | null {
  const layout = getLayout(project, issue.layoutId);
  if (issue.kind === "missing-locale-screen") {
    const source = layout.screens.find((screen) => screen.id === issue.sourceScreenId);
    if (!source) return null;
    const scope = issue.allSizes
      ? `${outputFamilyEditorLabel(source.platform, source.device, specs)}, all sizes`
      : screenSizeLabel(source, specs);
    return {
      title: `Screen missing in locale ${issue.locale}`,
      detail: `${source.name} · ${scope}`,
      fixLabel: `Create from ${issue.sourceLocale}`,
    };
  }
  const multipleLocales = layoutLocales(layout).length > 1;
  if (issue.kind === "missing-image") {
    const target = missingImageTarget(project, issue);
    if (!target) return null;
    return {
      title: "Image missing from the project folder",
      detail: [
        issue.assetUrl,
        target.element ? elementLabel(target.element) : "Background",
        target.screen.name,
        screenSizeLabel(target.screen, specs),
        ...(multipleLocales ? [target.screen.locale] : []),
      ].join(" · "),
      fixLabel: "Replace",
    };
  }
  if (issue.kind === "unequal-connected-artboard") {
    const screen = layout.screens.find((candidate) => candidate.id === issue.screenId);
    if (!screen) return null;
    return {
      title: "Screen size differs from its connected strip",
      detail: [
        screen.name,
        `${screen.artboard.width}×${screen.artboard.height}, strip ${issue.stripArtboard.width}×${issue.stripArtboard.height}`,
        screenSizeLabel(screen, specs),
        ...(multipleLocales ? [screen.locale] : []),
      ].join(" · "),
      fixLabel: "Match strip",
    };
  }
  if (issue.kind === "empty-variant") {
    const screen = layout.screens.find((candidate) => candidate.id === issue.screenId);
    if (!screen) return null;
    return {
      title: "Screen has no visible layers on this size",
      detail: [
        screen.name,
        screenSizeLabel(screen, specs),
        ...(multipleLocales ? [screen.locale] : []),
      ].join(" · "),
      fixLabel: null,
    };
  }
  if (issue.kind === "native-placement") {
    const found = findLeaf(project, issue.layoutId, issue.screenId, issue.elementId);
    if (!found?.element) return null;
    return {
      title: nativePlacementMessage(issue.reasons),
      detail: [
        elementLabel(found.element),
        found.screen.name,
        screenSizeLabel(found.screen, specs),
        ...(multipleLocales ? [found.screen.locale] : []),
      ].join(" · "),
      fixLabel: null,
    };
  }
  if (issue.kind === "fragment-placement") {
    const found = findLeaf(project, issue.layoutId, issue.screenId, issue.elementId);
    if (!found?.element) return null;
    return {
      title: fragmentPlacementMessage(issue.reasons),
      detail: [
        elementLabel(found.element),
        found.screen.name,
        screenSizeLabel(found.screen, specs),
        ...(multipleLocales ? [found.screen.locale] : []),
      ].join(" · "),
      fixLabel: null,
    };
  }
  if (issue.kind === "missing-highlights") {
    const found = findLeaf(project, issue.layoutId, issue.screenId, issue.elementId);
    if (!found?.element) return null;
    return {
      title: missingHighlightsMessage(issue),
      detail: [
        elementLabel(found.element),
        found.screen.name,
        screenSizeLabel(found.screen, specs),
        ...(multipleLocales ? [found.screen.locale] : []),
      ].join(" · "),
      fixLabel: null,
    };
  }
  if (issue.kind === "missing-glyphs") {
    const found = findLeaf(project, issue.layoutId, issue.screenId, issue.elementId);
    if (!found?.element) return null;
    return {
      title: missingGlyphsMessage(issue),
      detail: [
        elementLabel(found.element),
        found.screen.name,
        screenSizeLabel(found.screen, specs),
        ...(multipleLocales ? [found.screen.locale] : []),
      ].join(" · "),
      fixLabel: missingGlyphsFix(project, issue)?.label ?? null,
    };
  }
  const target = overflowTarget(project, issue);
  if (!target) return null;
  const { screen, element } = target;
  return {
    title: "Text overflows its layer box",
    detail: [
      elementLabel(element),
      screen.name,
      screenSizeLabel(screen, specs),
      ...(multipleLocales ? [screen.locale] : []),
    ].join(" · "),
    fixLabel: "Fit text",
  };
}

export type TextSizeState = "checking" | "fits" | "overflows" | "hidden" | "unmatched";

export interface TextSizeStatusRow {
  screen: Screen;
  label: string;
  /** The size being edited. */
  current: boolean;
  /** The matching text layer on this size; null when none matches. */
  element: TextElement | null;
  state: TextSizeState;
}

/**
 * Status by size for one text layer: every exact-size screen of its slot, read from the same
 * issues list as Issues so fit is never measured on a second path. `measured` is false until
 * project fonts have settled, so no size reads as fitting on fallback metrics.
 */
export function textSizeStatus(
  project: Project,
  layoutId: string,
  screenId: string,
  elementId: string,
  issues: readonly ProjectIssue[],
  measured: boolean,
  specs: StoreSpecs = DEFAULT_STORE_SPECS,
): TextSizeStatusRow[] {
  const layout = getLayout(project, layoutId);
  const source = layout.screens.find((candidate) => candidate.id === screenId);
  if (!source) return [];
  const screens = slotScreens(layout, source);
  const labels = distinctSizeLabels(
    screens.map((screen) => {
      const target = screenStoreTarget(screen, specs);
      const label = target ? storeTargetDeviceCopy(target, screen.platform, screen.device, specs).title : screen.name;
      return { screen, label };
    }),
  );
  return screens.map((screen, index) => {
    const counterpart = slotCounterpart(source, elementId, screen);
    const element = counterpart?.type === "text" ? counterpart : null;
    const state: TextSizeState = !element
      ? "unmatched"
      : !visibleLeaves(screen).some((leaf) => leaf.id === element.id)
        ? "hidden"
        : !measured
          ? "checking"
          : issues.some((issue) =>
            issue.kind === "text-overflow" && issue.screenId === screen.id && issue.elementId === element.id
          )
            ? "overflows"
            : "fits";
    return {
      screen,
      label: labels[index]!,
      current: screen.id === source.id,
      element,
      state,
    };
  });
}
