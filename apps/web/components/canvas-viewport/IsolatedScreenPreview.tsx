// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
"use client";

import type { ImageCache } from "@screenshot-studio/core/assets";
import type { StoreSpecs } from "@screenshot-studio/core/export";
import type { ProjectIssue } from "@screenshot-studio/core/validation";
import type { Screen } from "@screenshot-studio/core/model";
import type { WorkspaceView } from "@web/lib/editor/editor-workspace";
import { editorStore } from "@web/lib/editor/editor-store";
import { cx } from "@web/components/editor-ui";
import { EditorStage } from "@web/components/EditorStage";
import { ScreenPreviewMetadata, ScreenPreviewTitle } from "./ScreenPreviewLabels";

/** One artboard with its labels; in Overview an inactive artboard is a button that activates it. */
export function IsolatedScreenPreview({
  screen,
  active,
  outgoing = false,
  connected,
  view,
  images,
  zoom,
  issues,
  specs,
}: {
  screen: Screen;
  active: boolean;
  /** The Focus screen being replaced: shown under the incoming one, out of reach while it fades in. */
  outgoing?: boolean;
  connected: boolean;
  view: WorkspaceView;
  images: ImageCache;
  zoom: number;
  issues?: readonly ProjectIssue[];
  specs?: StoreSpecs;
}) {
  const selectable = !active && view === "overview";
  const previewWidth = screen.artboard.width * zoom;
  return (
    <div
      data-testid="artboard-preview-item"
      data-artboard-screen-id={screen.id}
      inert={outgoing}
      aria-hidden={outgoing || undefined}
      className="min-w-0 shrink-0"
      style={{ width: previewWidth }}
    >
      {/* Labels are text on the bare canvas: the outgoing ones clear at once so they never overlap. */}
      <ScreenPreviewTitle screen={screen} active={active} className={outgoing ? "invisible" : undefined} />
      <div
        role={selectable ? "button" : undefined}
        tabIndex={selectable ? 0 : undefined}
        aria-label={selectable ? `Edit ${screen.name}` : undefined}
        data-screen-id={screen.id}
        className={cx(
          "relative bg-[var(--editor-color-artboard)] shadow-[0_8px_28px_rgba(15,23,42,0.12)] transition-shadow duration-200 ease-[var(--editor-motion-ease)] motion-reduce:transition-none",
          active ? "ring-2 ring-[var(--editor-color-selection)] ring-offset-2 ring-offset-[color:var(--editor-color-canvas)]" : "ring-1 ring-[var(--editor-color-border-strong)]",
          selectable && "cursor-pointer hover:shadow-[0_12px_34px_rgba(15,23,42,0.16)]",
        )}
        onClick={() => {
          if (selectable) editorStore.getState().selectScreen(screen.id);
        }}
        onKeyDown={(event) => {
          if (selectable && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            editorStore.getState().selectScreen(screen.id);
          }
        }}
      >
        <EditorStage
          images={images}
          zoom={zoom}
          issues={issues}
          screenId={screen.id}
          interactive={connected ? false : active}
        />
      </div>
      {/* An Overview row shares one size, named once in its header; the caption is for a lone Focus screen. */}
      {view === "focus" ? (
        <ScreenPreviewMetadata screen={screen} specs={specs} className={outgoing ? "invisible" : undefined} />
      ) : null}
    </div>
  );
}
