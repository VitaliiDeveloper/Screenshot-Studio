// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import {
  colorFragmentRange,
  findElementLocation,
  sameHexColor,
  slotCounterpart,
  type DesignLayout,
  type TextFragment,
} from "@screenshot-studio/core/model";
import { snapFragmentRange } from "@screenshot-studio/core/validation";
import { applyScopeScreens, type ApplyScope } from "./editor-apply-scope";
import { editorStore } from "./editor-store";
import { selectEditorLayout } from "./editor-store-layouts";
import { mutateAndSave, mutateAndScheduleSave } from "./mutate-and-save";

export interface TextHighlightRequest {
  screenId: string;
  elementId: string;
  /** The text `range` indexes. A layer whose text differs is left alone, so stale offsets never land. */
  content: string;
  range: { start: number; end: number };
  /**
   * The highlight colour, and the layer's own colour clears the range. Null removes, whole and
   * unsnapped, the highlights the range overlaps: Remove names an existing highlight, whose edges
   * may be ones snapping would move.
   */
  color: string | null;
  scope: ApplyScope;
}

export interface TextHighlightWrite {
  screenId: string;
  elementId: string;
  fragments: TextFragment[] | undefined;
}

/**
 * The fragments one highlight edit writes: to the layer, and under a wider Apply to scope to each
 * unlocked counterpart that holds the same text. A colour snaps the range with each screen's own
 * direction; every layer keeps its other highlights. Only the edited layer's limit is an error; a
 * counterpart that would exceed it is left alone.
 */
export function textHighlightWrites(
  layout: DesignLayout,
  request: TextHighlightRequest,
): { writes: TextHighlightWrite[] } | { error: string } {
  const source = layout.screens.find((screen) => screen.id === request.screenId);
  const location = source ? findElementLocation(source, request.elementId) : null;
  if (!source || !location || location.element.type !== "text" || location.element.content !== request.content) {
    return { writes: [] };
  }
  const writes: TextHighlightWrite[] = [];
  for (const screen of applyScopeScreens(layout, source, request.scope).screens) {
    const target = screen.id === source.id ? location.element : slotCounterpart(source, request.elementId, screen);
    const parent = target ? findElementLocation(screen, target.id)?.parent : null;
    // As with other Layer tab edits, a lock protects only the other sizes' layers.
    const lockedCounterpart = screen.id !== source.id && (target?.locked || parent?.locked);
    if (target?.type !== "text" || lockedCounterpart || target.content !== request.content) continue;
    const next = request.color === null
      ? { fragments: withoutOverlapping(target.fragments, request.range) }
      : colorFragmentRange(
        target.fragments,
        snapFragmentRange(target.content, screen.direction, request.range),
        sameHexColor(request.color, target.color) ? null : request.color,
      );
    if ("error" in next) {
      if (screen.id === source.id) return next;
      continue;
    }
    if (JSON.stringify(next.fragments) !== JSON.stringify(target.fragments)) {
      writes.push({ screenId: screen.id, elementId: target.id, fragments: next.fragments });
    }
  }
  return { writes };
}

/**
 * The selection toolbar's colour on selected words. A colour picker reports while it moves, so
 * every report for one range continues one undo step. Returns why nothing changed, if it refused.
 */
export function colorTextRange(request: TextHighlightRequest): string | undefined {
  const store = editorStore.getState();
  const layout = selectEditorLayout(store);
  if (!layout) return undefined;
  const result = textHighlightWrites(layout, request);
  if ("error" in result) return result.error;
  const { screenId, elementId, range, scope } = request;
  mutateAndScheduleSave(() => store.setTextFragments(result.writes, `highlight:${screenId}:${elementId}:${range.start}-${range.end}:${scope}`));
  return undefined;
}

/** Removes one highlight (the inspector's Remove) as its own undo step. */
export function removeTextHighlight(request: Omit<TextHighlightRequest, "color">): void {
  const store = editorStore.getState();
  const layout = selectEditorLayout(store);
  if (!layout) return;
  const result = textHighlightWrites(layout, { ...request, color: null });
  if ("error" in result) return;
  mutateAndSave(() => {
    store.endHistoryGroup();
    store.setTextFragments(result.writes, null);
    store.endHistoryGroup();
  });
}

function withoutOverlapping(fragments: readonly TextFragment[] | undefined, range: { start: number; end: number }) {
  const kept = (fragments ?? []).filter((fragment) => fragment.end <= range.start || fragment.start >= range.end);
  return kept.length > 0 ? kept : undefined;
}
