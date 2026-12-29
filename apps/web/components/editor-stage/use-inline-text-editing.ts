// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
"use client";

import { useReducer, useRef } from "react";
import type { Element } from "@screenshot-studio/core/model";
import type { StageProjection } from "./stage-model.js";
import { deriveInlineTextStyle, draftHighlights, inlineTextEditing } from "./inline-text-editing-model.js";

export interface InlineTextEditingInput {
  projections: readonly StageProjection[];
  baseX: number;
  zoom: number;
  canEdit: boolean;
  getLiveElement: (screenId: string, elementId: string) => Element | undefined;
  selectElement: (screenId: string, elementId: string) => void;
  commitText: (screenId: string, elementId: string, value: string) => void;
}

export function useInlineTextEditing({
  projections,
  baseX,
  zoom,
  canEdit,
  getLiveElement,
  selectElement,
  commitText,
}: InlineTextEditingInput) {
  const [editing, dispatch] = useReducer(inlineTextEditing, null);
  const endingRef = useRef(false);
  const editingProjection = editing
    ? projections.find((projection) => projection.screen.id === editing.screenId)
    : undefined;
  const editingElement = editing && canEdit
    ? editingProjection?.screen.elements.find(
      (element): element is Extract<Element, { type: "text" }> => (
        element.id === editing.id && element.type === "text"
      ),
    )
    : undefined;
  const style = editingElement && editingProjection
    ? deriveInlineTextStyle({
      element: editingElement,
      projection: {
        x: editingProjection.x,
        y: editingProjection.y,
        direction: editingProjection.screen.direction,
      },
      baseX,
      zoom,
    })
    : undefined;

  const draftFragments = editing && editingElement ? draftHighlights(editingElement, editing.value) : undefined;

  const finishEditing = (save: boolean) => {
    if (!editing || endingRef.current) return;
    endingRef.current = true;
    if (save && !getLiveElement(editing.screenId, editing.id)?.locked) {
      commitText(editing.screenId, editing.id, editing.value);
    }
    dispatch({ type: "end" });
    queueMicrotask(() => { endingRef.current = false; });
  };

  const beginTextEditing = (
    screenId: string,
    element: Extract<Element, { type: "text" }>,
    value: string,
  ) => {
    if (!canEdit || element.locked) return;
    endingRef.current = false;
    selectElement(screenId, element.id);
    dispatch({ type: "begin", screenId, id: element.id, value });
  };

  const setValue = (value: string) => dispatch({ type: "value", value });
  const setSelection = (selection: { start: number; end: number }) => dispatch({ type: "select", selection });

  return {
    editing,
    editingProjection,
    editingElement,
    draftFragments,
    style,
    beginTextEditing,
    finishEditing,
    setValue,
    setSelection,
  };
}
