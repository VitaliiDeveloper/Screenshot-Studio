// SPDX-License-Identifier: Apache-2.0
import {
  elementLeaves,
  getLayout,
  projectScreenGroup,
  renderedElementBounds,
  type Project,
} from "@screenshot-studio/core/model";
import { collectLayoutIssues, type ProjectIssue } from "./issues.js";

export type MissingImageIssue = Extract<ProjectIssue, { kind: "missing-image" }>;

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
  const strip = getLayout(project, layoutId).mode === "connected"
    ? projectScreenGroup(project, layoutId, screenId)
    : [];
  const target = strip.find(({ screen }) => screen.id === screenId);

  const reachesTarget = (issue: MissingImageIssue): boolean => {
    const owner = strip.find(({ screen }) => screen.id === issue.screenId);
    const element = owner?.screen.elements.find((candidate) => (
      elementLeaves(candidate).some((leaf) => leaf.id === issue.elementId)
    ));
    if (!target || !owner || !element) return false;
    const bounds = renderedElementBounds(element.type === "group"
      ? { ...element, children: element.children.filter((child) => child.id === issue.elementId) }
      : element);
    const x = owner.x - target.x;
    const { width, height } = target.screen.artboard;
    return bounds !== null
      && bounds.minX + x < width && bounds.maxX + x > 0
      && bounds.minY < height && bounds.maxY > 0;
  };

  return collectLayoutIssues(project, layoutId, { imageMissing })
    .filter((issue): issue is MissingImageIssue => issue.kind === "missing-image")
    .filter((issue) => issue.screenId === screenId || reachesTarget(issue));
}
