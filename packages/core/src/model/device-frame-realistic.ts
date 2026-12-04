// SPDX-License-Identifier: Apache-2.0
import {
  landscapeGeometry,
  recipeFromPhysicalGeometry,
  type PhysicalDeviceGeometry,
} from "./device-frame-geometry.js";
import { shadow } from "./device-frame-specs.js";
import type { DeviceFrameRecipe } from "./device-frame-types.js";

/**
 * Realistic, brand-neutral device classes in millimetres. Each display matches the native
 * screenshot proportions of its class, so a full-screen capture fills the slot under `cover`
 * without visible cropping. These are generic drawings of a device class, never a specific
 * manufacturer's artwork; users who need official bezels supply them as project images
 * (docs/device-frames.md). Each `-landscape` variant is the same device turned a quarter turn, so its
 * slot matches the class's native landscape capture.
 */
const glass = "#050506";

interface Finish {
  readonly rim: string;
  readonly buttons: string;
}

const graphite: Finish = { rim: "#3A3B3F", buttons: "#2C2D30" };
const silver: Finish = { rim: "#C9CACE", buttons: "#B4B6BA" };

/** ~6.3" flagship phone with a floating pill cutout; display 2.174:1 (1206 x 2622 captures). */
function islandPhone(finish: Finish): PhysicalDeviceGeometry {
  return {
    body: { width: 71.5, height: 149.6, cornerRadius: 12 },
    display: { width: 66.6, height: 144.8, cornerRadius: 9.6 },
    bezelColor: glass,
    rim: { width: 0.9, color: finish.rim },
    buttonDepth: 0.45,
    buttons: [
      { edge: "left", start: 31, length: 7.5 },
      { edge: "left", start: 47, length: 12 },
      { edge: "left", start: 62.5, length: 12 },
      { edge: "right", start: 49, length: 18 },
    ],
    buttonColor: finish.buttons,
    camera: { kind: "pill", width: 20.7, height: 6.1, centerY: 7.25, color: "#000000" },
    shadow,
  };
}

/** ~6.3" Android flagship phone with a centered hole-punch camera; display 20:9 (1080 x 2424). */
function pinholePhone(finish: Finish): PhysicalDeviceGeometry {
  return {
    body: { width: 72, height: 152.8, cornerRadius: 11 },
    display: { width: 65, height: 145.9, cornerRadius: 7.6 },
    bezelColor: glass,
    rim: { width: 0.8, color: finish.rim },
    buttonDepth: 0.5,
    buttons: [
      { edge: "right", start: 43, length: 10 },
      { edge: "right", start: 58, length: 22 },
    ],
    buttonColor: finish.buttons,
    camera: { kind: "circle", width: 3.3, height: 3.3, centerY: 7.3, color: "#000000" },
    shadow,
  };
}

/** ~13" slim-bezel tablet; display 3:4 (2064 x 2752 captures). */
function slimTablet(finish: Finish): PhysicalDeviceGeometry {
  return {
    body: { width: 215.5, height: 281.6, cornerRadius: 14.5 },
    display: { width: 198.6, height: 264.8, cornerRadius: 6 },
    bezelColor: glass,
    rim: { width: 0.7, color: finish.rim },
    buttonDepth: 0.5,
    buttons: [
      { edge: "top", start: 175, length: 20 },
      { edge: "right", start: 22, length: 14 },
      { edge: "right", start: 40, length: 14 },
    ],
    buttonColor: finish.buttons,
    camera: { kind: "circle", width: 2.2, height: 2.2, centerY: 4.2, color: "#1C1D20" },
    shadow,
  };
}

/** ~11" widescreen Android tablet in portrait; display 10:16 (1600 x 2560 captures). */
function widescreenTablet(finish: Finish): PhysicalDeviceGeometry {
  return {
    body: { width: 169, height: 258, cornerRadius: 13 },
    display: { width: 147.2, height: 235.6, cornerRadius: 2.5 },
    bezelColor: glass,
    rim: { width: 0.7, color: finish.rim },
    buttonDepth: 0.5,
    buttons: [
      { edge: "right", start: 30, length: 12 },
      { edge: "right", start: 50, length: 22 },
    ],
    buttonColor: finish.buttons,
    camera: { kind: "circle", width: 2.4, height: 2.4, centerY: 5.45, color: "#1C1D20" },
    shadow,
  };
}

export const REALISTIC_DEVICE_GEOMETRY = {
  "phone-island-dark": islandPhone(graphite),
  "phone-island-silver": islandPhone(silver),
  "phone-pinhole-dark": pinholePhone(graphite),
  "phone-pinhole-silver": pinholePhone(silver),
  "tablet-slim-dark": slimTablet(graphite),
  "tablet-slim-silver": slimTablet(silver),
  "tablet-widescreen-dark": widescreenTablet(graphite),
  "phone-island-dark-landscape": landscapeGeometry(islandPhone(graphite)),
  "phone-island-silver-landscape": landscapeGeometry(islandPhone(silver)),
  "phone-pinhole-dark-landscape": landscapeGeometry(pinholePhone(graphite)),
  "phone-pinhole-silver-landscape": landscapeGeometry(pinholePhone(silver)),
  "tablet-slim-dark-landscape": landscapeGeometry(slimTablet(graphite)),
  "tablet-slim-silver-landscape": landscapeGeometry(slimTablet(silver)),
  "tablet-widescreen-dark-landscape": landscapeGeometry(widescreenTablet(graphite)),
} as const satisfies Record<string, PhysicalDeviceGeometry>;

export type RealisticDeviceFrameId = keyof typeof REALISTIC_DEVICE_GEOMETRY;

export const realisticRecipes = Object.fromEntries(
  Object.entries(REALISTIC_DEVICE_GEOMETRY).map(([id, geometry]) => [id, recipeFromPhysicalGeometry(geometry)]),
) as Record<RealisticDeviceFrameId, DeviceFrameRecipe>;
