// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import {
  elementLeaves,
  getLayout,
  projectScreenGroup,
  renderedElementBounds,
  type Project,
  type ProjectedScreen,
  type Screen,
} from "@screenshot-studio/core/model";
import type { FragmentPlacementReason } from "./fragment-placement.js";
import { collectLayoutIssues, screenFragmentPlacements, type ProjectIssue } from "./issues.js";

export type MissingImageIssue = Extract<ProjectIssue, { kind: "missing-image" }>;

/** A connected layout's strip around one screen, and that screen in it; an isolated layout has neither. */
function connectedStrip(project: Project, layoutId: string, screenId: string) {
  const strip = getLayout(project, layoutId).mode === "connected"
    ? projectScreenGroup(project, layoutId, screenId)
    : [];
  return { strip, target: strip.find(({ screen }) => screen.id === screenId) };
}

/** Whether a strip screen's layer, or one leaf of its group, is drawn inside the target's artboard. */
function reachesTarget(strip: ProjectedScreen[], target: ProjectedScreen, ownerId: string, elementId: string | null): boolean {
  const owner = strip.find(({ screen }) => screen.id === ownerId);
  const element = owner?.screen.elements.find((candidate) => (
    elementLeaves(candidate).some((leaf) => leaf.id === elementId)
  ));
  if (!owner || !element) return false;
  const bounds = renderedElementBounds(element.type === "group"
    ? { ...element, children: element.children.filter((child) => child.id === elementId) }
    : element);
  const x = owner.x - target.x;
  const { width, height } = target.screen.artboard;
  return bounds !== null
    && bounds.minX + x < width && bounds.maxX + x > 0
    && bounds.minY < height && bounds.maxY > 0;
}

/**
 * The layout's missing-image issues that show in one screen's export: its own, and in a connected
 * strip those of a neighbour's layer that reaches this artboard.
 */
export function missingImagesOnScreen(
  project: Project,
  layoutId: string,
  screenId: string,
  imageMissing: (assetUrl: string) => boolean,
): MissingImageIssue[] {
  const { strip, target } = connectedStrip(project, layoutId, screenId);
  return collectLayoutIssues(project, layoutId, { imageMissing })
    .filter((issue): issue is MissingImageIssue => issue.kind === "missing-image")
    .filter((issue) => issue.screenId === screenId
      || (target !== undefined && reachesTarget(strip, target, issue.screenId, issue.elementId)));
}

/** In a connected strip, the neighbours' text layers that reach one screen's export with highlights the renderer cannot place exactly. */
export function neighbourFragmentPlacements(
  project: Project,
  layoutId: string,
  screenId: string,
): Array<{ screen: Screen; elementId: string; reasons: FragmentPlacementReason[] }> {
  const { strip, target } = connectedStrip(project, layoutId, screenId);
  if (!target) return [];
  return strip
    .filter(({ screen }) => screen.id !== screenId)
    .flatMap(({ screen }) => screenFragmentPlacements(screen)
      .filter(({ elementId }) => reachesTarget(strip, target, screen.id, elementId))
      .map((placement) => ({ screen, ...placement })));
}
