// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
"use client";

import { useMemo, useState } from "react";
import { useStore } from "zustand";
import {
  ArrowLeft,
  Box,
  BadgeCheck,
  Image as ImageIcon,
  RectangleHorizontal,
  Search,
  Smartphone,
  Sparkles,
  Star,
  Type,
  X,
} from "lucide-react";
import { preferredAuthoringFont, type Element } from "@screenshot-studio/core/model";
import type { ImageCache } from "@screenshot-studio/core/assets";
import type { StoreSpecs } from "@screenshot-studio/core/export";
import type { ProjectIssue } from "@screenshot-studio/core/validation";
import { createBadgePrimitive, createDeviceFrameElement, createIconElement, createShapeElement, createTextElement } from "@screenshot-studio/core/model";
import {
  type ResourceDialog,
  type WorkspacePanel,
  type WorkspaceView,
} from "@web/lib/editor/editor-workspace";
import {
  ADD_CATEGORIES,
  filterAddCatalog,
  type AddCatalogItem,
} from "@web/lib/editor/add-catalog";
import { defaultDeviceFrameInputForScreen } from "@web/lib/editor/device-frame-context";
import { editorStore } from "@web/lib/editor/editor-store";
import { mutateAndSave } from "@web/lib/editor/mutate-and-save";
import { ScreensSection } from "./ScreensSection";
import { cx, editorUi } from "./editor-ui";

const catalogIcons = {
  text: Type,
  shape: RectangleHorizontal,
  icon: Sparkles,
  "rating-badge": Star,
  "as-seen-on-badge": BadgeCheck,
  "store-badge": ImageIcon,
  screenshot: ImageIcon,
  image: ImageIcon,
  "device-frame": Smartphone,
  "device-frame-image": Smartphone,
  components: Box,
} as const;

export function PanelHeader({
  title,
  onClose,
  backLabel,
}: {
  title: string;
  onClose: () => void;
  backLabel?: string;
}) {
  return (
    <header className="flex min-h-14 items-center justify-between border-b border-[var(--editor-color-border)] px-3">
      <h2 className="text-sm font-semibold tracking-tight text-[color:var(--editor-color-text-strong)]">{title}</h2>
      <button
        type="button"
        aria-label={backLabel ?? `Close ${title.toLowerCase()} panel`}
        title={backLabel}
        className={editorUi.compactIconButton}
        onClick={onClose}
      >
        {backLabel ? <ArrowLeft size={16} strokeWidth={1.9} /> : <X size={16} strokeWidth={1.9} />}
      </button>
    </header>
  );
}

function AddCatalogRow({ item, onAction }: { item: AddCatalogItem; onAction: (item: AddCatalogItem) => void }) {
  const Icon = catalogIcons[item.id];
  const unavailable = item.action === "unavailable";
  return (
    <button
      type="button"
      aria-label={item.action === "insert-text" ? "+ Text" : item.action === "insert-shape" ? "+ Shape" : item.label}
      disabled={unavailable}
      className={cx(
        "group flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--editor-color-focus)]",
        unavailable ? "cursor-not-allowed text-[color:var(--editor-color-text-subtle)]" : "text-[color:var(--editor-color-text-default)] hover:bg-[var(--editor-color-surface-muted)] hover:text-[color:var(--editor-color-text-strong)]",
      )}
      title={item.hint}
      onClick={() => onAction(item)}
    >
      <Icon size={18} strokeWidth={1.75} className="shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium">{item.label}</span>
        {item.hint ? <span className="block truncate text-[10px] text-[color:var(--editor-color-text-muted)]">{item.hint}</span> : null}
      </span>
      {item.shortcut ? <kbd className="text-[10px] font-medium text-[color:var(--editor-color-text-muted)]">{item.shortcut}</kbd> : null}
    </button>
  );
}

function AddPanel({
  onOpenDialog,
}: {
  onOpenDialog: (dialog: ResourceDialog) => void;
}) {
  const [query, setQuery] = useState("");
  const defaultFont = useStore(editorStore, (state) => state.project?.fonts[0]);
  const activeScreen = useStore(editorStore, (state) =>
    state.project?.layouts.find((layout) => layout.id === state.activeLayoutId)?.screens
      .find((screen) => screen.id === state.activeScreenId),
  );
  const activeDirection = activeScreen?.direction ?? "ltr";
  const items = useMemo(() => filterAddCatalog(query), [query]);

  const insert = (element: Element) => {
    mutateAndSave(() => editorStore.getState().addElement(element));
  };

  const onAction = (item: AddCatalogItem) => {
    const authoringFont = preferredAuthoringFont(defaultFont ? [defaultFont] : []);
    switch (item.action) {
      case "insert-text":
        insert(createTextElement({ font: authoringFont, direction: activeDirection }));
        break;
      case "insert-shape":
        insert(createShapeElement());
        break;
      case "insert-icon":
        insert(createIconElement());
        break;
      case "insert-badge":
        insert(createBadgePrimitive({
          kind: item.id === "rating-badge" ? "rating" : "as-seen-on",
          font: authoringFont,
        }));
        break;
      case "insert-device-frame":
        insert(createDeviceFrameElement(defaultDeviceFrameInputForScreen(activeScreen)));
        break;
      case "open-templates":
        onOpenDialog("templates");
        break;
      case "open-asset-picker":
        if (item.id === "screenshot") onOpenDialog("screenshot-assets");
        else if (item.id === "image") onOpenDialog("image-assets");
        else if (item.id === "device-frame-image") onOpenDialog("mockup-screenshot-assets");
        break;
      case "open-store-badge-picker":
        onOpenDialog("store-badge-assets");
        break;
      case "unavailable":
        break;
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-[var(--editor-color-border)] p-3">
        <label className="relative block">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[color:var(--editor-color-text-subtle)]" size={15} strokeWidth={1.9} />
          <input
            type="search"
            aria-label="Search add catalog"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search add…"
            className="h-10 w-full rounded-xl border border-[var(--editor-color-border)] bg-[var(--editor-color-surface)] pl-9 pr-3 text-xs text-[color:var(--editor-color-text)] shadow-sm outline-none transition-colors placeholder:text-[color:var(--editor-color-text-subtle)] hover:border-[var(--editor-color-border-strong)] focus:border-[var(--editor-color-focus-border)] focus:ring-2 focus:ring-[var(--editor-color-focus-subtle)]"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {ADD_CATEGORIES.map((category) => {
          const rows = items.filter((item) => item.category === category);
          if (rows.length === 0) return null;
          return (
            <section key={category} className="border-b border-[var(--editor-color-border-subtle)] py-3 last:border-b-0">
              <h3 className={`mb-1 px-2.5 ${editorUi.sectionLabel}`}>{category}</h3>
              {rows.map((item) => <AddCatalogRow key={item.id} item={item} onAction={onAction} />)}
            </section>
          );
        })}
        {items.length === 0 ? (
          <p className="px-3 py-8 text-center text-xs leading-5 text-[color:var(--editor-color-text-secondary)]">No elements match “{query}”.</p>
        ) : null}
      </div>
    </div>
  );
}

/** The contextual shelf opened from the permanent tool rail. */
export function LeftPanel({
  panel,
  images,
  view,
  specs,
  issues,
  onClose,
  onOpenAdd,
  onOpenDialog,
  onImportCaptures,
  searchOpen,
  onSearchOpenChange,
}: {
  panel: WorkspacePanel;
  images: ImageCache;
  view: WorkspaceView;
  specs: StoreSpecs;
  issues: readonly ProjectIssue[];
  onClose: () => void;
  onOpenAdd: () => void;
  onOpenDialog: (dialog: ResourceDialog) => void;
  onImportCaptures: () => void;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
}) {
  const title = panel === "structure" ? "Layers" : "Add";

  return (
    <aside className="flex h-full w-full shrink-0 flex-col overflow-hidden border-r border-[var(--editor-color-border)] bg-[var(--editor-color-surface)] shadow-xl shadow-slate-950/10 xl:shadow-[1px_0_0_rgba(15,23,42,0.02)]">
      <PanelHeader title={title} onClose={onClose} backLabel={panel === "add" ? "Back to layers" : undefined} />
      {panel === "structure" ? (
        <div className="editor-scroll-area min-h-0 flex-1 overflow-y-auto">
          <ScreensSection
            images={images}
            view={view}
            specs={specs}
            issues={issues}
            onOpenDialog={onOpenDialog}
            onImportCaptures={onImportCaptures}
            onOpenAdd={onOpenAdd}
            searchOpen={searchOpen}
            onSearchOpenChange={onSearchOpenChange}
          />
        </div>
      ) : null}
      {panel === "add" ? <AddPanel onOpenDialog={onOpenDialog} /> : null}
    </aside>
  );
}
