// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { findStoreTarget } from "@screenshot-studio/core/export";
import {
  elementLeaves,
  isBuiltInFontIdentity,
  mirrorGradientAngle,
  setScreenDirection,
  parseProject,
  projectScreenGroup,
  rotatedElementBounds,
  setLocaleDirection,
  type Project,
  type Screen,
} from "@screenshot-studio/core/model";
import { applyDesignPack, findBuiltInDesignPack } from "@screenshot-studio/core/themes";
import {
  createScreensFromTemplatePack,
  listBuiltInTemplatePackMetadata,
  listBuiltInTemplatePacks,
  TemplatePack,
} from "./index.js";
import { project, storeSpecs } from "./templates-test-fixtures.js";

describe("built-in template packs", () => {
  it("resolves exact store artboards and bakes the tagged design pack", () => {
    const [pack] = listBuiltInTemplatePacks(storeSpecs);
    const style = findBuiltInDesignPack(pack!.style)!;
    const target = findStoreTarget(storeSpecs, "apple", "iphone", "6.3");
    expect(listBuiltInTemplatePackMetadata()[0]).toEqual(expect.objectContaining({
      id: pack!.id, platform: "apple", device: "iphone", style: "neutral-default", screenCount: pack!.screens.length,
    }));
    expect(pack!.screens.length).toBeGreaterThan(1);
    for (const screen of pack!.screens) {
      expect(screen.artboard).toEqual({ width: target.width, height: target.height });
      expect(screen.background).toEqual(style.background);
      for (const leaf of screen.elements.flatMap(elementLeaves)) {
        expect(leaf.x).toBeGreaterThanOrEqual(0);
        expect(leaf.y).toBeGreaterThanOrEqual(0);
        expect(leaf.x + leaf.width).toBeLessThanOrEqual(target.width);
        expect(leaf.y + leaf.height).toBeLessThanOrEqual(target.height);
        if (leaf.type === "text") expect(leaf.color).toBe(style.palette[leaf.role!]);
      }
    }
    const roles = new Set(pack!.screens.flatMap((screen) => screen.elements.flatMap(elementLeaves).map((leaf) => leaf.role)));
    expect(roles).toEqual(new Set(["heading", "body", "accent", "surface", undefined]));
  });

  it("rejects a screen outside the pack platform and device", () => {
    const [pack] = listBuiltInTemplatePacks(storeSpecs);
    expect(() => TemplatePack.parse({ ...pack, device: "ipad" })).toThrow(/apple\/ipad/);
  });

  it("appends every pack screen as an ordinary screen, with fresh ids on repeat", () => {
    const source = project();
    source.layouts[0]!.mode = "isolated";
    const [pack] = listBuiltInTemplatePacks(storeSpecs);
    const once = createScreensFromTemplatePack(source, "default", pack!, "en", storeSpecs);
    const twice = createScreensFromTemplatePack(once.project, "default", pack!, "en", storeSpecs);
    const screens = twice.project.layouts[0]!.screens;
    expect(once.screens.map((screen) => screen.name)).toEqual(pack!.screens.map((screen) => screen.name));
    expect(screens).toHaveLength(1 + pack!.screens.length * 2);
    expect(new Set(screens.map((screen) => screen.id)).size).toBe(screens.length);
    expect(parseProject(twice.project)).toEqual(twice.project);
  });
});

type Box = { x: number; y: number; width: number; height: number };
const intersects = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const STYLES = ["clean", "aurora", "midnight", "poster", "sunrise"];
const styledPacks = () => listBuiltInTemplatePacks(storeSpecs).filter((pack) => STYLES.includes(pack.style));
const isPanorama = (id: string) => id.includes("-panorama-");
const isShowcase = (id: string) => id.includes("-showcase-");

describe("styled template packs", () => {
  it("ships every style for phones and two for tablets and Mac, each with the full six-screen narrative", () => {
    const packs = styledPacks().filter((pack) => !isPanorama(pack.id) && !isShowcase(pack.id));
    const largeScreens = [
      ["ipad", "apple", "ipad", ["clean", "aurora"]],
      ["android-tablet", "android", "tablet-7", ["clean", "aurora"]],
      ["macos", "apple", "macos", ["clean", "poster"]],
    ] as const;
    expect(packs.map((pack) => pack.id)).toEqual([
      ...STYLES.flatMap((style) => [`${style}-iphone`, `${style}-android-phone`]),
      ...largeScreens.flatMap(([slug, , , styles]) => styles.map((style) => `${style}-${slug}`)),
    ]);
    for (const pack of packs) {
      expect(findBuiltInDesignPack(pack.style), pack.id).toBeDefined();
      expect(pack.screens.map((screen) => screen.name)).toEqual(["Hero", "Feature 1", "Feature 2", "Feature 3", "Social proof", "Call to action"]);
    }
    expect(listBuiltInTemplatePackMetadata().filter((pack) => STYLES.includes(pack.style) && !isPanorama(pack.id) && !isShowcase(pack.id)).map((pack) => [pack.platform, pack.device, pack.screenCount]))
      .toEqual([
        ...STYLES.flatMap(() => [["apple", "iphone", 6], ["android", "phone", 6]]),
        ...largeScreens.flatMap(([, platform, device, styles]) => styles.map(() => [platform, device, 6])),
      ]);
  });

  it.each(["ltr", "rtl"] as const)("keeps %s geometry exact, readable, and clear of the device", (direction) => {
    for (const pack of styledPacks()) {
      const style = findBuiltInDesignPack(pack.style)!;
      const target = findStoreTarget(storeSpecs, pack.platform as "apple" | "android", pack.device, pack.screens[0]!.targetId!);
      for (const template of pack.screens) {
        const label = `${template.id} ${direction}`;
        const screen = setScreenDirection({
          id: template.id, name: template.name, platform: template.platform, device: template.device, locale: "en",
          direction: "ltr", artboard: template.artboard, background: template.background, elements: template.elements,
        } as Project["layouts"][number]["screens"][number], direction);
        const { width, height } = screen.artboard;
        expect(screen.artboard, label).toEqual({ width: target.width, height: target.height });
        expect(screen.background, label).toEqual(
          direction === "rtl" && style.background.type === "linear-gradient"
            ? { ...style.background, angle: mirrorGradientAngle(style.background.angle) }
            : style.background,
        );
        const leaves = screen.elements.flatMap(elementLeaves);
        // Showcase screens tilt and pair devices, so every frame is judged by the box it covers.
        const devices = leaves.filter((leaf) => leaf.type === "device-frame").map((device) => {
          const { minX, minY, maxX, maxY } = rotatedElementBounds(device);
          expect(minX, label).toBeGreaterThanOrEqual(0);
          expect(minY, label).toBeGreaterThanOrEqual(0);
          expect(maxX, label).toBeLessThanOrEqual(width);
          expect(maxY - height, label).toBeLessThanOrEqual(device.height * 0.15);
          expect(device.width / width, label).toBeGreaterThan(0.35);
          return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
        });
        expect(devices.length, label).toBe(template.id.includes("-showcase-") && template.id.endsWith("-feature-1") ? 2 : 1);

        for (const text of leaves.filter((leaf) => leaf.type === "text")) {
          const where = `${label} ${text.id}`;
          expect(isBuiltInFontIdentity({ family: text.fontFamily, weight: text.weight }), where).toBe(true);
          expect(text.color, where).toBe(style.palette[text.role!]);
          expect(text.x, where).toBeGreaterThanOrEqual(0);
          expect(text.x + text.width, where).toBeLessThanOrEqual(width);
          expect(text.y + text.height, where).toBeLessThanOrEqual(height);
          for (const device of devices) expect(intersects(text, device), where).toBe(false);
          const minimumLines = text.role === "heading" || text.role === "body" ? 3 : 1;
          expect(text.height, where).toBeGreaterThanOrEqual(Math.floor(text.size * text.lineHeight * minimumLines));
          // The themes test proves these role pairs readable for every styled pack.
          for (const shape of leaves.filter((leaf) => leaf.type === "shape" && intersects(leaf, text))) {
            if (shape.type !== "shape") continue;
            const pair = `${text.role} on ${shape.role}`;
            expect(shape.opacity === 1 && !shape.gradient && shape.fill === style.palette[shape.role!], `${where} over ${shape.id}`).toBe(true);
            expect(["heading on surface", "body on surface", "accent on surface", "surface on accent"], `${where} over ${shape.id}`).toContain(pair);
          }
        }
        if (direction === "rtl") {
          expect(leaves.filter((leaf) => leaf.type === "text").map((leaf) => leaf.type === "text" && leaf.align), label)
            .not.toContain("left");
        }
      }
    }
  });

  it("materializes each pack in an RTL locale as valid mirrored screens", () => {
    for (const pack of styledPacks()) {
      const source = project();
      source.layouts[0]!.mode = isPanorama(pack.id) ? "connected" : "isolated";
      const { project: next, screens } = createScreensFromTemplatePack(
        setLocaleDirection(createScreensFromTemplatePack(source, "default", pack, "ar", storeSpecs).project, "default", "ar", "rtl"),
        "default", pack, "ar", storeSpecs,
      );
      expect(screens.every((screen) => screen.direction === "rtl"), pack.id).toBe(true);
      expect(parseProject(next)).toEqual(next);
    }
  });
});

describe("template packs in a CJK locale", () => {
  const jp = (weight: number) => ({ family: "Noto Sans JP", source: "google" as const, path: `assets/fonts/noto-sans-jp-${weight}.ttf`, weight });
  const textFonts = (screens: Screen[]) => [...new Set(screens.flatMap((screen) => screen.elements.flatMap(elementLeaves))
    .flatMap((leaf) => leaf.type === "text" ? [`${leaf.fontFamily} ${leaf.weight}`] : []))].sort();
  const pack = () => listBuiltInTemplatePacks(storeSpecs).find((candidate) => candidate.id === "clean-iphone")!;

  it("sets built-in type in the locale's registered script font at the closest weights", () => {
    const source = { ...project(), fonts: [jp(400), jp(800)] };
    source.layouts[0]!.mode = "isolated";
    const { project: next, screens } = createScreensFromTemplatePack(source, "default", pack(), "ja", storeSpecs);

    expect(textFonts(screens)).toEqual(["Noto Sans JP 400", "Noto Sans JP 800"]);
    expect(parseProject(next)).toEqual(next);
    // Re-applying the Design pack bakes Studio Display again, then keeps the locale's script font.
    const reapplied = applyDesignPack(next, "default", findBuiltInDesignPack("clean")!);
    const jaScreens = reapplied.layouts[0]!.screens.filter((screen) => screen.locale === "ja");
    expect(textFonts(jaScreens)).toEqual(["Noto Sans JP 400", "Noto Sans JP 800"]);
  });

  it("keeps the built-in families when the script font is not registered or the locale needs none", () => {
    const source = project();
    source.layouts[0]!.mode = "isolated";
    const display = textFonts(createScreensFromTemplatePack(source, "default", pack(), "en", storeSpecs).screens);
    expect(display.every((font) => font.startsWith("Screenshot Studio Display "))).toBe(true);
    expect(textFonts(createScreensFromTemplatePack(source, "default", pack(), "ja", storeSpecs).screens)).toEqual(display);
    const withJp = { ...source, fonts: [...source.fonts, jp(400)] };
    expect(textFonts(createScreensFromTemplatePack(withJp, "default", pack(), "ko", storeSpecs).screens)).toEqual(display);
  });
});

describe("showcase template packs", () => {
  it("ships tilted, paired, and stat-led phone screens for the bold styles", () => {
    const showcases = styledPacks().filter((pack) => isShowcase(pack.id));
    expect(showcases.map((pack) => pack.id)).toEqual([
      "midnight-showcase-iphone", "midnight-showcase-android-phone", "poster-showcase-iphone", "poster-showcase-android-phone",
    ]);
    for (const pack of showcases) {
      const [hero, pair, , , proof] = pack.screens;
      const frames = (template: typeof hero) => template!.elements.flatMap(elementLeaves).filter((leaf) => leaf.type === "device-frame");
      expect(frames(hero).map((frame) => frame.rotation), pack.id).toEqual([-6]);
      expect(frames(pair).map((frame) => [frame.id, frame.rotation]), pack.id).toEqual([["mockup-back", -7], ["mockup", 5]]);
      expect(proof!.elements.find((element) => element.id === "headline"), pack.id).toMatchObject({ content: "4.9" });
    }
  });
});

describe("panorama template packs", () => {
  const PANORAMA_STYLES = ["clean", "midnight", "poster", "sunrise"];
  const panoramas = () => styledPacks().filter((pack) => isPanorama(pack.id));

  it("mirrors each pack's art across the whole strip in an RTL locale", () => {
    const artSpans = (direction: "ltr" | "rtl") => panoramas().map((pack) => {
      const source = project();
      source.layouts[0]!.screens[0] = pack.platform === "apple"
        ? { ...source.layouts[0]!.screens[0]!, direction }
        : { ...source.layouts[0]!.screens[0]!, platform: "android", device: "phone", direction } as Screen;
      const { project: next, screens } = createScreensFromTemplatePack(source, "default", pack, "en", storeSpecs);
      const strip = projectScreenGroup(next, "default", screens[0]!.id);
      const total = strip.reduce((sum, { screen }) => sum + screen.artboard.width, 0);
      return strip.flatMap(({ screen, x }) => screen.elements
        .filter((element) => element.type === "shape" && element.name !== "Quote card" && element.name !== "Action button")
        .map((element) => ({ start: x + element.x, end: x + element.x + element.width, total })));
    });
    const rtl = artSpans("rtl");
    artSpans("ltr").forEach((spans, pack) => spans.forEach((span, index) => {
      expect(rtl[pack]![index]!.start).toBeCloseTo(span.total - span.end, 6);
      expect(rtl[pack]![index]!.end).toBeCloseTo(span.total - span.start, 6);
    }));
  });

  it("ships the seam-safe styles for iPhone and Android phone with the six-screen narrative", () => {
    expect(panoramas().map((pack) => pack.id))
      .toEqual(PANORAMA_STYLES.flatMap((style) => [`${style}-panorama-iphone`, `${style}-panorama-android-phone`]));
    expect(listBuiltInTemplatePackMetadata().filter((pack) => pack.panorama).map((pack) => pack.id))
      .toEqual(panoramas().map((pack) => pack.id));
    for (const pack of panoramas()) {
      expect(pack.panorama, pack.id).toBe(true);
      expect(pack.screens.map((screen) => screen.name)).toEqual(["Hero", "Feature 1", "Feature 2", "Feature 3", "Social proof", "Call to action"]);
      // Every screen restarts its background, so only one without a horizontal component can span.
      const background = pack.screens[0]!.background;
      expect(background.type === "solid" || (background.type === "linear-gradient" && background.angle % 180 === 90), pack.id).toBe(true);
    }
  });

  it("refuses an isolated layout, where art would stop at every screen edge", () => {
    const source = project();
    source.layouts[0]!.mode = "isolated";
    expect(() => createScreensFromTemplatePack(source, "default", panoramas()[0]!, "en", storeSpecs))
      .toThrow(/spans screen edges; switch layout "default" to Panorama first/);
  });

  it.each(["ltr", "rtl"] as const)("draws each art shape once across the %s strip, behind every screen's copy and device", (direction) => {
    for (const pack of panoramas()) {
      const source = project();
      const seed = source.layouts[0]!.screens[0]!;
      source.layouts[0]!.screens[0] = pack.platform === "apple"
        ? { ...seed, direction }
        : { ...seed, platform: "android", device: "phone", direction } as Screen;
      const { project: next, screens } = createScreensFromTemplatePack(source, "default", pack, "en", storeSpecs);
      expect(screens.every((screen) => screen.direction === direction), pack.id).toBe(true);
      const strip = projectScreenGroup(next, "default", screens[0]!.id);
      const owned = strip.filter((entry) => screens.some((screen) => screen.id === entry.screen.id));
      expect(owned.map((entry) => entry.screen.id), pack.id).toEqual(screens.map((screen) => screen.id));
      const { width } = screens[0]!.artboard;
      // An RTL strip runs right to left, so the pack's first screen holds its right end.
      const start = Math.min(...owned.map((entry) => entry.x));
      const end = start + width * screens.length;

      const art: (Box & { owner: number })[] = [];
      const copy: Box[] = [];
      const content: (Box & { owner: number })[] = [];
      owned.forEach(({ screen, x }, owner) => {
        // Ids are fresh after materialization; the two copy-backing shapes keep their names.
        const isArt = (element: (typeof screen.elements)[number]) => element.type === "shape"
          && element.name !== "Quote card" && element.name !== "Action button";
        const kinds = screen.elements.map((element) => isArt(element) ? "art" : "content");
        // Art leads its owner's array, so the owner's copy and device draw over it.
        expect(kinds.indexOf("content"), `${screen.id} order`).toBe(kinds.lastIndexOf("art") + 1);
        for (const element of screen.elements) {
          const box = { x: element.x + x, y: element.y, width: element.width, height: element.height };
          if (isArt(element)) art.push({ ...box, owner });
          else {
            content.push({ ...box, owner });
            if (element.type === "text") copy.push(box);
          }
        }
      });
      const keys = art.map((box) => `${box.x},${box.y},${box.width},${box.height}`);
      expect(new Set(keys).size, `${pack.id} drawn once`).toBe(keys.length);
      for (const box of art) {
        expect(box.x, pack.id).toBeGreaterThanOrEqual(start - 1e-6);
        expect(box.x + box.width, pack.id).toBeLessThanOrEqual(end + 1e-6);
        expect(copy.filter((text) => intersects(text, box)), `${pack.id} art over copy`).toEqual([]);
        // Screens render in project order, so art may only reach screens drawn after its owner.
        expect(content.filter((item) => item.owner < box.owner && intersects(item, box)), `${pack.id} art over an earlier screen`).toEqual([]);
      }
      for (let seam = 1; seam < screens.length; seam += 1) {
        const at = start + seam * width;
        expect(art.some((box) => box.x < at && box.x + box.width > at), `${pack.id} seam ${seam}`).toBe(true);
      }
    }
  });
});
