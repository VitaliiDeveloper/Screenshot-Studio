// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { NodeConfig } from "@screenshot-studio/core/engine";
import { deviceFramePreset, type DeviceFrameId } from "@screenshot-studio/core/model";
import {
  DeviceFrameFinishSwatch,
  THUMBNAIL_HEIGHT,
  THUMBNAIL_WIDTH,
  deviceFrameFinishColor,
  deviceFrameThumbnailNodeConfig,
} from "./DeviceFramePresetThumbnail.js";

Object.assign(globalThis, { React });
vi.mock("react-konva", () => ({ Layer: () => null, Stage: () => null }));
vi.mock("./editor-stage/stage-node.js", () => ({ renderNodeConfigChild: () => null }));

const screen = { width: 90, height: 195 } as HTMLImageElement;

function thumbnail(id: DeviceFrameId) {
  const group = deviceFrameThumbnailNodeConfig(deviceFramePreset(id), screen);
  if (group.konva !== "Group") throw new Error("expected a device-frame group");
  const origin = { x: group.config.x ?? 0, y: group.config.y ?? 0 };
  const children = group.children;
  const imageIndex = children.findIndex((child) => child.konva === "Image");
  const camera = children[children.length - 1]!;
  const box = camera.konva === "Ellipse"
    ? {
      x: origin.x + camera.config.x! - camera.config.radiusX!,
      y: origin.y + camera.config.y! - camera.config.radiusY!,
      width: camera.config.radiusX! * 2,
      height: camera.config.radiusY! * 2,
    }
    : {
      x: origin.x + (camera.config.x ?? 0),
      y: origin.y + (camera.config.y ?? 0),
      width: camera.config.width ?? 0,
      height: camera.config.height ?? 0,
    };
  return { children, imageIndex, camera, box };
}

describe("device frame picker thumbnails", () => {
  it.each<DeviceFrameId>([
    "phone-island-dark",
    "phone-island-silver-landscape",
    "phone-pinhole-dark",
    "phone-pinhole-silver-landscape",
    "phone-modern-dark",
  ])("%s paints a visible camera over a demo screen inside the card", (id) => {
    const { children, imageIndex, camera, box } = thumbnail(id);

    expect(children[imageIndex]).toMatchObject({ konva: "Image", config: { image: screen } });
    expect(children.some((child: NodeConfig) => child.konva === "Rect" && "dash" in child.config))
      .toBe(false);
    expect(children.indexOf(camera)).toBeGreaterThan(imageIndex);
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(2.5);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(THUMBNAIL_WIDTH);
    expect(box.y + box.height).toBeLessThanOrEqual(THUMBNAIL_HEIGHT);
  });

  it("draws Island, Pinhole, and Modern cameras with different shapes", () => {
    const island = thumbnail("phone-island-dark");
    const pinhole = thumbnail("phone-pinhole-dark");
    const modern = thumbnail("phone-modern-dark");

    expect(island.camera.konva).toBe("Rect");
    expect(pinhole.camera.konva).toBe("Ellipse");
    expect(island.box.width / island.box.height).not.toBeCloseTo(modern.box.width / modern.box.height, 0);
  });

  it("gives Dark and Silver finishes distinct swatches and no swatch to bodiless frames", () => {
    const dark = deviceFrameFinishColor(deviceFramePreset("phone-island-dark"));
    const silver = deviceFrameFinishColor(deviceFramePreset("phone-island-silver"));

    expect(dark).toBeDefined();
    expect(silver).toBeDefined();
    expect(dark).not.toBe(silver);
    expect(deviceFrameFinishColor(deviceFramePreset("phone-outline"))).toBeUndefined();
    expect(deviceFrameFinishColor(deviceFramePreset("frameless-phone"))).toBeUndefined();
  });

  it("renders the swatch in the finish colour and nothing for an outline frame", () => {
    const swatch = (id: DeviceFrameId) => renderToStaticMarkup(
      React.createElement(DeviceFrameFinishSwatch, { preset: deviceFramePreset(id) }),
    );

    expect(swatch("phone-island-dark")).toContain(
      `background-color:${deviceFrameFinishColor(deviceFramePreset("phone-island-dark"))}`,
    );
    expect(swatch("phone-island-silver")).toContain(
      `background-color:${deviceFrameFinishColor(deviceFramePreset("phone-island-silver"))}`,
    );
    expect(swatch("phone-outline")).toBe("");
  });
});
