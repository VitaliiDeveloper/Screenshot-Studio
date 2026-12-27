// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseStoreSpecs } from "@screenshot-studio/core/export";
import {
  ensureStoreTargetVariant,
  setLocaleDirection,
  setOutputFamilyScreenSetMode,
  type Project,
} from "@screenshot-studio/core/model";
import { createScreenFromTemplate, type ScreenTemplate as Template } from "./index.js";

// Store catalog, project, and template fixtures shared by the template test files.

export const storeSpecs = parseStoreSpecs(JSON.parse(readFileSync(join(process.cwd(), "store-specs.json"), "utf8")));

export function project(): Project {
  return {
    meta: { name: "Templates", schemaVersion: 1 },
    fonts: [{ family: "Inter", source: "uploaded", path: "assets/fonts/inter-700.ttf", weight: 700 }],
    preferredExportLayoutId: "default",
    layouts: [{
      id: "default", name: "Default", mode: "connected",
      screens: [{ id: "hero", name: "Hero", platform: "apple", device: "iphone", locale: "en", direction: "ltr", artboard: { width: 660, height: 1434 }, background: { type: "solid", color: "#111111" }, elements: [] }],
    }],
  };
}

export const template: Template = {
  id: "feature-card", name: "Feature card", description: "Headline and accent",
  platform: "android", device: "phone", artboard: { width: 1080, height: 1920 },
  background: { type: "solid", color: "#0F172A" },
  elements: [
    { id: "title", type: "text", role: "heading", x: 80, y: 120, width: 920, height: 180, rotation: 0, opacity: 1, locked: false, visible: true, content: "Feature", fontFamily: "Inter", size: 72, weight: 700, lineHeight: 1.2, letterSpacing: 0, align: "center", color: "#FFFFFF" },
    { id: "accent", type: "shape", role: "accent", x: 80, y: 340, width: 920, height: 40, rotation: 0, opacity: 1, locked: false, visible: true, kind: "rect", fill: "#38BDF8", radius: 20 },
  ],
};

export function synchronizedAndroidProject(direction: "ltr" | "rtl" = "ltr"): Project {
  const initial = createScreenFromTemplate(project(), "default", template, "en").project;
  const withTarget = ensureStoreTargetVariant(initial, "default", "feature-card", {
    id: "phone-landscape",
    width: 1920,
    height: 1080,
  }).project;
  const synchronized = setOutputFamilyScreenSetMode(
    withTarget,
    "default",
    "feature-card",
    "synchronized",
  );
  return direction === "rtl"
    ? setLocaleDirection(synchronized, "default", "en", "rtl")
    : synchronized;
}
