// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { mirrorGradientAngle, parseProject, setLocaleDirection, type Project } from "@screenshot-studio/core/model";
import {
  applyDesignPack,
  applyTheme,
  DesignPack,
  listBuiltInDesignPacks,
  Theme,
} from "./index.js";

function project(): Project {
  return {
    meta: { name: "Theme", schemaVersion: 1 },
    fonts: [
      { family: "Inter", weight: 700, source: "uploaded", path: "assets/fonts/inter-700.ttf" },
    ],
    preferredExportLayoutId: "default",
    layouts: [{
      id: "default", name: "Default", mode: "connected",
      screens: [{
        id: "hero", name: "Hero", platform: "apple", device: "iphone", locale: "en", direction: "ltr",
        artboard: { width: 1320, height: 2868 },
        background: { type: "solid", color: "#000000" },
        elements: [
          { id: "title", type: "text", role: "heading", x: 0, y: 0, width: 100, height: 100, rotation: 0, opacity: 1, locked: false, visible: true, content: "Title", fontFamily: "Old", weight: 400, size: 40, lineHeight: 1.2, letterSpacing: 0, align: "left", color: "#FFFFFF" },
          { id: "accent", type: "shape", role: "accent", x: 0, y: 100, width: 100, height: 20, rotation: 0, opacity: 1, locked: false, visible: true, kind: "rect", fill: "#FFFFFF", radius: 0 },
          { id: "custom", type: "shape", x: 0, y: 120, width: 100, height: 20, rotation: 0, opacity: 1, locked: false, visible: true, kind: "rect", fill: "#123456", radius: 0 },
        ],
      }],
    }],
  };
}

const theme: Theme = {
  id: "midnight",
  name: "Midnight",
  colors: { heading: "#F8FAFC", body: "#CBD5E1", accent: "#38BDF8", surface: "#0F172A" },
  fonts: { heading: { family: "Inter", weight: 700 } },
};

describe("Theme", () => {
  it("strictly validates role tokens", () => {
    expect(Theme.parse(theme)).toEqual(theme);
    expect(() => Theme.parse({ ...theme, colors: { ...theme.colors, extra: "#fff" } })).toThrow();
  });
});

describe("role colours on gradient shapes", () => {
  const gradient = { from: "#111111", to: "#222222", angle: 90 };
  const withGradients = () => {
    const source = project();
    source.layouts[0]!.screens[0]!.elements = source.layouts[0]!.screens[0]!.elements
      .map((element) => element.type === "shape" ? { ...element, gradient } : element);
    return source;
  };
  const pack = listBuiltInDesignPacks()[0]!;

  it.each([
    ["applyTheme", () => applyTheme(withGradients(), "default", theme), theme.colors.accent],
    ["applyDesignPack", () => applyDesignPack(withGradients(), "default", pack), pack.palette.accent],
  ])("%s replaces a role-tagged gradient and leaves opt-out shapes alone", (_name, apply, fill) => {
    const [, accent, custom] = parseProject(apply()).layouts[0]!.screens[0]!.elements;
    expect(accent).toMatchObject({ fill });
    expect(accent).not.toHaveProperty("gradient");
    expect(custom).toMatchObject({ gradient });
  });
});

describe("applyTheme", () => {
  it("bakes role colors and fonts while preserving opt-out elements", () => {
    const next = applyTheme(project(), "default", theme);
    expect(next.layouts[0]!.mode).toBe("connected");
    expect(next.layouts[0]!.screens[0]!.elements[0]).toMatchObject({ role: "heading", color: "#F8FAFC", fontFamily: "Inter", weight: 700 });
    expect(next.layouts[0]!.screens[0]!.elements[1]).toMatchObject({ role: "accent", fill: "#38BDF8" });
    expect(next.layouts[0]!.screens[0]!.elements[2]).toEqual(project().layouts[0]!.screens[0]!.elements[2]);
  });

  it("can reapply another theme because roles persist", () => {
    const first = applyTheme(project(), "default", theme);
    const next = applyTheme(first, "default", { ...theme, id: "sunrise", name: "Sunrise", colors: { ...theme.colors, heading: "#111111" } });
    expect(next.layouts[0]!.screens[0]!.elements[0]).toMatchObject({ role: "heading", color: "#111111" });
  });

  it("bakes roles into grouped leaves without changing group transforms", () => {
    const grouped = project();
    const title = grouped.layouts[0]!.screens[0]!.elements[0]!;
    const accent = grouped.layouts[0]!.screens[0]!.elements[1]!;
    if (title.type !== "text" || accent.type !== "shape") throw new Error("expected leaf fixtures");
    grouped.layouts[0]!.screens[0]!.elements = [{
      id: "group", type: "group", x: 120, y: 80, width: 400, height: 200,
      rotation: 12, opacity: 0.8, locked: false, visible: true,
      children: [
        { ...title, id: "group-title", x: 0, y: 0 },
        { ...accent, id: "group-accent", x: 0, y: 120 },
      ],
    }];

    const next = applyTheme(grouped, "default", theme);
    const result = next.layouts[0]!.screens[0]!.elements[0]!;
    expect(result).toMatchObject({ type: "group", x: 120, rotation: 12, opacity: 0.8 });
    if (result.type !== "group") throw new Error("expected group");
    expect(result.children[0]).toMatchObject({ color: "#F8FAFC", fontFamily: "Inter", weight: 700 });
    expect(result.children[1]).toMatchObject({ fill: "#38BDF8" });
  });

  it("preserves decorative image literals while applying a theme", () => {
    const source = project();
    source.layouts[0]!.screens[0]!.elements.push({
      id: "decor", type: "image", x: 20, y: 30, width: 200, height: 100,
      rotation: 5, opacity: 0.8, locked: false, visible: true,
      assetUrl: "assets/decor.png", fit: "contain", cornerRadius: 12,
    });
    const themed = applyTheme(source, "default", theme);
    expect(themed.layouts[0]!.screens[0]!.elements.at(-1)).toEqual(source.layouts[0]!.screens[0]!.elements.at(-1));
  });

  it("preserves editable icon literals while applying a theme", () => {
    const source = project();
    source.layouts[0]!.screens[0]!.elements.push({
      id: "icon", type: "icon", x: 20, y: 30, width: 100, height: 100,
      rotation: 0, opacity: 1, locked: false, visible: true,
      icon: "sparkles", color: "#FFCC00", strokeWidth: 3,
    });
    const themed = applyTheme(source, "default", theme);
    expect(themed.layouts[0]!.screens[0]!.elements.at(-1)).toEqual(source.layouts[0]!.screens[0]!.elements.at(-1));
  });

  it("rejects a theme font that the project has not registered", () => {
    expect(() => applyTheme(project(), "default", { ...theme, fonts: { heading: { family: "Missing", weight: 400 } } }))
      .toThrow(/unregistered font/);
  });

  it("rejects an unregistered theme font even when no text uses that role", () => {
    expect(() => applyTheme(project(), "default", { ...theme, fonts: { body: { family: "Missing", weight: 400 } } }))
      .toThrow(/unregistered font/);
  });
});

function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

function mix(from: string, to: string, t: number): string {
  return `#${[1, 3, 5].map((offset) => {
    const a = Number.parseInt(from.slice(offset, offset + 2), 16);
    const b = Number.parseInt(to.slice(offset, offset + 2), 16);
    return Math.round(a + (b - a) * t).toString(16).padStart(2, "0");
  }).join("")}`;
}

/** Contrast against the least favourable point of a solid or linear-gradient background. */
function worstContrast(color: string, background: DesignPack["background"]): number {
  const samples = background.type === "solid"
    ? [background.color]
    : Array.from({ length: 101 }, (_, step) => mix(background.from, background.to, step / 100));
  return Math.min(...samples.map((sample) => contrast(color, sample)));
}

describe("built-in design packs", () => {
  it("exposes detached background, palette, and relative typography literals", () => {
    const first = listBuiltInDesignPacks();
    expect(first.map((pack) => pack.id)).toEqual(["neutral-default", "clean", "aurora", "midnight", "poster", "sunrise"]);
    expect(first.slice(0, 1)).toMatchObject([{
      id: "neutral-default",
      background: { type: "linear-gradient", from: "#F8FAFC", to: "#DBEAFE" },
      palette: { heading: "#0F172A", accent: "#1D4ED8" },
      typography: { heading: { family: "Screenshot Studio Sans", weight: 400, sizeRatio: 0.075 } },
    }]);
    first[0]!.palette.accent = "#000000";
    expect(listBuiltInDesignPacks()[0]!.palette.accent).toBe("#1D4ED8");
  });

  it("keeps every text role readable at the worst point of its own background", () => {
    for (const pack of listBuiltInDesignPacks()) {
      for (const role of ["heading", "body", "accent"] as const) {
        expect(worstContrast(pack.palette[role], pack.background), `${pack.id} ${role}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps text readable on the card and button fills the styled screen packs draw under it", () => {
    for (const pack of listBuiltInDesignPacks().filter((candidate) => candidate.id !== "neutral-default")) {
      for (const role of ["heading", "body", "accent"] as const) {
        expect(contrast(pack.palette[role], pack.palette.surface), `${pack.id} ${role} on surface`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(pack.palette.surface, pack.palette.accent), `${pack.id} surface on accent`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("sets every styled pack in Studio Display, which covers Cyrillic and Latin Extended-A", () => {
    for (const pack of listBuiltInDesignPacks().filter((candidate) => candidate.id !== "neutral-default")) {
      for (const role of ["heading", "body", "accent", "surface"] as const) {
        expect(pack.typography[role].family, `${pack.id} ${role}`).toBe("Screenshot Studio Display");
      }
    }
  });

  it("lets pack typography use built-in display weights without registering a project font", () => {
    const source = project();
    source.fonts = [];
    const pack = listBuiltInDesignPacks()[0]!;
    const heading = { ...pack.typography.heading, family: "Screenshot Studio Display", weight: 800 };
    const next = applyDesignPack(source, "default", { ...pack, typography: { ...pack.typography, heading } });

    expect(next.layouts[0]!.screens[0]!.elements[0]).toMatchObject({ fontFamily: "Screenshot Studio Display", weight: 800 });
    expect(parseProject(next)).toEqual(next);
    expect(() => applyDesignPack(source, "default", {
      ...pack, typography: { ...pack.typography, heading: { ...heading, weight: 700 } },
    })).toThrow(/unregistered font "Screenshot Studio Display" 700/);
  });

  it("bakes the mirrored gradient on RTL screens whether the pack or the direction switch comes first", () => {
    const pack = listBuiltInDesignPacks().find((candidate) => candidate.id === "aurora")!;
    if (pack.background.type !== "linear-gradient") throw new Error("expected a gradient pack");
    const source = project();
    source.fonts = [];
    source.layouts[0]!.screens.push({ ...structuredClone(source.layouts[0]!.screens[0]!), id: "hero-ar", locale: "ar" });
    const backgrounds = (next: Project) => next.layouts[0]!.screens.map((screen) => screen.background);

    const rtlThenPack = applyDesignPack(setLocaleDirection(source, "default", "ar", "rtl"), "default", pack);
    const packThenRtl = setLocaleDirection(applyDesignPack(source, "default", pack), "default", "ar", "rtl");
    expect(backgrounds(rtlThenPack)).toEqual([
      pack.background,
      { ...pack.background, angle: mirrorGradientAngle(pack.background.angle) },
    ]);
    expect(backgrounds(packThenRtl)).toEqual(backgrounds(rtlThenPack));
  });

  it("accepts only solid and gradient pack backgrounds", () => {
    const pack = listBuiltInDesignPacks()[0]!;
    expect(() => DesignPack.parse({
      ...pack, background: { type: "image", assetUrl: "assets/photo.png", fit: "cover", color: "#000000" },
    })).toThrow();
  });

  it("bakes background and role literals without moving geometry or persisting a pack reference", () => {
    const source = project();
    source.fonts = [];
    source.layouts[0]!.screens[0]!.elements.push({
      id: "media", type: "image", role: "surface", x: 0, y: 150, width: 100, height: 100,
      rotation: 0, opacity: 1, locked: false, visible: true,
      assetUrl: "assets/media.png", fit: "contain", cornerRadius: 0,
    });
    const pack = listBuiltInDesignPacks()[0]!;
    const next = applyDesignPack(source, "default", pack);
    const screen = next.layouts[0]!.screens[0]!;

    expect(screen.background).toEqual(pack.background);
    expect(screen.elements[0]).toMatchObject({
      role: "heading", color: "#0F172A", fontFamily: "Screenshot Studio Sans",
      weight: 400, size: 99, lineHeight: 1.08, letterSpacing: -1.48, x: 0, y: 0,
    });
    expect(screen.elements[1]).toMatchObject({ role: "accent", fill: "#1D4ED8", y: 100, radius: 0 });
    expect(screen.elements[2]).toEqual(source.layouts[0]!.screens[0]!.elements[2]);
    expect(screen.elements.at(-1)).toEqual(source.layouts[0]!.screens[0]!.elements.at(-1));
    expect(parseProject(next)).toEqual(next);
    expect(JSON.stringify(next)).not.toContain(pack.id);
  });

  it.each([
    [{ width: 384, height: 384 }, 29],
    [{ width: 3840, height: 2160 }, 162],
    [{ width: 2160, height: 3840 }, 162],
  ])("scales heading size with the short side of %o", (artboard, size) => {
    const source = project();
    source.layouts[0]!.screens[0]!.artboard = artboard;
    const next = applyDesignPack(source, "default", listBuiltInDesignPacks()[0]!);
    expect(next.layouts[0]!.screens[0]!.elements[0]).toMatchObject({ role: "heading", size });
  });
});
