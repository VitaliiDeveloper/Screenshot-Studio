// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type {
  DeviceFrameButtonRecipe,
  DeviceFrameCameraRecipe,
  DeviceFrameRecipe,
  DeviceFrameShadowRecipe,
} from "./device-frame-types.js";

/**
 * Physical, brand-neutral description of a device class in millimetres. Realistic presets are
 * authored in physical units so their proportions can be checked against published body and display
 * dimensions, then normalized into the box-relative recipe the shared renderer consumes. The display
 * is centered on the body; buttons are measured along the body edge from its top (left/right edges)
 * or left (top/bottom edges) end.
 */
export interface PhysicalDeviceGeometry {
  readonly body: { readonly width: number; readonly height: number; readonly cornerRadius: number };
  readonly display: { readonly width: number; readonly height: number; readonly cornerRadius: number };
  readonly bezelColor: string;
  readonly rim: { readonly width: number; readonly color: string };
  /** How far buttons stand proud of the body. */
  readonly buttonDepth: number;
  readonly buttons: readonly {
    readonly edge: DeviceFrameButtonRecipe["edge"];
    readonly start: number;
    readonly length: number;
  }[];
  readonly buttonColor: string;
  /**
   * Front camera or cutout. `centerY` is measured from the body top and `centerX` from the body
   * left; an omitted `centerX` centers it horizontally, as on every portrait device.
   */
  readonly camera: {
    readonly kind: DeviceFrameCameraRecipe["kind"];
    readonly width: number;
    readonly height: number;
    readonly centerX?: number;
    readonly centerY: number;
    readonly color: string;
  };
  readonly shadow: DeviceFrameShadowRecipe;
}

/** The body-to-box gap on each edge, where buttons stand proud, and the box that holds both. */
function physicalBox(device: PhysicalDeviceGeometry) {
  const edges = new Set(device.buttons.map(({ edge }) => edge));
  const proud = (edge: DeviceFrameButtonRecipe["edge"]) => edges.has(edge) ? device.buttonDepth : 0;
  const inset = { top: proud("top"), right: proud("right"), bottom: proud("bottom"), left: proud("left") };
  return {
    inset,
    width: device.body.width + inset.left + inset.right,
    height: device.body.height + inset.top + inset.bottom,
  };
}

/** Where each edge of a portrait device ends up after a quarter turn counter-clockwise. */
const LANDSCAPE_EDGE = {
  top: "left",
  right: "top",
  bottom: "right",
  left: "bottom",
} as const satisfies Record<DeviceFrameButtonRecipe["edge"], DeviceFrameButtonRecipe["edge"]>;

/**
 * The same physical device turned a quarter turn counter-clockwise, so its top edge and front camera
 * sit on the left, as a phone or tablet is usually held for landscape capture. The display, body,
 * buttons, and camera rotate rigidly. The shadow keeps its physical blur and offset (it still falls
 * downwards), so a landscape frame drawn at the same device scale casts the portrait frame's shadow.
 */
export function landscapeGeometry(device: PhysicalDeviceGeometry): PhysicalDeviceGeometry {
  const portraitWidth = device.body.width;
  const turned: PhysicalDeviceGeometry = {
    ...device,
    body: { ...device.body, width: device.body.height, height: device.body.width },
    display: { ...device.display, width: device.display.height, height: device.display.width },
    buttons: device.buttons.map(({ edge, start, length }) => ({
      edge: LANDSCAPE_EDGE[edge],
      // Left and right edges are measured from the top, which becomes the left end of the new
      // bottom and top edges; top and bottom edges are measured from the left, which turns to the
      // bottom end of the new left and right edges.
      start: edge === "left" || edge === "right" ? start : portraitWidth - start - length,
      length,
    })),
    camera: {
      kind: device.camera.kind,
      width: device.camera.height,
      height: device.camera.width,
      centerX: device.camera.centerY,
      centerY: portraitWidth - (device.camera.centerX ?? portraitWidth / 2),
      color: device.camera.color,
    },
  };
  const portraitBox = physicalBox(device);
  const landscapeBox = physicalBox(turned);
  const widthScale = portraitBox.width / landscapeBox.width;
  return {
    ...turned,
    shadow: {
      ...device.shadow,
      blurFrac: device.shadow.blurFrac * widthScale,
      offsetXFrac: device.shadow.offsetXFrac * widthScale,
      offsetYFrac: device.shadow.offsetYFrac * portraitBox.height / landscapeBox.height,
    },
  };
}

/** Normalizes physical geometry into a box-relative recipe whose box also holds the buttons. */
export function recipeFromPhysicalGeometry(device: PhysicalDeviceGeometry): DeviceFrameRecipe {
  const { inset, width: boxWidth, height: boxHeight } = physicalBox(device);
  const bezelX = (device.body.width - device.display.width) / 2;
  const bezelY = (device.body.height - device.display.height) / 2;
  const cameraCenterY = inset.top + device.camera.centerY;
  const cameraCenterX = inset.left + (device.camera.centerX ?? device.body.width / 2);

  return {
    spec: {
      aspectRatio: boxWidth / boxHeight,
      bezelColor: device.bezelColor,
      frameCornerRadius: device.body.cornerRadius / boxWidth,
      slotInset: {
        top: (inset.top + bezelY) / boxHeight,
        right: (inset.right + bezelX) / boxWidth,
        bottom: (inset.bottom + bezelY) / boxHeight,
        left: (inset.left + bezelX) / boxWidth,
      },
      slotCornerRadius: device.display.cornerRadius / device.display.width,
    },
    shadow: device.shadow,
    bodyInset: {
      top: inset.top / boxHeight,
      right: inset.right / boxWidth,
      bottom: inset.bottom / boxHeight,
      left: inset.left / boxWidth,
    },
    outline: { color: device.rim.color, widthFrac: device.rim.width / boxWidth, insetFrac: 0 },
    buttons: device.buttons.map(({ edge, start, length }) => {
      const vertical = edge === "left" || edge === "right";
      return {
        edge,
        startFrac: (start + (vertical ? inset.top : inset.left)) / (vertical ? boxHeight : boxWidth),
        lengthFrac: length / (vertical ? boxHeight : boxWidth),
        color: device.buttonColor,
      };
    }),
    camera: {
      kind: device.camera.kind,
      color: device.camera.color,
      xFrac: cameraCenterX / boxWidth,
      yFrac: cameraCenterY / boxHeight,
      widthFrac: device.camera.width / boxWidth,
      heightFrac: device.camera.height / boxHeight,
    },
  };
}
