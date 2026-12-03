// SPDX-License-Identifier: Apache-2.0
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
  /** Front camera or cutout, horizontally centered; `centerY` is measured from the body top. */
  readonly camera: {
    readonly kind: DeviceFrameCameraRecipe["kind"];
    readonly width: number;
    readonly height: number;
    readonly centerY: number;
    readonly color: string;
  };
  readonly shadow: DeviceFrameShadowRecipe;
}

/** Normalizes physical geometry into a box-relative recipe whose box also holds the buttons. */
export function recipeFromPhysicalGeometry(device: PhysicalDeviceGeometry): DeviceFrameRecipe {
  const edges = new Set(device.buttons.map(({ edge }) => edge));
  const proud = (edge: DeviceFrameButtonRecipe["edge"]) => edges.has(edge) ? device.buttonDepth : 0;
  const inset = { top: proud("top"), right: proud("right"), bottom: proud("bottom"), left: proud("left") };
  const boxWidth = device.body.width + inset.left + inset.right;
  const boxHeight = device.body.height + inset.top + inset.bottom;
  const bezelX = (device.body.width - device.display.width) / 2;
  const bezelY = (device.body.height - device.display.height) / 2;
  const cameraCenterY = inset.top + device.camera.centerY;
  const bodyCenterX = inset.left + device.body.width / 2;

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
      xFrac: bodyCenterX / boxWidth,
      yFrac: cameraCenterY / boxHeight,
      widthFrac: device.camera.width / boxWidth,
      heightFrac: device.camera.height / boxHeight,
    },
  };
}
