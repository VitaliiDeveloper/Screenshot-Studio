// SPDX-License-Identifier: Apache-2.0
import { afterAll, assert, beforeAll, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseProjectJson, SCHEMA_VERSION, elementLeaves } from "@screenshot-studio/core/model";
import { inspectPng } from "@screenshot-studio/core/export";
import { readProjectSnapshot } from "@screenshot-studio/core/storage";
import { exportScreenToPng, resolveTarget } from "@screenshot-studio/cli/export";
import { startWebServer, type RunningServer } from "@screenshot-studio/cli/server";
import type { Element, Screen } from "@screenshot-studio/core/model";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const storeSpecsPath = resolve(repoRoot, "store-specs.json");
const examples = [
  {
    name: "budget planner",
    projectPath: resolve(repoRoot, "examples/budget-planner/app-store-screenshots.json"),
    screenId: "dining",
    targetId: "6.3",
    elementTypes: ["text", "device-frame", "shape"],
  },
  {
    name: "connected launch",
    projectPath: resolve(repoRoot, "examples/connected-launch/app-store-screenshots.json"),
    screenId: "frame-gallery-web",
    targetId: "desktop-1920",
    elementTypes: ["group", "icon", "image"],
  },
  {
    name: "parcel tracker",
    projectPath: resolve(repoRoot, "examples/parcel-tracker/app-store-screenshots.json"),
    screenId: "hero",
    targetId: "6.3",
    elementTypes: ["text", "device-frame", "screenshot", "image"],
  },
  {
    name: "pasta night",
    projectPath: resolve(repoRoot, "examples/pasta-night/app-store-screenshots.json"),
    screenId: "portions",
    targetId: "6.3",
    elementTypes: ["text", "screenshot"],
  },
  {
    name: "RTL delivery",
    projectPath: resolve(repoRoot, "examples/rtl-delivery/app-store-screenshots.json"),
    screenId: "arabic-rtl",
    targetId: "6.3",
    elementTypes: ["group", "icon"],
  },
] as const;

function collectElementTypes(elements: Element[]): Set<Element["type"]> {
  const types = new Set<Element["type"]>();
  for (const element of elements) {
    types.add(element.type);
    if (element.type === "group") {
      for (const type of collectElementTypes(element.children)) types.add(type);
    }
  }
  return types;
}

let server: RunningServer;

beforeAll(async () => {
  server = await startWebServer(undefined, { storeSpecsPath: resolve(repoRoot, "store-specs.json") });
}, 180_000);

afterAll(async () => {
  await server?.stop();
});

describe("living examples", () => {
  for (const example of examples) {
    it(`validates and exports ${example.name}`, async () => {
      const source = await readFile(example.projectPath, "utf8");
      expect(JSON.parse(source).meta.schemaVersion).toBe(SCHEMA_VERSION);
      const project = parseProjectJson(source);
      const [layout, original] = project.layouts;
      assert.isDefined(layout);
      const elements = layout.screens.flatMap((screen) => screen.elements);
      const elementTypes = collectElementTypes(elements);
      expect([...example.elementTypes].every((type) => elementTypes.has(type))).toBe(true);
      const leaves = elements.flatMap(elementLeaves);
      expect(layout.screens.some(({ background }) => background.type === "linear-gradient")).toBe(true);
      const capture = (screen: Screen) => screen.elements.find((element) => element.type === "device-frame")?.assetUrl;
      if (example.name === "connected launch" || example.name === "RTL delivery") {
        expect(leaves.some((leaf) => leaf.type === "text" && leaf.shadow)).toBe(true);
        expect(leaves.some((leaf) => leaf.type === "shape" && leaf.kind === "ellipse" && leaf.gradient)).toBe(true);
      } else {
        assert.isDefined(original);
        expect([layout.name, original.name]).toEqual(["Campaign", "Original"]);
        expect(layout.id).toBe(project.preferredExportLayoutId);
        const originals = original.screens.map(capture);
        expect(originals).toHaveLength(3);
        expect(new Set(originals).size).toBe(3);
        const phones = layout.screens.filter((screen) => screen.platform === "apple");
        expect(phones).toHaveLength(3);
        for (const [index, screen] of phones.entries()) {
          expect(originals[index]).toBeTruthy();
          if (example.name === "pasta night") {
            const crops = screen.elements.filter((layer) => layer.type === "screenshot");
            expect(crops.map((layer) => layer.assetUrl)).toEqual([originals[index], originals[index]]);
            expect(crops[0]!.crop!.y).toBeLessThan(crops[1]!.crop!.y);
          } else {
            expect(capture(screen)).toBe(originals[index]);
          }
        }
      }
      if (example.name === "parcel tracker") {
        expect(layout.mode).toBe("connected");
        const iphone = layout.screens.filter((screen) => screen.platform === "apple");
        const android = layout.screens.filter((screen) => screen.platform === "android");
        expect(android).toHaveLength(3);
        for (const screens of [iphone, android]) {
          const first = screens[0]!;
          expect(first.elements.find((element) => element.id === "route")).toMatchObject({
            type: "image",
            locked: true,
            width: first.artboard.width * screens.length,
          });
        }
        for (const screen of layout.screens) {
          const detail = screen.elements.find((element) => element.type === "screenshot");
          expect(capture(screen)).toBeTruthy();
          expect(detail?.assetUrl).toBe(capture(screen));
          expect(detail?.crop?.zoom).toBeGreaterThan(1);
        }
      }
      if (example.name === "connected launch") {
        expect(new Set(layout.screens.map(({ platform }) => platform))).toEqual(
          new Set(["apple", "android", "web"]),
        );
        expect(layout.screens.some(({ background }) => background.type === "image")).toBe(true);
        expect(leaves.some((leaf) => (leaf.type === "image" || leaf.type === "screenshot") && leaf.crop)).toBe(true);
        const framePresetIds = new Set(leaves
          .filter((leaf) => leaf.type === "device-frame")
          .map(({ deviceType }) => deviceType));
        const requiredFramePresetIds = [
          "iphone",
          "phone-modern-dark",
          "phone-punch-hole-dark",
          "browser",
          "browser-dark",
          "laptop-silver",
        ] as const;
        expect(requiredFramePresetIds.every((presetId) => framePresetIds.has(presetId))).toBe(true);
      }
      if (example.name === "RTL delivery") {
        expect(layout.mode).toBe("connected");
        expect(layout.screens.filter(({ locale }) => locale === "en")).toHaveLength(2);
        expect(layout.screens.filter(({ locale }) => locale === "ar")).toHaveLength(2);
      }
      const screen = layout.screens.find(({ id }) => id === example.screenId)!;
      const target = await resolveTarget(
        storeSpecsPath,
        screen.platform,
        screen.device,
        example.targetId,
      );
      const png = await exportScreenToPng({
        baseUrl: server.url,
        projectPath: example.projectPath,
        projectRevision: (await readProjectSnapshot(example.projectPath)).revision,
        layoutId: layout.id,
        screenId: example.screenId,
        target,
      });

      expect(inspectPng(png)).toEqual({
        width: target.width,
        height: target.height,
        hasAlpha: false,
      });
    }, 180_000);
  }
});
