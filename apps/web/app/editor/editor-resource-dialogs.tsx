// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
"use client";

import type { ResourceDialogState } from "@web/lib/editor/editor-workspace";
import type { StoreSpecs } from "@screenshot-studio/core/export";
import type { ProjectIssue } from "@screenshot-studio/core/validation";
import { AssetPickerDialog } from "@web/components/AssetPickerDialog";
import { FontManagerDialog } from "@web/components/FontManagerDialog";
import { LocaleManagerDialog } from "@web/components/LocaleManagerDialog";
import { ProjectImagesDialog } from "@web/components/ProjectImagesDialog";
import { StoresDialog } from "@web/components/StoresDialog";
import { TemplateLibraryDialog } from "@web/components/TemplateLibraryDialog";
import { ThemeManagerDialog } from "@web/components/ThemeManagerDialog";
import type { CachedAssetDimensions } from "@web/components/asset-picker-model";

interface EditorResourceDialogsProps {
  dialog: ResourceDialogState | null;
  localeDialogOpen: boolean;
  specs: StoreSpecs;
  issues: readonly ProjectIssue[];
  cacheImage(assetUrl: string): Promise<CachedAssetDimensions | null>;
  closeDialog(): void;
  closeLocaleDialog(): void;
}

export function EditorResourceDialogs({
  dialog,
  localeDialogOpen,
  specs,
  issues,
  cacheImage,
  closeDialog,
  closeLocaleDialog,
}: EditorResourceDialogsProps) {
  return (
    <>
      <FontManagerDialog open={dialog?.kind === "fonts"} onClose={closeDialog} />
      {dialog?.kind === "themes" ? <ThemeManagerDialog onClose={closeDialog} /> : null}
      {dialog?.kind === "templates" ? <TemplateLibraryDialog specs={specs} onClose={closeDialog} /> : null}
      {dialog?.kind === "screenshot-assets" ? (
        <AssetPickerDialog elementType="screenshot" cacheAsset={cacheImage} onClose={closeDialog} />
      ) : null}
      {dialog?.kind === "image-assets" ? (
        <AssetPickerDialog elementType="image" cacheAsset={cacheImage} onClose={closeDialog} />
      ) : null}
      {dialog?.kind === "background-assets" ? (
        <AssetPickerDialog elementType="background" cacheAsset={cacheImage} onClose={closeDialog} />
      ) : null}
      {dialog?.kind === "store-badge-assets" ? (
        <AssetPickerDialog elementType="store-badge" cacheAsset={cacheImage} onClose={closeDialog} />
      ) : null}
      {dialog?.kind === "mockup-screenshot-assets" || dialog?.kind === "replace-device-frame-asset" ? (
        <AssetPickerDialog
          elementType="device-frame"
          targetDeviceFrame={dialog.kind === "replace-device-frame-asset" ? dialog.target : undefined}
          cacheAsset={cacheImage}
          onClose={closeDialog}
        />
      ) : null}
      {dialog?.kind === "replace-media-asset" ? (
        <AssetPickerDialog
          elementType={dialog.target.elementType}
          targetMedia={dialog.target}
          cacheAsset={cacheImage}
          onClose={closeDialog}
        />
      ) : null}
      {dialog?.kind === "project-images" ? (
        <ProjectImagesDialog artwork={dialog.artwork} cacheAsset={cacheImage} onClose={closeDialog} />
      ) : null}
      {dialog?.kind === "stores" ? <StoresDialog onClose={closeDialog} /> : null}
      {localeDialogOpen ? <LocaleManagerDialog issues={issues} specs={specs} onClose={closeLocaleDialog} /> : null}
    </>
  );
}
