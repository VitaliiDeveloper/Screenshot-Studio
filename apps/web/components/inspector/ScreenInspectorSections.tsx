// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
"use client";

import { useState } from "react";
import {
  isPrimaryScreen,
  sameOutputFamily,
  screenSetModeFor,
  type Background,
  type DesignLayout,
  type Screen,
} from "@screenshot-studio/core/model";
import {
  artboardTargetStatus,
  listStoreTargets,
  type StoreSize,
  type StoreSpecs,
} from "@screenshot-studio/core/export";
import type { ApplyScope } from "@web/lib/editor/editor-apply-scope";
import { editorStore } from "@web/lib/editor/editor-store";
import { hasPlaceableText, type TextPlacement } from "@web/lib/editor/editor-text-placement";
import { mutateAndSave, mutateAndScheduleSave } from "@web/lib/editor/mutate-and-save";
import { editorUi, SegmentedControl } from "@web/components/editor-ui";
import { NumberField } from "@web/components/inspector/inspector-fields";
import { BackgroundInspectorFields } from "./BackgroundInspectorFields";
import { InspectorSection as Section } from "./InspectorSection";
import { StoredOnThisScreenSection } from "./StoredOnThisScreenSection";

const TEXT_PLACEMENTS: readonly { value: TextPlacement; label: string }[] = [
  { value: "top", label: "Top" },
  { value: "bottom", label: "Bottom" },
  { value: "side", label: "Side" },
];

function promotionSizeIds(specs: StoreSpecs, screen: Screen): Set<string> {
  try {
    return new Set(listStoreTargets(specs, screen.platform, screen.device)
      .filter(({ kind }) => kind === "promotion").map(({ id }) => id));
  } catch {
    // Store specs throw for a device or size they do not list; such a screen has no target to show.
    return new Set();
  }
}

/** Separate or Sync sizes for the family the screen exports in; sizes themselves live in the sizes bar. */
function ScreenStructureSection({ layout, screen, specs }: { layout: DesignLayout; screen: Screen; specs: StoreSpecs | null }) {
  const root = screen.variantOf
    ? layout.screens.find((candidate) => candidate.id === screen.variantOf)
    : isPrimaryScreen(screen)
      ? screen
      : layout.screens.find((candidate) => sameOutputFamily(candidate, screen) && isPrimaryScreen(candidate));
  if (!root) return null;
  const mode = screenSetModeFor(layout, root);
  const promotion = mode === "independent" && specs !== null && layout.screens.some((candidate) =>
    sameOutputFamily(candidate, root)
    && candidate.storeTargetId !== undefined
    && promotionSizeIds(specs, root).has(candidate.storeTargetId));
  return (
    <Section title="Screen structure">
      <SegmentedControl
        label="Screen structure behavior"
        value={mode}
        fill
        options={[
          { value: "independent", label: "Separate" },
          { value: "synchronized", label: "Sync sizes", disabled: promotion },
        ]}
        onChange={(next) => mutateAndSave(() => editorStore.getState().setOutputFamilyScreenSetMode(next))}
      />
      <p className="text-[10px] leading-4 text-[color:var(--editor-color-text-secondary)]">
        {mode === "synchronized"
          ? "Adding, deleting, or reordering screens applies to every size. A Feature graphic needs Separate sizes. Each size keeps its own content."
          : promotion
            ? "Each size keeps its own screens and order. Sync sizes is off while this family has a Feature graphic, which the store takes once."
            : "Each size keeps its own screens and order."}
      </p>
    </Section>
  );
}

const STORE_AUTHORING_SCALES = ["1", "2", "3"] as const;
export type StoreAuthoringScale = (typeof STORE_AUTHORING_SCALES)[number];

export function storeAuthoringSize(
  target: Pick<StoreSize, "width" | "height">,
  scale: StoreAuthoringScale,
): { width: number; height: number } {
  const multiplier = Number(scale);
  return {
    width: target.width * multiplier,
    height: target.height * multiplier,
  };
}

export function storeAuthoringScale(
  artboard: { width: number; height: number },
  target: Pick<StoreSize, "width" | "height">,
): StoreAuthoringScale | undefined {
  return STORE_AUTHORING_SCALES.find((scale) => {
    const size = storeAuthoringSize(target, scale);
    return artboard.width === size.width && artboard.height === size.height;
  });
}

function targetExportDescription(target: StoreSize): string {
  const label = target.label.replace(/ \(lead\)$/u, "");
  return `Exports at ${target.width} × ${target.height} px for ${label}.`;
}

function ArtboardSizeEditor({
  screen,
  target,
}: {
  screen: Screen;
  target: StoreSize | undefined;
}) {
  const [editing, setEditing] = useState(false);
  const [width, setWidth] = useState(screen.artboard.width);
  const [height, setHeight] = useState(screen.artboard.height);
  const status = target ? artboardTargetStatus(screen.artboard, target) : undefined;
  const draftStatus = target ? artboardTargetStatus({ width, height }, target) : undefined;
  const authoringScale = target ? storeAuthoringScale(screen.artboard, target) : undefined;
  const resize = (size: { width: number; height: number }) => {
    mutateAndSave(() => editorStore.getState().resizeArtboard(size));
    setEditing(false);
  };

  if (editing && target) {
    return (
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3">
          <h3 className={editorUi.sectionLabel}>Artboard</h3>
          <span className="rounded-md bg-[var(--editor-color-warning-surface)] px-1.5 py-0.5 text-[length:var(--editor-font-label-size)] font-medium text-[color:var(--editor-color-warning-text)]">Explicit override</span>
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr_auto] items-end gap-2">
          <NumberField label="W" value={width} min={1} integer layout="column" onChange={setWidth} />
          <span className="pb-2 text-xs text-[color:var(--editor-color-text-subtle)]" aria-hidden="true">×</span>
          <NumberField label="H" value={height} min={1} integer layout="column" onChange={setHeight} />
          <span className="pb-2 text-[length:var(--editor-font-label-size)] text-[color:var(--editor-color-text-subtle)]">px</span>
        </div>
        <p className={`text-[length:var(--editor-font-label-size)] leading-4 ${draftStatus?.kind === "invalid" ? "text-[color:var(--editor-color-danger-text)]" : "text-[color:var(--editor-color-text-secondary)]"}`}>
          {draftStatus?.kind === "invalid"
            ? "Custom dimensions must scale exactly to the export size."
            : "Apply resizes every screen at this export size and fits each composition."}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button className={editorUi.buttonSecondary} onClick={() => setEditing(false)}>Cancel</button>
          <button
            className={editorUi.buttonPrimary}
            disabled={draftStatus?.kind === "invalid" || (width === screen.artboard.width && height === screen.artboard.height)}
            onClick={() => resize({ width, height })}
          >
            Apply size
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-3">
        <h3 className={editorUi.sectionLabel}>Artboard</h3>
        <SegmentedControl
          label="Artboard size mode"
          value={!target ? undefined : authoringScale ? "store" : "custom"}
          options={[
            {
              value: "store",
              label: "Export size",
              ariaLabel: "Use export size",
              disabled: !target,
            },
            {
              value: "custom",
              label: "Custom",
              ariaLabel: "Use custom artboard size",
              disabled: !target,
            },
          ]}
          onChange={(mode) => {
            if (!target) return;
            if (mode === "store") {
              if (!authoringScale) resize(storeAuthoringSize(target, "1"));
              return;
            }
            setWidth(screen.artboard.width);
            setHeight(screen.artboard.height);
            setEditing(true);
          }}
        />
      </div>
      {target && authoringScale ? (
        <div className="grid grid-cols-[7.75rem_minmax(0,1fr)] items-stretch gap-2">
          <SegmentedControl
            label="Artboard scale"
            value={authoringScale}
            options={STORE_AUTHORING_SCALES.map((scale) => ({
              value: scale,
              label: `${scale}×`,
              ariaLabel: `Use ${scale}× authoring scale`,
            }))}
            fill
            className="min-w-0 [&_button]:min-w-0 [&_button]:px-2"
            onChange={(scale) => resize(storeAuthoringSize(target, scale))}
          />
          <div
            key={`${screen.artboard.width}:${screen.artboard.height}`}
            aria-label="Authoring canvas size"
            className="artboard-size-value grid min-w-0 place-items-center whitespace-nowrap rounded-[var(--editor-radius-control)] border border-[var(--editor-color-border)] bg-[var(--editor-color-surface-subtle)] px-2 text-xs font-medium tabular-nums text-[color:var(--editor-color-text-default)] motion-reduce:animate-none"
          >
            {screen.artboard.width} × {screen.artboard.height} px
          </div>
        </div>
      ) : (
        <div className="rounded-[var(--editor-radius-control)] border border-[var(--editor-color-border)] bg-[var(--editor-color-surface-subtle)] px-3 py-2 text-right text-xs font-medium tabular-nums text-[color:var(--editor-color-text-default)]">
          {screen.artboard.width} × {screen.artboard.height} px
        </div>
      )}
      <p className="text-[length:var(--editor-font-label-size)] leading-4 text-[color:var(--editor-color-text-secondary)]">
        {!target
          ? "This screen's export size is unavailable."
          : status?.kind === "invalid"
            ? "This custom size cannot scale exactly to the export size."
            : targetExportDescription(target)}
      </p>
    </div>
  );
}

export function ScreenInspectorSections({
  layout,
  screen,
  specs,
  target,
  applyScope = "screen",
  onOpenBackgroundAsset,
}: {
  layout: DesignLayout;
  screen: Screen;
  specs: StoreSpecs | null;
  target: StoreSize | undefined;
  applyScope?: ApplyScope;
  onOpenBackgroundAsset?: () => void;
}) {
  const background = screen.background;
  return (
    <>
      <StoredOnThisScreenSection layout={layout} screen={screen} specs={specs} target={target} />
      <Section>
        <ArtboardSizeEditor
          key={`${screen.id}:${screen.artboard.width}:${screen.artboard.height}`}
          screen={screen}
          target={target}
        />
      </Section>
      <ScreenStructureSection layout={layout} screen={screen} specs={specs} />
      <Section title="Background">
        <BackgroundInspectorFields
          background={background}
          onChange={(next: Background) => mutateAndScheduleSave(
            () => editorStore.getState().setBackground(next, applyScope),
          )}
          onChooseImage={onOpenBackgroundAsset}
        />
      </Section>
      <Section title="Text placement">
        <div role="group" aria-label="Text placement" className="grid grid-cols-3 gap-2">
          {TEXT_PLACEMENTS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              className={editorUi.buttonSecondary}
              aria-label={`Text placement ${label}`}
              disabled={!hasPlaceableText(screen)}
              onClick={() => mutateAndSave(() => editorStore.getState().placeText(value, applyScope))}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="text-[length:var(--editor-font-label-size)] leading-4 text-[color:var(--editor-color-text-secondary)]">
          {hasPlaceableText(screen)
            ? "One-shot preset: writes positions once and isn't stored on the screen."
            : "This screen has no visible, unlocked text layer to place."}
        </p>
      </Section>
    </>
  );
}
