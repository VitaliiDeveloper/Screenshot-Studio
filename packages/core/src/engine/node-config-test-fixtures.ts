// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { DeviceFrameElement } from "@screenshot-studio/core/model";
import type { ImageCache } from "./node-config.js";

// Device-frame fixtures shared by the node-config device-frame test files.

export const frame: DeviceFrameElement = {
  id: "df1", type: "device-frame", x: 100, y: 50, width: 1000, height: 1000,
  rotation: 0, opacity: 1, locked: false, visible: true,
  deviceType: "iphone", assetUrl: "hero.png", fit: "cover",
};

// A 400×400 stub — only width/height are read by the mapper.
export const frameStub = { width: 400, height: 400 } as unknown as HTMLImageElement;
export const frameCache: ImageCache = new Map([["hero.png", frameStub]]);
