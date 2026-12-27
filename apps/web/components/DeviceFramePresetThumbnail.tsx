// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
"use client";

import { Layer, Stage } from "react-konva";
import {
  elementToNodeConfig,
  type ImageCache,
  type NodeConfig,
} from "@screenshot-studio/core/engine";
import type {
  DeviceFrameElement,
  DeviceFramePreset,
} from "@screenshot-studio/core/model";
import { renderNodeConfigChild } from "./editor-stage/stage-node";

export const THUMBNAIL_WIDTH = 160;
export const THUMBNAIL_HEIGHT = 120;
const THUMBNAIL_PADDING = 8;
/** Slim devices are enlarged until their short side reaches this and cropped away from the camera end. */
const THUMBNAIL_MIN_SHORT_SIDE = 72;
export const THUMBNAIL_SCREEN_ASSET_URL = "screenshot-studio:frame-thumbnail-screen";

type ElementToNodeConfig = (
  element: DeviceFrameElement,
  context: { images?: ImageCache },
) => NodeConfig;

function cameraAnchor(preset: DeviceFramePreset): { x: number; y: number } {
  const { camera, spec } = preset.recipe;
  if (camera) return { x: camera.xFrac, y: camera.yFrac };
  if (spec.notch) return { x: 0.5, y: spec.notch.topFrac };
  return { x: 0.5, y: 0 };
}

/** Centers the device on an axis it fits; otherwise keeps the camera end in view. */
function axisOffset(stage: number, size: number, anchor: number): number {
  if (size <= stage - THUMBNAIL_PADDING * 2 || anchor === 0.5) return (stage - size) / 2;
  return anchor < 0.5 ? THUMBNAIL_PADDING : stage - THUMBNAIL_PADDING - size;
}

export function deviceFrameThumbnailNodeConfig(
  preset: DeviceFramePreset,
  screen?: HTMLImageElement,
  mapElement: ElementToNodeConfig = elementToNodeConfig,
): NodeConfig {
  const aspectRatio = preset.recipe.spec.aspectRatio;
  const availableWidth = THUMBNAIL_WIDTH - THUMBNAIL_PADDING * 2;
  const availableHeight = THUMBNAIL_HEIGHT - THUMBNAIL_PADDING * 2;
  const fitWidth = Math.min(availableWidth, availableHeight * aspectRatio);
  const fitHeight = fitWidth / aspectRatio;
  const anchor = cameraAnchor(preset);
  const zoom = Math.max(1, THUMBNAIL_MIN_SHORT_SIDE / Math.min(fitWidth, fitHeight));
  const width = fitWidth * zoom;
  const height = fitHeight * zoom;
  const element: DeviceFrameElement = {
    id: `thumbnail-${preset.id}`,
    type: "device-frame",
    x: axisOffset(THUMBNAIL_WIDTH, width, anchor.x),
    y: axisOffset(THUMBNAIL_HEIGHT, height, anchor.y),
    width,
    height,
    rotation: 0,
    opacity: 1,
    locked: true,
    visible: true,
    deviceType: preset.id,
    assetUrl: screen ? THUMBNAIL_SCREEN_ASSET_URL : undefined,
    fit: "cover",
  };
  return mapElement(
    element,
    screen ? { images: new Map([[THUMBNAIL_SCREEN_ASSET_URL, screen]]) } : {},
  );
}

/** Swatch colour for a preset's body finish; outline and frameless presets have no body to show. */
export function deviceFrameFinishColor(preset: DeviceFramePreset): string | undefined {
  if (preset.finish === "outline" || preset.finish === "frameless") return undefined;
  return preset.recipe.outline?.color ?? preset.recipe.spec.bezelColor;
}

let demoScreen: HTMLImageElement | undefined;

/**
 * A neutral mid-tone screen drawn through the renderer's own image path, so dark cameras and light or
 * frameless bodies both read against it. Konva draws any canvas image source; fitting reads only
 * width and height.
 */
function thumbnailDemoScreen(): HTMLImageElement | undefined {
  if (demoScreen || typeof document === "undefined") return demoScreen;
  const canvas = document.createElement("canvas");
  canvas.width = 90;
  canvas.height = 195;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const gradient = context.createLinearGradient(0, 0, 0, canvas.height);
  gradient.addColorStop(0, "#CBD5E1");
  gradient.addColorStop(1, "#94A3B8");
  context.fillStyle = gradient;
  context.fillRect(0, 0, canvas.width, canvas.height);
  demoScreen = canvas as unknown as HTMLImageElement;
  return demoScreen;
}

export function DeviceFramePresetThumbnail({ preset }: { preset: DeviceFramePreset }) {
  const nodeConfig = deviceFrameThumbnailNodeConfig(preset, thumbnailDemoScreen());
  return (
    <div
      aria-hidden="true"
      className="flex h-[120px] w-full items-center justify-center overflow-hidden rounded-lg bg-[var(--editor-color-surface-muted)]"
    >
      <Stage width={THUMBNAIL_WIDTH} height={THUMBNAIL_HEIGHT} listening={false}>
        <Layer listening={false}>
          {renderNodeConfigChild(nodeConfig, preset.id, false)}
        </Layer>
      </Stage>
    </div>
  );
}

export function DeviceFrameFinishSwatch({ preset }: { preset: DeviceFramePreset }) {
  const color = deviceFrameFinishColor(preset);
  if (!color) return null;
  return (
    <span
      aria-hidden="true"
      data-finish-swatch={preset.finish}
      className="inline-block size-2.5 shrink-0 rounded-full border border-[var(--editor-color-border-strong)]"
      style={{ backgroundColor: color }}
    />
  );
}
