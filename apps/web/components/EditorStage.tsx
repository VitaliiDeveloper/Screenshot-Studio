// SPDX-License-Identifier: Apache-2.0
"use client";

import { useMemo, useRef, useState } from "react";
import Konva from "konva";
import { Stage, Layer, Rect, Group, Line, Transformer } from "react-konva";
import { useStore } from "zustand";
import type { Element } from "@screenshot-studio/core/model";
import {
  backgroundToNodeConfig,
  elementToNodeConfig,
  fitTextSize,
  textContentHeight,
} from "@screenshot-studio/core/engine";
import type { ImageCache } from "@screenshot-studio/core/assets";
import type { ProjectIssue } from "@screenshot-studio/core/validation";
import { editorStore, selectApplyScope, selectEditorLayout, type CommonElementPatch } from "@web/lib/editor/editor-store";
import { isSelected } from "@web/lib/editor/editor-selection";
import { mutateAndSave, mutateAndScheduleSave } from "@web/lib/editor/mutate-and-save";
import { applyElementPatchToScope } from "@web/lib/editor/editor-apply-to";
import { applyTextFit } from "@web/lib/editor/editor-text-fit";
import { colorTextRange } from "@web/lib/editor/editor-text-highlights";
import { deriveStageModel } from "./editor-stage/stage-model";
import { useElementTransform } from "./editor-stage/use-element-transform";
import { elementIsPixelExact, elementKeepsAspectRatio } from "./editor-stage/element-transform-model";
import { useInlineTextEditing } from "./editor-stage/use-inline-text-editing";
import { useMarqueeSelection } from "./editor-stage/use-marquee-selection";
import { transformerAppearance } from "./editor-stage/transformer-appearance";
import { useStageColors } from "./editor-stage/stage-colors";
import { nodeSelectionKey, useTransformerSelection } from "./editor-stage/use-transformer-selection";
import { deriveTextOverflowMarks } from "./editor-stage/text-overflow-model";
import { deriveSelectionOverlay } from "./editor-stage/selection-overlay-model";
import { SelectionToolbar } from "./editor-stage/SelectionToolbar";
import { InlineTextHighlights } from "./editor-stage/InlineTextHighlights";
import { rangeColor } from "./editor-stage/inline-text-editing-model";
import { renderNodeConfigChild, StageNode } from "./editor-stage/stage-node";
import { TextOverflowFitHints, TextOverflowLayer } from "./editor-stage/TextOverflowMarks";

const NO_ISSUES: readonly ProjectIssue[] = [];
const TEXT_MEASURE = { contentHeight: textContentHeight, fitSize: fitTextSize };
// Clears the Transformer's rotate anchor, which sits 16 px above the box.
const TOOLBAR_GAP = 28;

/** Words selected in the inline editor, kept after it commits so the toolbar's Color can highlight them. */
interface TextRangeTarget {
  /** The selection the words were kept under; any new selection, the inline editor's included, ends them. */
  selection: readonly unknown[];
  screenId: string;
  elementId: string;
  content: string;
  start: number;
  end: number;
}

/**
 * Interactive canvas over the same elementToNodeConfig map used by export. Isolated mode renders
 * one screen. Connected Overview renders one gapless group stage; owner offset Groups translate
 * screen-local element coordinates without changing persisted ownership or geometry. Connected
 * Focus uses the same projection with the active artboard as a non-interactive exact crop preview.
 */
export function EditorStage({
  images,
  zoom = 1,
  screenId,
  interactive = true,
  connectedOverview = false,
  issues = NO_ISSUES,
}: {
  images: ImageCache;
  zoom?: number;
  screenId?: string;
  interactive?: boolean;
  connectedOverview?: boolean;
  /** The active layout's Issues; overflowing text layers get the amber canvas state. */
  issues?: readonly ProjectIssue[];
}) {
  const layout = useStore(editorStore, selectEditorLayout);
  const activeScreenId = useStore(editorStore, (state) => state.activeScreenId);
  const selectedItems = useStore(editorStore, (state) => state.selectedItems);
  const fonts = useStore(editorStore, (state) => state.project?.fonts);
  const requestedScreenId = screenId ?? activeScreenId;
  const stageColors = useStageColors();

  const trRef = useRef<Konva.Transformer>(null);
  const nodeRefs = useRef(new Map<string, Konva.Node>());
  const wrapperRef = useRef<HTMLDivElement>(null);
  // Overlays are drawn from committed geometry, so they step aside while a node is dragged or transformed.
  const [interacting, setInteracting] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [editingSelection, setEditingSelection] = useState<{ start: number; end: number } | null>(null);
  const [textRange, setTextRange] = useState<TextRangeTarget | null>(null);
  const [highlightNotice, setHighlightNotice] = useState<string | null>(null);
  const endTextRange = () => {
    setTextRange(null);
    setHighlightNotice(null);
  };

  const {
    requestedScreen,
    projections,
    baseX,
    stageWidth,
    stageHeight,
    canEdit,
    selectedElement,
  } = useMemo(() => deriveStageModel({
    layout,
    requestedScreenId,
    activeScreenId,
    selectedItems,
    interactive,
    connectedOverview,
  }), [activeScreenId, connectedOverview, interactive, layout, requestedScreenId, selectedItems]);
  // Fit text measures each mark with a binary search, so marks are rebuilt only when their inputs change.
  const overflowMarks = useMemo(
    () => deriveTextOverflowMarks({ projections, baseX, issues, measure: TEXT_MEASURE }),
    [baseX, issues, projections],
  );
  const selectedKeepsAspectRatio = elementKeepsAspectRatio(selectedElement);

  const commit = (ownerScreenId: string, element: Element, patch: CommonElementPatch) => {
    applyElementPatchToScope({
      id: element.id,
      type: element.type,
      patch,
      screenId: ownerScreenId,
      scope: "screen",
    });
  };

  const liveElement = (ownerScreenId: string, id: string): Element | undefined => {
    const state = editorStore.getState();
    return state.project?.layouts.find((candidate) => candidate.id === state.activeLayoutId)?.screens
      .find((candidate) => candidate.id === ownerScreenId)
      ?.elements.find((element) => element.id === id);
  };

  const {
    verticalGuideRef,
    horizontalGuideRef,
    onDragMove,
    onDragEnd,
    onTransformEnd,
  } = useElementTransform({
    projections,
    selectedItems,
    zoom,
    stageSize: { width: stageWidth, height: stageHeight },
    nodeRefs,
    transformerRef: trRef,
    wrapperRef,
    getLiveElement: liveElement,
    patchElement: commit,
    moveSelected: (delta) => mutateAndSave(() => editorStore.getState().moveSelected(delta)),
  });

  const {
    marquee,
    movedRef: marqueeMovedRef,
    selectionModifier,
    hasMoved: marqueeHasMoved,
    bounds: currentMarqueeBounds,
    onMouseDown: beginMarquee,
    onMouseMove: updateMarquee,
    onMouseUp: finishMarquee,
  } = useMarqueeSelection({
    canEdit,
    zoom,
    projections,
    baseX,
    selectedItems,
    setSelection: (items) => editorStore.getState().setSelection(items),
  });

  const {
    editing,
    editingProjection,
    editingElement,
    draftFragments,
    style: editingStyle,
    beginTextEditing,
    finishEditing,
    setValue: setEditingValue,
  } = useInlineTextEditing({
    projections,
    baseX,
    zoom,
    canEdit,
    getLiveElement: liveElement,
    selectElement: (screen, element) => editorStore.getState().select(element, screen),
    commitText: (screen, element, value) => applyElementPatchToScope({
      id: element,
      type: "text",
      patch: { content: value },
      screenId: screen,
      scope: "screen",
    }),
  });

  useTransformerSelection({
    transformerRef: trRef,
    nodeRefs,
    canEdit,
    editingText: Boolean(editingElement),
    layout,
    selectedItems,
  });

  if (!layout || !requestedScreen || projections.length === 0) return null;

  const selectElement = (event: Konva.KonvaEventObject<Event>, screenId: string, elementId: string) => {
    const candidate = { screenId, elementId };
    if (!selectionModifier(event) && selectedItems.length > 1 && isSelected(selectedItems, candidate)) {
      return;
    }
    editorStore.getState().select(
      elementId,
      screenId,
      selectionModifier(event) ? "toggle" : "replace",
    );
  };

  const visibleOverflowMarks = interacting
    ? []
    : overflowMarks.filter((mark) => !(editing?.screenId === mark.screenId && editing.id === mark.element.id));
  // The inline editor's layer stays selected, so the toolbar can sit above it while words are selected.
  const selectionOverlay = canEdit && !interacting
    ? deriveSelectionOverlay({ layout, activeScreenId, selectedItems, selectedElement })
    : null;
  const selectionCenterX = selectionOverlay
    ? ((selectionOverlay.bounds.minX + selectionOverlay.bounds.maxX) / 2 + baseX) * zoom
    : 0;
  const toolbarTarget = selectionOverlay && selectedItems.length === 1 && selectedElement?.type === "text" && !selectedElement.locked
    ? { screenId: selectedItems[0]!.screenId, element: selectedElement }
    : undefined;
  const toolbarMark = toolbarTarget
    ? overflowMarks.find((mark) => mark.screenId === toolbarTarget.screenId && mark.element.id === toolbarTarget.element.id)
    : undefined;
  const editingWords = editingElement && editingSelection && editingSelection.start < editingSelection.end
    ? editingSelection
    : null;
  const keptRange = textRange && toolbarTarget
    && textRange.selection === selectedItems
    && textRange.screenId === toolbarTarget.screenId
    && textRange.elementId === toolbarTarget.element.id
    && textRange.content === toolbarTarget.element.content
    ? textRange
    : null;
  const toolbarRange = editingWords && editingElement
    ? { color: rangeColor(draftFragments, editingWords, editingElement.color) }
    : keptRange && toolbarTarget
      ? { color: rangeColor(toolbarTarget.element.fragments, keptRange, toolbarTarget.element.color) }
      : undefined;
  const showToolbar = Boolean(toolbarTarget) && (!editingElement || Boolean(editingWords));

  /** Keeps the inline editor's selected words before a press in the toolbar takes focus and commits the text. */
  const keepEditingRange = () => {
    const textarea = textareaRef.current;
    if (!editing || !textarea || textarea.selectionStart >= textarea.selectionEnd) return;
    setTextRange({
      selection: selectedItems,
      screenId: editing.screenId,
      elementId: editing.id,
      content: textarea.value,
      start: textarea.selectionStart,
      end: textarea.selectionEnd,
    });
    setHighlightNotice(null);
  };

  const finishElementClick = (
    event: Konva.KonvaEventObject<Event>,
    screenId: string,
    elementId: string,
  ) => {
    if (selectionModifier(event)) return;
    const state = editorStore.getState();
    const candidate = { screenId, elementId };
    if (state.selectedItems.length > 1 && isSelected(state.selectedItems, candidate)) {
      state.select(elementId, screenId, "replace");
    }
  };

  return (
    <div
      ref={wrapperRef}
      data-testid="editor-stage"
      data-active-screen-id={activeScreenId ?? undefined}
      data-stage-screen-ids={projections.map((projection) => projection.screen.id).join(" ")}
      data-selection-count={selectedItems.length}
      data-text-overflow-count={overflowMarks.length}
      style={{ position: "relative", width: stageWidth * zoom, height: stageHeight * zoom }}
    >
      {/* Artwork, inline editor and hints clip to the artboard; the toolbar and badge may overhang it. */}
      <div className="absolute inset-0 overflow-hidden">
        <Stage
          width={stageWidth * zoom}
          height={stageHeight * zoom}
          scaleX={zoom}
          scaleY={zoom}
          style={{ pointerEvents: canEdit ? "auto" : "none" }}
          onMouseDown={(event) => {
            endTextRange();
            beginMarquee(event);
          }}
          onMouseMove={updateMarquee}
          onMouseUp={finishMarquee}
          onDragStart={() => setInteracting(true)}
          onDragEnd={() => setInteracting(false)}
        >
          <Layer>
            {projections.map(({ screen, x, y }) => (
              <Group
                key={`background-${screen.id}`}
                listening={canEdit}
                onClick={(event) => {
                  if (marqueeMovedRef.current || selectionModifier(event)) return;
                  editorStore.getState().selectScreen(screen.id);
                }}
                onTap={() => editorStore.getState().selectScreen(screen.id)}
              >
                {renderNodeConfigChild(
                  backgroundToNodeConfig(screen.background, {
                    x: x + baseX,
                    y,
                    width: screen.artboard.width,
                    height: screen.artboard.height,
                  }, images),
                  screen.id,
                  canEdit,
                  "artboard-background",
                )}
              </Group>
            ))}

            {projections.map(({ screen, x, y }) => (
              <Group key={`owner-${screen.id}`} x={x + baseX} y={y}>
                {screen.elements.map((element) => {
                  if (!element.visible) return null;
                  const nc = elementToNodeConfig(element, { images, direction: screen.direction, zoom });
                  const key = nodeSelectionKey(screen.id, element.id);
                  const interaction = canEdit ? {
                    draggable: !element.locked,
                    ref: (node: Konva.Node | null) => {
                      if (node) nodeRefs.current.set(key, node);
                      else nodeRefs.current.delete(key);
                    },
                    onMouseDown: (event: Konva.KonvaEventObject<MouseEvent>) => {
                      selectElement(event, screen.id, element.id);
                    },
                    onClick: (event: Konva.KonvaEventObject<MouseEvent>) => {
                      finishElementClick(event, screen.id, element.id);
                    },
                    onTap: () => editorStore.getState().select(element.id, screen.id),
                    onDragMove: onDragMove(screen.id, element.id),
                    onDragEnd: onDragEnd(screen.id, element.id),
                    onTransformEnd: onTransformEnd(screen.id, element.id),
                  } : { listening: false };
                  const text = nc.konva === "Text" ? nc.config.text ?? "" : "";
                  const textEditing = nc.konva === "Text" && element.type === "text" ? {
                    visible: !(editing?.screenId === screen.id && editing.id === element.id),
                    onClick: (event: Konva.KonvaEventObject<MouseEvent>) => {
                      finishElementClick(event, screen.id, element.id);
                      if (event.evt.detail >= 2) beginTextEditing(screen.id, element, text);
                    },
                    onDblClick: () => beginTextEditing(screen.id, element, text),
                  } : {};
                  return (
                    <StageNode
                      key={element.id}
                      nodeConfig={nc}
                      rootProps={{ ...interaction, ...textEditing }}
                      childProps={{ listening: canEdit }}
                    />
                  );
                })}
              </Group>
            ))}

            {layout.mode === "connected" && connectedOverview
              ? projections.map(({ screen, x, y }) => (
                <Rect
                  key={`boundary-${screen.id}`}
                  x={x}
                  y={y}
                  width={screen.artboard.width}
                  height={screen.artboard.height}
                  stroke={screen.id === activeScreenId ? stageColors.selection : stageColors.boundary}
                  strokeWidth={(screen.id === activeScreenId ? 2 : 1) / zoom}
                  listening={false}
                />
              ))
              : null}

            {canEdit ? (
              <>
                <Line
                  ref={verticalGuideRef}
                  visible={false}
                  listening={false}
                  stroke={stageColors.snapGuide}
                  strokeWidth={1 / zoom}
                  dash={[6 / zoom, 4 / zoom]}
                />
                <Line
                  ref={horizontalGuideRef}
                  visible={false}
                  listening={false}
                  stroke={stageColors.snapGuide}
                  strokeWidth={1 / zoom}
                  dash={[6 / zoom, 4 / zoom]}
                />
              </>
            ) : null}

            {canEdit ? (
              <Transformer
                ref={trRef}
                {...transformerAppearance}
                anchorFill={stageColors.handleFill}
                anchorStroke={stageColors.selection}
                borderStroke={stageColors.selection}
                resizeEnabled={selectedItems.length === 1 && !selectedElement?.locked
                  && !elementIsPixelExact(selectedElement)}
                rotateEnabled={selectedItems.length === 1 && !selectedElement?.locked
                  && !elementIsPixelExact(selectedElement)}
                keepRatio={selectedKeepsAspectRatio}
                flipEnabled={false}
                onTransformStart={() => setInteracting(true)}
                onTransformEnd={() => setInteracting(false)}
                enabledAnchors={selectedKeepsAspectRatio
                  ? ["top-left", "top-right", "bottom-left", "bottom-right"]
                  : undefined}
              />
            ) : null}

            {canEdit && marquee && marqueeHasMoved(marquee) && currentMarqueeBounds ? (() => {
              const bounds = currentMarqueeBounds;
              return (
                <Rect
                  data-testid="selection-marquee"
                  x={bounds.minX}
                  y={bounds.minY}
                  width={bounds.maxX - bounds.minX}
                  height={bounds.maxY - bounds.minY}
                  fill={stageColors.selectionFill}
                  stroke={stageColors.selection}
                  strokeWidth={1 / zoom}
                  dash={[5 / zoom, 3 / zoom]}
                  listening={false}
                />
              );
            })() : null}
          </Layer>
          {visibleOverflowMarks.length > 0 ? (
            <TextOverflowLayer visibleOverflowMarks={visibleOverflowMarks} stageColors={stageColors} zoom={zoom} />
          ) : null}
        </Stage>

        {canEdit && editing && editingElement?.type === "text" && editingProjection ? (
          <textarea
            ref={textareaRef}
            autoFocus
            dir={editingProjection.screen.direction}
            aria-label={`Edit ${editingElement.name ?? "text"}`}
            value={editing.value}
            onChange={(event) => setEditingValue(event.target.value)}
            onSelect={(event) => setEditingSelection({
              start: event.currentTarget.selectionStart,
              end: event.currentTarget.selectionEnd,
            })}
            onScroll={(event) => {
              if (mirrorRef.current) mirrorRef.current.scrollTop = event.currentTarget.scrollTop;
            }}
            onBlur={(event) => {
              // Tab into the toolbar keeps the selected words, as a press there does.
              if (event.relatedTarget instanceof Node && toolbarRef.current?.contains(event.relatedTarget)) keepEditingRange();
              setEditingSelection(null);
              finishEditing(true);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                finishEditing(false);
              } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                finishEditing(true);
              }
            }}
            spellCheck={false}
            style={draftFragments
              ? { ...editingStyle, color: "transparent", caretColor: editingElement.color }
              : editingStyle}
            className="absolute z-10 resize-none overflow-hidden border border-[var(--editor-color-selection)] bg-transparent p-0 outline-none ring-2 ring-[var(--editor-color-focus-subtle)]"
          />
        ) : null}
        {canEdit && editing && editingElement?.type === "text" && editingProjection && draftFragments && editingStyle ? (
          <InlineTextHighlights
            content={editing.value}
            fragments={draftFragments}
            direction={editingProjection.screen.direction}
            style={editingStyle}
            mirrorRef={mirrorRef}
          />
        ) : null}

        {canEdit ? <TextOverflowFitHints visibleOverflowMarks={visibleOverflowMarks} toolbarMark={toolbarMark} zoom={zoom} /> : null}
      </div>

      {toolbarTarget && selectionOverlay && showToolbar ? (
        <SelectionToolbar
          toolbarRef={toolbarRef}
          element={toolbarTarget.element}
          fonts={fonts ?? []}
          fitSize={toolbarMark?.fitSize}
          style={{
            left: selectionCenterX,
            top: selectionOverlay.bounds.minY * zoom - TOOLBAR_GAP,
            transform: "translate(-50%, -100%)",
          }}
          onChange={(patch) => mutateAndScheduleSave(() => editorStore.getState().patchElement({
            id: toolbarTarget.element.id,
            type: "text",
            patch,
            screenId: toolbarTarget.screenId,
            scope: selectApplyScope(editorStore.getState()),
          }))}
          onFit={(size) => applyTextFit(toolbarTarget.screenId, toolbarTarget.element.id, size)}
          range={toolbarRange}
          notice={keptRange ? highlightNotice : null}
          onColorPointerDown={keepEditingRange}
          onLeave={endTextRange}
          onRangeColor={(color) => {
            const target = keptRange;
            if (!target) return;
            setHighlightNotice(colorTextRange({
              screenId: target.screenId,
              elementId: target.elementId,
              content: target.content,
              range: { start: target.start, end: target.end },
              color,
              scope: selectApplyScope(editorStore.getState()),
            }) ?? null);
          }}
        />
      ) : null}

      {selectionOverlay && !editingElement ? (
        <div
          data-testid="selection-size"
          className="pointer-events-none absolute z-20 -translate-x-1/2 whitespace-nowrap rounded bg-[var(--editor-color-accent)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[color:var(--editor-color-on-accent)]"
          style={{ left: selectionCenterX, top: selectionOverlay.bounds.maxY * zoom + 8 }}
        >
          {selectionOverlay.sizeLabel}
        </div>
      ) : null}
    </div>
  );
}
