// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
"use client";

import type { CSSProperties, Ref } from "react";
import { fontIdentityKey, type FontAsset, type TextElement } from "@screenshot-studio/core/model";
import { editorStore, type ElementPatchFor } from "@web/lib/editor/editor-store";
import { ColorInput, MenuSelect } from "@web/components/editor-ui";
import { fontIdentityOptions } from "@web/lib/editor/font-identity-options";

const item = "flex h-6 items-center gap-1.5 rounded-md px-2 hover:bg-[var(--editor-color-inverse-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--editor-color-focus)]";

/**
 * Text layer actions above the selection (Handoff 6a), the same edits the Layer tab makes. With
 * words selected in the inline editor, Color highlights those words instead of recolouring the layer.
 */
export function SelectionToolbar({
  element,
  fonts,
  fitSize,
  style,
  onChange,
  onFit,
  range,
  notice,
  onRangeColor,
  onColorPointerDown,
  onLeave,
  toolbarRef,
}: {
  element: TextElement;
  fonts: FontAsset[];
  /** Fit text size when the layer overflows; null when even 1 px does not fit, undefined when it fits. */
  fitSize: number | null | undefined;
  style: CSSProperties;
  onChange: (change: ElementPatchFor<"text">) => void;
  onFit: (size: number) => void;
  /** Words selected in the layer, with the colour they show now. */
  range?: { color: string };
  /** Why the last highlight did nothing, such as the highlight limit. */
  notice?: string | null;
  onRangeColor?: (color: string) => void;
  /** Runs before a press on Color moves focus, so the inline editor's selected words can be kept. */
  onColorPointerDown?: () => void;
  /** Focus moved to another control outside the toolbar. */
  onLeave?: () => void;
  toolbarRef?: Ref<HTMLDivElement>;
}) {
  const fontOptions = fontIdentityOptions(fonts, { family: element.fontFamily, weight: element.weight })
    .map((option) => ({ ...option, triggerLabel: "Font" }));
  return (
    <div
      role="toolbar"
      aria-label="Selection actions"
      className="absolute z-30 flex items-center gap-0.5 whitespace-nowrap rounded-lg bg-[var(--editor-color-surface-inverse)] p-1 text-[11px] text-[color:var(--editor-color-on-inverse)] shadow-lg shadow-slate-950/30"
      ref={toolbarRef}
      style={style}
      onClick={(event) => event.stopPropagation()}
      onBlurCapture={(event) => {
        editorStore.getState().endHistoryGroup();
        // A colour picker's window takes focus with no target; only a real control elsewhere ends the range.
        const next = event.relatedTarget;
        if (next instanceof Node && !event.currentTarget.contains(next)) onLeave?.();
      }}
    >
      <MenuSelect
        ariaLabel="Selection font"
        menuLabel="Fonts"
        value={fontIdentityKey({ family: element.fontFamily, weight: element.weight })}
        options={fontOptions}
        appearance="breadcrumb"
        density="compact"
        triggerClassName="!h-6 !min-h-6 !px-2 hover:!bg-[var(--editor-color-inverse-hover)] [&>span]:!text-[color:var(--editor-color-on-inverse)]"
        menuClassName="!left-0 !right-auto w-64 text-[color:var(--editor-color-text)]"
        onChange={(value) => {
          const [fontFamily, weight] = JSON.parse(value) as [string, number];
          onChange({ fontFamily, weight });
        }}
      />
      <label
        className={`${item} cursor-pointer focus-within:ring-2 focus-within:ring-[var(--editor-color-focus)]`}
        title={range ? "Highlight the selected words. The layer's own colour removes their highlight." : undefined}
        onPointerDownCapture={onColorPointerDown}
      >
        <ColorInput
          aria-label={range ? "Selected text color" : "Selection color"}
          value={range ? range.color : element.color}
          onChange={(color) => (range ? onRangeColor?.(color) : onChange({ color }))}
          className="size-3.5 rounded-sm"
        />
        Color
      </label>
      {notice ? <span role="status" className="px-1.5 text-[color:var(--editor-color-on-inverse)] opacity-80">{notice}</span> : null}
      <button
        type="button"
        aria-label="Fit text"
        disabled={!fitSize}
        title={fitSize === undefined
          ? "The text fits its box."
          : fitSize === null
            ? "The text overflows even at 1 px. Resize the layer instead."
            : "Set the largest size that fits, on this screen only."}
        className={`${item} disabled:cursor-default disabled:opacity-45 disabled:hover:bg-transparent`}
        onClick={() => {
          if (fitSize) onFit(fitSize);
        }}
      >
        Fit
      </button>
    </div>
  );
}
