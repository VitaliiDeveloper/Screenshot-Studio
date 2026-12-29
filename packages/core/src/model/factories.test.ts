// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, it, expect } from "vitest";
import {
  createTextElement,
  createShapeElement,
  createImageElement,
  createIconElement,
  createScreenshotElement,
  createDeviceFrameElement,
} from "./factories.js";
import { Element } from "./schema.js";

describe("element factories (slice 5)", () => {
  it("createTextElement returns a schema-valid text element", () => {
    const el = createTextElement({ font: { family: "Inter", weight: 700 } });
    expect(() => Element.parse(el)).not.toThrow();
    expect(el.type).toBe("text");
    expect(el.id).toMatch(/[0-9a-f-]{36}/);
    expect(el).toMatchObject({ fontFamily: "Inter", weight: 700 });
  });

  it("creates immediately authorable text with the renderer-owned default font", () => {
    const el = createTextElement({});
    expect(() => Element.parse(el)).not.toThrow();
    expect(el).toMatchObject({
      type: "text",
      fontFamily: "Screenshot Studio Sans",
      weight: 400,
      verticalAlign: "top",
    });
  });

  it("right-aligns newly inserted text for an RTL screen", () => {
    expect(createTextElement({
      font: { family: "Inter", weight: 700 },
      direction: "rtl",
    }).align).toBe("right");
  });

  it("createShapeElement returns a schema-valid shape element", () => {
    const el = createShapeElement();
    expect(() => Element.parse(el)).not.toThrow();
    expect(el.type).toBe("shape");
    expect(el.kind).toBe("rect");
  });

  it("createScreenshotElement returns a schema-valid screenshot element", () => {
    const el = createScreenshotElement({
      assetUrl: "assets/shot.png",
      width: 1320,
      height: 2868,
      x: 0,
      y: 0,
    });
    expect(() => Element.parse(el)).not.toThrow();
    expect(el).toMatchObject({ type: "screenshot", assetUrl: "assets/shot.png", fit: "cover" });
  });

  it("createImageElement returns a schema-valid non-cropping decorative image", () => {
    const el = createImageElement({ assetUrl: "assets/decor.png", x: 30, y: 40 });
    expect(() => Element.parse(el)).not.toThrow();
    expect(el).toMatchObject({
      type: "image", assetUrl: "assets/decor.png", fit: "contain", cornerRadius: 0,
      x: 30, y: 40, width: 300, height: 300,
    });
  });

  it("createIconElement returns a schema-valid editable built-in vector", () => {
    const el = createIconElement({ icon: "heart", color: "#FF0000", strokeWidth: 3 });
    expect(() => Element.parse(el)).not.toThrow();
    expect(el).toMatchObject({
      type: "icon", icon: "heart", color: "#FF0000", strokeWidth: 3,
      width: 160, height: 160,
    });
  });

  it("createDeviceFrameElement returns a schema-valid device-frame element", () => {
    const el = createDeviceFrameElement({ assetUrl: "assets/shot.png" });
    expect(() => Element.parse(el)).not.toThrow();
    expect(el).toMatchObject({ type: "device-frame", deviceType: "iphone" });
  });

  it("keeps the legacy iphone default and sizes semantic presets from catalog geometry", () => {
    expect(createDeviceFrameElement()).toMatchObject({
      deviceType: "iphone",
      width: 300,
      height: 650,
    });
    expect(createDeviceFrameElement({ deviceType: "phone-modern-dark" })).toMatchObject({
      deviceType: "phone-modern-dark",
      width: 300,
      height: 650,
    });
  });

  it("createDeviceFrameElement can create an assignable placeholder", () => {
    const el = createDeviceFrameElement();
    expect(() => Element.parse(el)).not.toThrow();
    expect(el).not.toHaveProperty("assetUrl");
  });

  it("gives each element a fresh id", () => {
    const input = { font: { family: "Inter", weight: 400 } };
    expect(createTextElement(input).id).not.toBe(createTextElement(input).id);
  });

  it("honours a supplied origin", () => {
    const el = createShapeElement({ x: 250, y: 400 });
    expect(el).toMatchObject({ x: 250, y: 400 });
  });
});
