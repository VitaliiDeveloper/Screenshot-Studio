// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { CSSProperties } from "react";
import { remapFragments, type LayoutDirection, type TextElement, type TextFragment } from "@screenshot-studio/core/model";

export interface InlineTextStyleInput {
  element: TextElement;
  projection: { x: number; y: number; direction: LayoutDirection };
  baseX: number;
  zoom: number;
}

export function deriveInlineTextStyle({
  element,
  projection,
  baseX,
  zoom,
}: InlineTextStyleInput): CSSProperties {
  return {
    left: (projection.x + baseX + element.x) * zoom,
    top: (projection.y + element.y) * zoom,
    width: element.width * zoom,
    height: element.height * zoom,
    transform: `rotate(${element.rotation}deg)`,
    transformOrigin: "top left",
    fontFamily: `"${element.fontFamily}"`,
    fontSize: element.size * zoom,
    fontWeight: element.weight,
    lineHeight: element.lineHeight,
    letterSpacing: element.letterSpacing * zoom,
    textAlign: element.align,
    direction: projection.direction,
    color: element.color,
    opacity: element.opacity,
    // The stage canvas keeps default smoothing (globals.css); the draft must not change weight.
    WebkitFontSmoothing: "auto",
    MozOsxFontSmoothing: "auto",
  };
}

export interface HighlightSegment {
  text: string;
  /** Set for highlighted text; the rest takes the layer's colour. */
  color?: string;
}

/** `content` cut at fragment edges, so the inline editor can paint highlights while typing. */
export function highlightSegments(content: string, fragments: readonly TextFragment[] | undefined): HighlightSegment[] {
  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const { start, end, color } of fragments ?? []) {
    if (start > cursor) segments.push({ text: content.slice(cursor, start) });
    segments.push({ text: content.slice(start, end), color });
    cursor = end;
  }
  if (cursor < content.length || segments.length === 0) segments.push({ text: content.slice(cursor) });
  return segments;
}

/** The colour the toolbar shows for selected words: one highlight's colour when it covers them all. */
export function rangeColor(
  fragments: readonly TextFragment[] | undefined,
  range: { start: number; end: number },
  layerColor: string,
): string {
  return fragments?.find((fragment) => fragment.start <= range.start && fragment.end >= range.end)?.color ?? layerColor;
}

export interface InlineTextEditingState {
  screenId: string;
  id: string;
  value: string;
  selection?: { start: number; end: number };
}

export type InlineTextEditingAction =
  | { type: "begin"; screenId: string; id: string; value: string }
  | { type: "value"; value: string }
  | { type: "select"; selection: { start: number; end: number } }
  | { type: "end" };

/**
 * The inline editor's session. The textarea's selection lives in it, so however editing ends
 * (Escape, Cmd+Enter, blur, unmount), the selected words end with it and a new session has none.
 */
export function inlineTextEditing(
  state: InlineTextEditingState | null,
  action: InlineTextEditingAction,
): InlineTextEditingState | null {
  switch (action.type) {
    case "begin":
      return { screenId: action.screenId, id: action.id, value: action.value };
    case "value":
      return state && { ...state, value: action.value };
    case "select":
      return state && { ...state, selection: action.selection };
    case "end":
      return null;
  }
}

/** The highlights a draft shows while typing: the S2 remap, which the commit also writes. */
export function draftHighlights(element: TextElement, draft: string): TextFragment[] | undefined {
  return element.fragments ? remapFragments(element.content, draft, element.fragments) : undefined;
}
