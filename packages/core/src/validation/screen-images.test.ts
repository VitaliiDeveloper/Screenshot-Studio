// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { createImageElement, parseProject, type Element } from "@screenshot-studio/core/model";
import { missingImagesOnScreen } from "./screen-images.js";

const image = (id: string, x: number, patch: Partial<Element> = {}) => ({
  ...createImageElement({ assetUrl: `assets/${id}.png` }), id, x, y: 10, width: 40, height: 40, rotation: 0, ...patch,
}) as Element;

function project(mode: "isolated" | "connected", direction: "ltr" | "rtl" = "ltr") {
  const screen = (id: string, elements: Element[]) => ({
    id, name: id, platform: "apple", device: "iphone", locale: "en", direction,
    artboard: { width: 100, height: 200 },
    background: { type: "solid", color: "#101827" },
    elements,
  });
  return parseProject({
    meta: { name: "T", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{
      id: "default", name: "Default", mode,
      screens: [
        screen("first", [
          image("spill", 80),
          image("inside", 20),
          image("hidden", 80, { visible: false }),
          { id: "group", type: "group", x: 70, y: 0, width: 80, height: 80, children: [image("grouped", 20), image("grouped-inside", -60)] } as Element,
        ]),
        { ...screen("second", []), background: { type: "image", assetUrl: "assets/second.png", fit: "cover", color: "#000000" } },
        screen("third", []),
      ],
    }],
  });
}

const onScreen = (value: ReturnType<typeof project>, screenId: string) =>
  missingImagesOnScreen(value, "default", screenId, () => true).map(({ elementId }) => elementId);

describe("missingImagesOnScreen", () => {
  it("keeps an isolated screen's missing images to that screen", () => {
    expect(onScreen(project("isolated"), "first")).toEqual(["spill", "inside", "grouped", "grouped-inside"]);
    expect(onScreen(project("isolated"), "second")).toEqual([null]);
    expect(onScreen(project("isolated"), "third")).toEqual([]);
    expect(missingImagesOnScreen(project("isolated"), "default", "first", () => false)).toEqual([]);
  });

  it("adds a connected neighbour's layers only where they reach this artboard", () => {
    expect(onScreen(project("connected"), "second")).toEqual(["spill", "grouped", null]);
    expect(onScreen(project("connected"), "third")).toEqual([]);
    // An RTL strip runs right to left, so a layer past the right edge reaches no later screen.
    expect(onScreen(project("connected", "rtl"), "second")).toEqual([null]);
  });
});
