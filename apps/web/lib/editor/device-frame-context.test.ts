// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { createDeviceFrameElement, deviceFramePreset, type DeviceFrameId, type Screen } from "@screenshot-studio/core/model";
import { defaultDeviceFrameInputForScreen, deviceFrameContextForScreen } from "./device-frame-context";

type ScreenContext = Pick<Screen, "platform" | "device" | "artboard">;

const screen = (platform: string, device: string, width: number, height: number) =>
  ({ platform, device, artboard: { width, height } }) as ScreenContext;

describe("device-frame insertion context", () => {
  it.each<[ScreenContext, DeviceFrameId]>([
    [screen("apple", "iphone", 2622, 1206), "phone-island-dark-landscape"],
    [screen("android", "phone", 2424, 1080), "phone-pinhole-dark-landscape"],
    [screen("web", "mobile", 1600, 900), "phone-island-dark-landscape"],
    [screen("apple", "ipad", 2752, 2064), "tablet-slim-silver-landscape"],
    [screen("android", "tablet-7", 2560, 1600), "tablet-widescreen-dark-landscape"],
    [screen("android", "tablet-10", 2560, 1600), "tablet-widescreen-dark-landscape"],
    [screen("web", "tablet", 2048, 1536), "tablet-slim-silver-landscape"],
  ])("inserts and recommends a realistic landscape frame on a landscape %o artboard", (context, expected) => {
    expect(deviceFrameContextForScreen(context)).toMatchObject({
      insertionPresetId: expected,
      recommendedPresetId: expected,
    });
    expect(deviceFramePreset(expected).tags).toEqual(expect.arrayContaining(["realistic", "landscape"]));
    const frame = createDeviceFrameElement(defaultDeviceFrameInputForScreen(context));
    expect(frame.deviceType).toBe(expected);
    expect(frame.width).toBeGreaterThan(frame.height);
  });

  it("keeps the upright defaults on portrait and square artboards and for families without a landscape variant", () => {
    expect(deviceFrameContextForScreen(screen("apple", "iphone", 1206, 2622)).insertionPresetId).toBe("phone-modern-dark");
    expect(deviceFrameContextForScreen(screen("apple", "ipad", 2064, 2752)).insertionPresetId).toBe("tablet-rounded-light");
    expect(deviceFrameContextForScreen(screen("android", "tablet-10", 2000, 2000)).insertionPresetId).toBe("tablet-rounded-light");
    expect(deviceFrameContextForScreen(screen("web", "desktop", 1920, 1080)).insertionPresetId).toBe("browser-dark");
    expect(deviceFrameContextForScreen(screen("apple", "tvos", 3840, 2160)).insertionPresetId).toBe("display-stand");
  });
});
