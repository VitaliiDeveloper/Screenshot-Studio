// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import type { DeviceFrameElement, DeviceFrameId } from "@screenshot-studio/core/model";
import { elementToNodeConfig } from "./node-config.js";
import type { ImageCache, NodeConfig } from "./node-types.js";

/**
 * Locks the exact node configs of every shipped preset except the landscape realistic variants,
 * which are authored on top of them. The shared renderer turns node configs into pixels
 * deterministically, so an unchanged config tree is the unit-level proof that existing frames (and
 * the golden images that contain them) keep their pixels while the recipe vocabulary and catalog
 * grow. Regenerating this snapshot is a deliberate visual change to shipped presets, never routine
 * maintenance.
 */
const BASELINE_PRESET_IDS = [
  "iphone", "android-phone", "tablet", "desktop", "laptop", "browser", "tv", "watch",
  "phone-modern-dark", "phone-modern-light", "phone-punch-hole-dark", "phone-outline",
  "frameless-phone", "tablet-rounded-dark", "tablet-rounded-light", "tablet-outline",
  "frameless-tablet", "browser-light", "browser-dark", "browser-minimal", "frameless-browser",
  "laptop-silver", "laptop-dark", "display-stand", "display-minimal", "tv-flat",
  "watch-rounded", "watch-square", "frameless-watch", "foldable", "foldable-tall", "phone-flip",
  "automotive-display", "xr-viewport", "phone-island-dark", "phone-island-silver",
  "phone-pinhole-dark", "phone-pinhole-silver", "tablet-slim-dark", "tablet-slim-silver",
  "tablet-widescreen-dark",
] as const satisfies readonly DeviceFrameId[];

const stub = { width: 1206, height: 2622 } as unknown as HTMLImageElement;
const images: ImageCache = new Map([["assets/shot.png", stub]]);

function serializable(node: NodeConfig): unknown {
  const config = Object.fromEntries(Object.entries(node.config).map(([key, value]) => (
    [key, value === stub ? "<image>" : value]
  )));
  return node.konva === "Group"
    ? { konva: node.konva, config, children: node.children.map(serializable) }
    : { ...node, config };
}

function frame(deviceType: DeviceFrameId, assetUrl?: string): DeviceFrameElement {
  return {
    id: `frame-${deviceType}`,
    type: "device-frame",
    x: 37,
    y: 91,
    width: 613,
    height: 1297,
    rotation: 0,
    opacity: 1,
    locked: false,
    visible: true,
    deviceType,
    ...(assetUrl ? { assetUrl } : {}),
    fit: "cover",
  };
}

describe("shipped device-frame presets", () => {
  it("keep byte-identical node configs with and without a screenshot", async () => {
    const baseline = Object.fromEntries(BASELINE_PRESET_IDS.map((id) => [id, {
      empty: serializable(elementToNodeConfig(frame(id), { images })),
      filled: serializable(elementToNodeConfig(frame(id, "assets/shot.png"), { images })),
    }]));
    await expect(`${JSON.stringify(baseline, null, 1)}\n`)
      .toMatchFileSnapshot("./__snapshots__/device-frame-baseline.json");
  });
});
