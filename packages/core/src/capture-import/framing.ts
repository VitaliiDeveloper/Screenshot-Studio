// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import {
  artboardTargetStatus,
  findStoreTarget,
  leadStoreSizeId,
  type StoreSpecs,
} from "@screenshot-studio/core/export";
import { deviceFramePreset, type DeviceFrameId, type ScreenPlacement } from "@screenshot-studio/core/model";

// Android phones capture at 20:9 and taller, while Google Play accepts at most 2:1.
const FRAMES: Readonly<Record<string, DeviceFrameId>> = { "android/phone": "phone-pinhole-dark" };
// The frame's shadow falls outside its box, so the box keeps a margin from every artboard edge.
const MARGIN = 0.08;

export interface CaptureFraming {
  artboard: { width: number; height: number };
  frame: { deviceType: DeviceFrameId; x: number; y: number; width: number; height: number };
}

/**
 * A capture taller than every size its family exports cannot be the artboard, so it goes whole into
 * the family's phone frame on a lead-size artboard. Null keeps the capture size as the artboard.
 */
export function captureFraming(
  capture: Pick<ScreenPlacement, "platform" | "device"> & { width: number; height: number },
  specs: StoreSpecs,
): CaptureFraming | null {
  const deviceType = FRAMES[`${capture.platform}/${capture.device}`];
  if (!deviceType) return null;
  const lead = findStoreTarget(
    specs,
    capture.platform,
    capture.device,
    leadStoreSizeId(specs, capture.platform, capture.device),
  );
  const taller = capture.height * lead.width > lead.height * capture.width;
  if (!taller || artboardTargetStatus(capture, lead).kind !== "invalid") return null;

  const { aspectRatio } = deviceFramePreset(deviceType).recipe.spec;
  const margin = Math.round(Math.min(lead.width, lead.height) * MARGIN);
  const height = Math.floor(Math.min(lead.height - 2 * margin, (lead.width - 2 * margin) / aspectRatio));
  const width = Math.floor(height * aspectRatio);
  return {
    artboard: { width: lead.width, height: lead.height },
    frame: {
      deviceType,
      x: Math.floor((lead.width - width) / 2),
      y: Math.floor((lead.height - height) / 2),
      width,
      height,
    },
  };
}
