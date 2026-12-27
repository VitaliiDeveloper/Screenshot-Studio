// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import {
  Element as ElementSchema,
  deviceFramePreset,
  type Element,
  type ShapeElement,
} from "@screenshot-studio/core/model";
import { findBuiltInDesignPack, type DesignPack } from "@screenshot-studio/core/themes";
import {
  PANORAMA_SPANS,
  SHOWCASE_SLOTS,
  STYLE_COMPOSITIONS,
  STYLE_PACK_SCREENS,
  spanPanorama,
  styledScreenElements,
  type PanoramaSpan,
  type StyleComposition,
} from "./style-packs.js";

type Box = { x: number; y: number; width: number; height: number };

const PHONE = { width: 1206, height: 2622 };
const LANDSCAPE = { width: 2880, height: 1800 };

function pack(style: string): DesignPack {
  const found = findBuiltInDesignPack(style);
  if (!found) throw new Error(`missing design pack ${style}`);
  return found;
}

function compose(
  style: string,
  screenIndex: number,
  size: { width: number; height: number } = PHONE,
  composition: StyleComposition = STYLE_COMPOSITIONS[style]!,
): Element[] {
  return styledScreenElements(
    composition, STYLE_PACK_SCREENS[screenIndex]!, screenIndex, "iphone", pack(style), size.width, size.height,
  );
}

function byId(elements: readonly Element[], id: string): Element {
  const element = elements.find((candidate) => candidate.id === id);
  if (!element) throw new Error(`missing ${id}`);
  return element;
}

function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function centre(box: Box): { x: number; y: number } {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Konva rotates about the top-left corner; return where the rotated box's centre lands. */
function rotatedCentre(element: Element): { x: number; y: number } {
  const radians = element.rotation * Math.PI / 180;
  const dx = element.width / 2;
  const dy = element.height / 2;
  return {
    x: element.x + dx * Math.cos(radians) - dy * Math.sin(radians),
    y: element.y + dx * Math.sin(radians) + dy * Math.cos(radians),
  };
}

describe("styledScreenElements", () => {
  it.each(Object.keys(STYLE_COMPOSITIONS))("emits schema-valid elements for every %s screen", (style) => {
    STYLE_PACK_SCREENS.forEach((_, index) => {
      for (const size of [PHONE, LANDSCAPE]) {
        for (const element of compose(style, index, size)) {
          const parsed = ElementSchema.safeParse(element);
          expect(parsed.success, `${style} ${index} ${element.id} ${size.width}x${size.height}`).toBe(true);
        }
      }
    });
  });

  it("orders decor behind copy and ends with the single editable device", () => {
    const elements = compose("aurora", 1);
    expect(elements.map(({ id }) => id)).toEqual(["glow-large", "glow-small", "eyebrow", "headline", "subline", "mockup"]);
    expect(elements.at(-1)).toMatchObject({ type: "device-frame", deviceType: "iphone", fit: "cover", rotation: 0 });
    expect(elements.at(-1)).not.toHaveProperty("assetUrl");
  });

  it("stacks eyebrow, headline, and subline top-down with the theme's roles and colors", () => {
    const style = pack("clean");
    const elements = compose("clean", 0);
    const [eyebrow, headline, subline] = ["eyebrow", "headline", "subline"].map((id) => byId(elements, id));
    expect(eyebrow).toMatchObject({ type: "text", role: "accent", content: "YOUR APP", color: style.palette.accent });
    expect(headline).toMatchObject({ role: "heading", verticalAlign: "bottom", color: style.palette.heading, align: "center" });
    expect(subline).toMatchObject({ role: "body", color: style.palette.body });
    expect(eyebrow!.y + eyebrow!.height).toBeLessThan(headline!.y);
    expect(headline!.y + headline!.height).toBeLessThan(subline!.y);
    // Three heading lines are reserved so longer localized copy can grow upward.
    if (headline!.type !== "text") throw new Error("expected text");
    expect(headline!.height).toBeGreaterThanOrEqual(Math.floor(headline!.size * headline!.lineHeight * 3));
  });

  it("keeps portrait copy clear of the device for top and bottom text placements", () => {
    // Midnight alternates: even screens put copy on top, odd ones at the bottom.
    for (const index of [0, 1]) {
      const elements = compose("midnight", index);
      const device = byId(elements, "mockup");
      const headline = byId(elements, "headline");
      expect(intersects(headline, device), `screen ${index}`).toBe(false);
      if (index === 0) expect(headline.y).toBeLessThan(device.y);
      else expect(headline.y).toBeGreaterThan(device.y);
    }
  });

  it("keeps the device inside the artboard, letting only bleed run off the bottom", () => {
    for (const [style, composition] of Object.entries(STYLE_COMPOSITIONS)) {
      const device = byId(compose(style, 0), "mockup");
      expect(device.x, style).toBeGreaterThanOrEqual(0);
      expect(device.x + device.width, style).toBeLessThanOrEqual(PHONE.width);
      expect(device.width / PHONE.width, style).toBeLessThanOrEqual(composition.maxDeviceWidth + 0.001);
      expect(device.y + device.height - PHONE.height, style)
        .toBeLessThanOrEqual(Math.ceil(device.height * composition.bleed) + 1);
      const aspect = deviceFramePreset("iphone").recipe.spec.aspectRatio;
      expect(device.width / device.height, style).toBeCloseTo(aspect, 2);
    }
  });

  it("places a right-side device against the safe margin", () => {
    const device = byId(compose("aurora", 0), "mockup");
    const safe = Math.round(Math.min(PHONE.width, PHONE.height) * 0.08);
    expect(device.x + device.width).toBeCloseTo(PHONE.width - safe, 0);
  });

  it("builds the proof screen as five stars on a quote card instead of an eyebrow", () => {
    const style = pack("clean");
    const elements = compose("clean", 4);
    const stars = elements.filter((element) => element.type === "icon");
    expect(stars.map(({ id }) => id)).toEqual(["star-1", "star-2", "star-3", "star-4", "star-5"]);
    expect(stars.every((star) => star.type === "icon" && star.icon === "star" && star.color === style.palette.accent)).toBe(true);
    expect(elements.some(({ id }) => id === "eyebrow")).toBe(false);
    const card = byId(elements, "card") as ShapeElement;
    expect(card).toMatchObject({ role: "surface", fill: style.palette.surface });
    for (const id of ["star-1", "star-5", "headline", "subline"]) {
      const inner = byId(elements, id);
      expect(inner.x, id).toBeGreaterThanOrEqual(card.x);
      expect(inner.x + inner.width, id).toBeLessThanOrEqual(card.x + card.width);
      expect(inner.y, id).toBeGreaterThanOrEqual(card.y);
      expect(inner.y + inner.height, id).toBeLessThanOrEqual(card.y + card.height + 1);
    }
    // Centred stars share the artboard's vertical axis.
    expect(centre({ x: stars[0]!.x, y: 0, width: stars[4]!.x + stars[4]!.width - stars[0]!.x, height: 0 }).x)
      .toBeCloseTo(PHONE.width / 2, 0);
  });

  it("adds a labelled action pill with centred surface copy only on the call-to-action screen", () => {
    const style = pack("poster");
    const elements = compose("poster", 5);
    const pill = byId(elements, "action-pill");
    const label = byId(elements, "action");
    expect(pill).toMatchObject({ type: "shape", fill: style.palette.accent, role: "accent" });
    expect(label).toMatchObject({ type: "text", role: "surface", content: "Download now", align: "center", verticalAlign: "middle" });
    expect({ x: label.x, y: label.y, width: label.width, height: label.height })
      .toEqual({ x: pill.x, y: pill.y, width: pill.width, height: pill.height });
    for (const index of [0, 1, 2, 3, 4]) {
      expect(compose("poster", index).some(({ id }) => id === "action-pill"), `screen ${index}`).toBe(false);
    }
  });

  it("drops style art in landscape and keeps copy in a portrait-width column beside the device", () => {
    const elements = compose("aurora", 0, LANDSCAPE);
    expect(elements.some(({ id }) => id.startsWith("glow"))).toBe(false);
    const column = Math.min(LANDSCAPE.width, LANDSCAPE.height);
    const headline = byId(elements, "headline");
    const device = byId(elements, "mockup");
    expect(headline.x + headline.width).toBeLessThanOrEqual(column);
    expect(device.x).toBeGreaterThanOrEqual(column);
    expect(device.y + device.height).toBeLessThanOrEqual(LANDSCAPE.height);
  });

  it("authors left-aligned copy as physical LTR literals that materialization mirrors for RTL", () => {
    const headline = byId(compose("aurora", 0), "headline");
    expect(headline).toMatchObject({ align: "left" });
    expect(headline.x).toBe(Math.round(Math.min(PHONE.width, PHONE.height) * 0.08));
  });
});

describe("styledScreenElements — showcase slots", () => {
  const showcase: StyleComposition = { ...STYLE_COMPOSITIONS.midnight!, slots: SHOWCASE_SLOTS };

  it("tilts a single device about its own centre", () => {
    const flat = byId(compose("midnight", 0, PHONE, { ...showcase, slots: { hero: { ...SHOWCASE_SLOTS.hero!, tilt: 0 } } }), "mockup");
    const tilted = byId(compose("midnight", 0, PHONE, showcase), "mockup");
    expect(tilted.rotation).toBe(SHOWCASE_SLOTS.hero!.tilt);
    const before = centre(flat);
    const after = rotatedCentre(tilted);
    expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
  });

  it("pairs a smaller counter-tilted device behind the front one", () => {
    const elements = compose("midnight", 1, PHONE, showcase);
    const devices = elements.filter((element) => element.type === "device-frame");
    expect(devices.map(({ id, rotation }) => [id, rotation])).toEqual([
      ["mockup-back", Math.round(-SHOWCASE_SLOTS["feature-1"]!.tilt * 1.4)],
      ["mockup", SHOWCASE_SLOTS["feature-1"]!.tilt],
    ]);
    const [back, front] = devices;
    expect(back!.width).toBeCloseTo(front!.width * 0.86, -1);
    expect(back!.name).toBe("Drop second screenshot here");
    expect(elements.indexOf(back!)).toBeLessThan(elements.indexOf(front!));
  });

  it("replaces proof copy with the big-number stat and scales its heading", () => {
    const plain = byId(compose("midnight", 4), "headline");
    const stat = byId(compose("midnight", 4, PHONE, showcase), "headline");
    expect(stat).toMatchObject({ content: "4.9" });
    if (plain.type !== "text" || stat.type !== "text") throw new Error("expected text");
    const ratio = pack("midnight").typography.heading.sizeRatio;
    expect(plain.size).toBe(Math.round(PHONE.width * ratio));
    expect(stat.size).toBe(Math.round(PHONE.width * ratio * 1.4));
  });

  it("leaves screens without a slot unstaged", () => {
    const partial: StyleComposition = { ...STYLE_COMPOSITIONS.poster!, slots: { hero: SHOWCASE_SLOTS.hero! } };
    expect(compose("poster", 2, PHONE, partial)).toEqual(compose("poster", 2));
  });
});

describe("spanPanorama", () => {
  const width = 1000;
  const height = 2000;
  const copy = (id: string, bottom: number): Element => ({
    id, type: "text", x: 100, y: bottom - 100, width: 800, height: 100, rotation: 0, opacity: 1, locked: false,
    visible: true, content: id, fontFamily: "Screenshot Studio Display", size: 40, weight: 600, lineHeight: 1.2,
    letterSpacing: 0, align: "left", color: "#FFFFFF",
  });
  const device: Element = {
    id: "mockup", type: "device-frame", x: 100, y: 50, width: 800, height: 1900, rotation: 0, opacity: 1,
    locked: false, visible: true, deviceType: "iphone", fit: "cover",
  };
  const art = (id: string, x: number, artWidth = 100): ShapeElement => ({
    id, type: "shape", x, y: 0, width: artWidth, height: 10, rotation: 0, opacity: 1, locked: false, visible: true,
    kind: "rect", fill: "#FFFFFF", radius: 0,
  });

  it("gives each shape to the screen holding its left edge, first in that screen and in local coordinates", () => {
    const span: PanoramaSpan = { summary: "test", draw: () => [art("a", 50), art("b", 950, 200), art("c", 1999), art("d", 2500)] };
    const screens = [[copy("one", 300)], [copy("two", 300)], [copy("three", 300)]];
    const result = spanPanorama(span, screens, pack("clean"), width, height);
    expect(result.map((elements) => elements.map(({ id, x }) => [id, x]))).toEqual([
      [["a", 50], ["b", 950], ["one", 100]],
      [["c", 999], ["two", 100]],
      [["d", 500], ["three", 100]],
    ]);
    expect(screens[0]!.map(({ id }) => id)).toEqual(["one"]);
  });

  it("clamps art past the strip end to the last screen", () => {
    const span: PanoramaSpan = { summary: "test", draw: () => [art("edge", 2000)] };
    const result = spanPanorama(span, [[copy("one", 300)], [copy("two", 300)]], pack("clean"), width, height);
    expect(result[1]![0]).toMatchObject({ id: "edge", x: 1000 });
  });

  it("refuses art drawn out of owner order, which would layer unlike its design", () => {
    const span: PanoramaSpan = { summary: "test", draw: () => [art("late", 1500), art("early", 10)] };
    expect(() => spanPanorama(span, [[copy("one", 300)], [copy("two", 300)]], pack("clean"), width, height))
      .toThrow("Panorama art must be drawn in owner-screen order");
  });

  it("starts the art below the lowest copy on any screen, ignoring devices", () => {
    let seenTop = Number.NaN;
    let seenCount = 0;
    const span: PanoramaSpan = { summary: "test", draw: ({ top, count }) => { seenTop = top; seenCount = count; return []; } };
    spanPanorama(span, [[copy("one", 300), device], [copy("two", 700)]], pack("clean"), width, height);
    expect(seenCount).toBe(2);
    expect(seenTop).toBe(700 + Math.round(Math.min(width, height) * 0.048));
  });

  it.each(Object.keys(PANORAMA_SPANS))("draws %s art inside the strip, crossing every inner seam once", (style) => {
    const screens = STYLE_PACK_SCREENS.map((_, index) => compose(style, index, PHONE, {
      ...STYLE_COMPOSITIONS[style]!, textAt: () => "top", decor: () => [],
    }));
    const result = spanPanorama(PANORAMA_SPANS[style]!, screens, pack(style), PHONE.width, PHONE.height);
    const strip = result.flatMap((elements, index) => elements
      .slice(0, elements.length - screens[index]!.length)
      .map((shape) => ({ ...shape, x: shape.x + index * PHONE.width })));
    expect(strip.length, style).toBeGreaterThan(0);
    for (const shape of strip) {
      expect(ElementSchema.safeParse(shape).success, `${style} ${shape.id}`).toBe(true);
      expect(shape.x, `${style} ${shape.id}`).toBeGreaterThanOrEqual(0);
      expect(shape.x + shape.width, `${style} ${shape.id}`).toBeLessThanOrEqual(PHONE.width * screens.length);
    }
    for (let seam = 1; seam < screens.length; seam += 1) {
      const at = seam * PHONE.width;
      expect(strip.some((shape) => shape.x < at && shape.x + shape.width > at), `${style} seam ${seam}`).toBe(true);
    }
  });
});
