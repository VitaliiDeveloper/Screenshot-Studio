// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { DesignLayout, Element, LeafElement, Project, Screen } from "./schema.js";
import { getLayout } from "./project-layout.js";

/** One screen projected into its exact platform/device/locale strip. */
export interface ProjectedScreen {
  screen: Screen;
  x: number;
  y: 0;
}

export function sameScreenGroup(first: Screen, second: Screen): boolean {
  return first.platform === second.platform
    && first.device === second.device
    && first.locale === second.locale
    && first.storeTargetId === second.storeTargetId;
}

/**
 * Project an exact export group into a gapless, top-aligned horizontal strip. Storage remains
 * unchanged; this is the single connected-coordinate derivation. The result keeps project order,
 * which drives export order and z-order, while an RTL group runs right to left: mirroring each
 * screen in its own artboard then mirrors the whole strip and keeps every seam continuous.
 */
export function projectLayoutScreenGroup(layout: DesignLayout, target: Screen): ProjectedScreen[] {
  const group = layout.screens.filter((screen) => sameScreenGroup(screen, target));
  const stripWidth = group.reduce((sum, screen) => sum + screen.artboard.width, 0);
  let start = 0;
  return group.map((screen) => {
    const x = target.direction === "rtl" ? stripWidth - start - screen.artboard.width : start;
    start += screen.artboard.width;
    return { screen, x, y: 0 as const };
  });
}

export function projectScreenGroup(
  project: Project,
  layoutId: string,
  screenId: string,
): ProjectedScreen[] {
  const layout = getLayout(project, layoutId);
  const target = layout.screens.find((screen) => screen.id === screenId);
  if (!target) throw new Error(`Screen "${screenId}" not found`);
  return projectLayoutScreenGroup(layout, target);
}

export interface ElementBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface OwnerOverflow {
  screenId: string;
  elementId: string;
  bounds: ElementBounds;
}

/** Axis-aligned bounds for Konva's default top-left rotation origin. */
export function rotatedElementBounds(element: Element): ElementBounds {
  const radians = element.rotation * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const corners = [
    [0, 0],
    [element.width, 0],
    [0, element.height],
    [element.width, element.height],
  ] as const;
  const points = corners.map(([x, y]) => ({
    x: element.x + x * cos - y * sin,
    y: element.y + x * sin + y * cos,
  }));
  return {
    minX: Math.min(...points.map((point) => point.x)),
    minY: Math.min(...points.map((point) => point.y)),
    maxX: Math.max(...points.map((point) => point.x)),
    maxY: Math.max(...points.map((point) => point.y)),
  };
}

interface Point {
  x: number;
  y: number;
}

interface LocalRectangle {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function hasVisibleColorAlpha(color: string): boolean {
  return color.length !== 9 || color.slice(7) !== "00";
}

function visualRectangles(element: LeafElement): LocalRectangle[] {
  const rectangles: LocalRectangle[] = [{
    minX: 0,
    minY: 0,
    maxX: element.width,
    maxY: element.height,
  }];
  if (element.type === "shape" && element.stroke && hasVisibleColorAlpha(element.stroke.color)) {
    const inflation = element.stroke.width / 2;
    rectangles.push({
      minX: -inflation,
      minY: -inflation,
      maxX: element.width + inflation,
      maxY: element.height + inflation,
    });
  }
  if (element.type === "icon" && element.strokeWidth > 0 && hasVisibleColorAlpha(element.color)) {
    const inflation = element.strokeWidth / 2;
    rectangles.push({
      minX: -inflation,
      minY: -inflation,
      maxX: element.width + inflation,
      maxY: element.height + inflation,
    });
  }
  if (element.type === "text"
    && element.shadow
    && element.shadow.opacity !== 0
    && hasVisibleColorAlpha(element.shadow.color)) {
    rectangles.push({
      minX: element.shadow.offsetX - element.shadow.blur,
      minY: element.shadow.offsetY - element.shadow.blur,
      maxX: element.width + element.shadow.offsetX + element.shadow.blur,
      maxY: element.height + element.shadow.offsetY + element.shadow.blur,
    });
  }
  return rectangles;
}

function leafVisualCorners(element: LeafElement): Point[] {
  const radians = element.rotation * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return visualRectangles(element).flatMap((rectangle) => [
    [rectangle.minX, rectangle.minY],
    [rectangle.maxX, rectangle.minY],
    [rectangle.minX, rectangle.maxY],
    [rectangle.maxX, rectangle.maxY],
  ].map(([x, y]) => ({
    x: element.x + x! * cos - y! * sin,
    y: element.y + x! * sin + y! * cos,
  })));
}

/** Pixel-bearing bounds, including persisted group transforms and visible child overflow. */
export function renderedElementBounds(element: Element): ElementBounds | null {
  if (!element.visible || element.opacity === 0) return null;
  const points = element.type === "group"
    ? element.children
      .filter((child) => child.visible && child.opacity !== 0)
      .flatMap((child) => leafVisualCorners(child))
      .map((point) => {
        const radians = element.rotation * Math.PI / 180;
        const cos = Math.cos(radians);
        const sin = Math.sin(radians);
        return {
          x: element.x + point.x * cos - point.y * sin,
          y: element.y + point.x * sin + point.y * cos,
        };
      })
    : leafVisualCorners(element);
  if (points.length === 0) return null;
  return {
    minX: Math.min(...points.map((point) => point.x)),
    minY: Math.min(...points.map((point) => point.y)),
    maxX: Math.max(...points.map((point) => point.x)),
    maxY: Math.max(...points.map((point) => point.y)),
  };
}

export function findOwnerOverflows(project: Project, layoutId: string): OwnerOverflow[] {
  const layout = getLayout(project, layoutId);
  const epsilon = 1e-9;
  const overflows: OwnerOverflow[] = [];
  for (const screen of layout.screens) {
    for (const element of screen.elements) {
      const bounds = renderedElementBounds(element);
      if (!bounds) continue;
      if (
        bounds.minX < -epsilon
        || bounds.minY < -epsilon
        || bounds.maxX > screen.artboard.width + epsilon
        || bounds.maxY > screen.artboard.height + epsilon
      ) {
        overflows.push({ screenId: screen.id, elementId: element.id, bounds });
      }
    }
  }
  return overflows;
}
