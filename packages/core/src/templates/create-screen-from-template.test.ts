// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { createScreenFromTemplate, type ScreenTemplate as Template } from "./index.js";
import { project, storeSpecs, synchronizedAndroidProject, template } from "./templates-test-fixtures.js";

describe("createScreenFromTemplate", () => {
  it("appends a fresh-id screen and injects its locale into one layout", () => {
    const result = createScreenFromTemplate(project(), "default", template, "uk");
    expect(result.screen).toMatchObject({ platform: "android", device: "phone", locale: "uk", name: "Feature card" });
    expect(result.screen.id).toBe("feature-card");
    expect(result.screen.elements.map((element) => element.id)).not.toEqual(["title", "accent"]);
    expect(new Set(result.screen.elements.map((element) => element.id)).size).toBe(2);
    expect(result.project.layouts[0]!.mode).toBe("connected");
    expect(result.project.layouts[0]!.screens.map((screen) => screen.platform)).toEqual(["apple", "android"]);
    expect(result.project.layouts[0]!.screens.map((screen) => screen.locale)).toEqual(["en", "uk"]);
  });

  it("preserves structured backgrounds instead of flattening them", () => {
    const gradient: Template = {
      ...template,
      background: { type: "linear-gradient", from: "#112233", to: "#AABBCC", angle: 35 },
    };
    expect(createScreenFromTemplate(project(), "default", gradient, "en").screen.background).toEqual(
      gradient.background,
    );
  });

  it("bakes LTR template geometry for an existing RTL locale", () => {
    const rtlProject = project();
    rtlProject.layouts[0]!.screens[0]!.direction = "rtl";
    const title = template.elements[0]!;
    if (title.type !== "text") throw new Error("Expected template title text");
    const rtlTemplate: Template = {
      ...template,
      elements: [{
        ...title,
        id: "rtl-title",
        x: 100,
        width: 300,
        align: "left",
      }],
    };

    const result = createScreenFromTemplate(rtlProject, "default", rtlTemplate, "en");

    expect(result.screen.direction).toBe("rtl");
    expect(result.screen.elements[0]).toMatchObject({ x: 680, align: "right" });
    expect(rtlTemplate.elements[0]).toMatchObject({ x: 100, align: "left" });
  });

  it("uses a unique screen id on repeated creation", () => {
    const first = createScreenFromTemplate(project(), "default", template, "en").project;
    expect(createScreenFromTemplate(first, "default", template, "en").screen.id).toBe("feature-card-2");
  });

  it("returns and localizes the new root when a synchronized family also creates exact-size variants", () => {
    const title = template.elements[0]!;
    if (title.type !== "text") throw new Error("Expected template title text");
    const rtlTemplate: Template = {
      ...template,
      elements: [{ ...title, id: "rtl-title", x: 100, width: 300, align: "left" }],
    };

    const result = createScreenFromTemplate(
      synchronizedAndroidProject("rtl"),
      "default",
      rtlTemplate,
      "en",
    );
    const mirrored = result.project.layouts[0]!.screens.find((screen) => (
      screen.variantOf === result.screen.id && screen.storeTargetId === "phone-landscape"
    ));

    expect(result.screen).toMatchObject({
      id: "feature-card-2",
      direction: "rtl",
    });
    expect(result.screen.variantOf).toBeUndefined();
    expect(result.screen.storeTargetId).toBeUndefined();
    expect(result.screen.elements[0]).toMatchObject({ x: 680, align: "right" });
    expect(mirrored).toMatchObject({ direction: "rtl", variantOf: result.screen.id });
    expect(mirrored!.elements[0]).toMatchObject({ align: "right" });
  });

  it("returns the new non-lead target variant for a synchronized family", () => {
    const landscape: Template = {
      ...template,
      id: "feature-landscape",
      targetId: "phone-landscape",
      artboard: { width: 1920, height: 1080 },
    };

    const result = createScreenFromTemplate(
      synchronizedAndroidProject(),
      "default",
      landscape,
      "en",
      storeSpecs,
    );
    const root = result.project.layouts[0]!.screens.find((screen) => screen.id === result.screen.variantOf);

    expect(root).toMatchObject({
      id: "feature-landscape",
      artboard: { width: 1080, height: 1920 },
    });
    expect(root!.variantOf).toBeUndefined();
    expect(root!.storeTargetId).toBeUndefined();
    expect(result.screen).toMatchObject({
      variantOf: root!.id,
      storeTargetId: "phone-landscape",
      artboard: { width: 1920, height: 1080 },
    });
  });

  it("validates grouped fonts and regenerates group plus child ids", () => {
    const title = template.elements[0]!;
    if (title.type !== "text") throw new Error("expected text");
    const grouped: Template = {
      ...template,
      id: "grouped-card",
      elements: [{
        id: "group", type: "group", x: 80, y: 120, width: 920, height: 220,
        rotation: 0, opacity: 1, locked: false, visible: true,
        children: [{ ...title, id: "group-title", x: 0, y: 0 }],
      }],
    };

    const result = createScreenFromTemplate(project(), "default", grouped, "en");
    const group = result.screen.elements[0]!;
    expect(group.id).not.toBe("group");
    expect(group.type === "group" && group.children[0]!.id).not.toBe("group-title");

    const missing: Template = {
      ...grouped,
      elements: [{
        ...grouped.elements[0]!,
        children: [{ ...title, id: "missing", fontFamily: "Missing" }],
      } as never],
    };
    expect(() => createScreenFromTemplate(project(), "default", missing, "en")).toThrow(/unregistered font/);
  });

  it("preserves decorative image fields and freshens its id", () => {
    const withImage: Template = {
      ...template,
      id: "image-card",
      elements: [{
        id: "decor", type: "image", x: 80, y: 400, width: 300, height: 200,
        rotation: 0, opacity: 1, locked: false, visible: true,
        assetUrl: "assets/decor.png", fit: "contain", cornerRadius: 16,
      }],
    };
    const result = createScreenFromTemplate(project(), "default", withImage, "en");
    expect(result.screen.elements[0]).toMatchObject({
      type: "image", assetUrl: "assets/decor.png", fit: "contain", cornerRadius: 16,
    });
    expect(result.screen.elements[0]!.id).not.toBe("decor");
  });

  it("preserves icon fields and freshens its id", () => {
    const withIcon: Template = {
      ...template,
      id: "icon-card",
      elements: [{
        id: "icon", type: "icon", x: 80, y: 400, width: 160, height: 160,
        rotation: 0, opacity: 1, locked: false, visible: true,
        icon: "check", color: "#22C55E", strokeWidth: 4,
      }],
    };
    const result = createScreenFromTemplate(project(), "default", withIcon, "en");
    expect(result.screen.elements[0]).toMatchObject({
      type: "icon", icon: "check", color: "#22C55E", strokeWidth: 4,
    });
    expect(result.screen.elements[0]!.id).not.toBe("icon");
  });

  it("rejects template text with an unregistered font", () => {
    const missing = { ...template, elements: [{ ...template.elements[0]!, fontFamily: "Missing" }] } as Template;
    expect(() => createScreenFromTemplate(project(), "default", missing, "en")).toThrow(/unregistered font/);
  });
});
