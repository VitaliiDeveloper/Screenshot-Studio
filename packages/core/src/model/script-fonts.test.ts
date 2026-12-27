// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import {
  createTextElement,
  localizeBuiltInText,
  nearestFontWeight,
  recommendedScriptFont,
  retargetBuiltInText,
  type Element,
  type FontAsset,
} from "@screenshot-studio/core/model";

const jp = (weight: number): FontAsset => ({ family: "Noto Sans JP", source: "google", path: `assets/fonts/noto-sans-jp-${weight}.ttf`, weight });

describe("recommendedScriptFont", () => {
  it.each([
    ["zh", "Noto Sans SC"],
    ["zh-CN", "Noto Sans SC"],
    ["zh-Hans", "Noto Sans SC"],
    ["zh-SG", "Noto Sans SC"],
    ["zh-TW", "Noto Sans TC"],
    ["zh-Hant", "Noto Sans TC"],
    ["zh-MO", "Noto Sans TC"],
    ["zh-HK", "Noto Sans HK"],
    ["yue", "Noto Sans HK"],
    ["ja", "Noto Sans JP"],
    ["ja-JP", "Noto Sans JP"],
    ["ko", "Noto Sans KR"],
    ["ko-KR", "Noto Sans KR"],
  ])("maps %s to %s by the locale's script", (locale, family) => {
    expect(recommendedScriptFont(locale)?.family).toBe(family);
  });

  it.each(["en", "ar", "he", "uk", "el", "th", "not a locale", ""])("has no recommendation for %j", (locale) => {
    expect(recommendedScriptFont(locale)).toBeUndefined();
  });
});

describe("nearestFontWeight", () => {
  it("picks the closest weight and breaks ties toward the heavier cut", () => {
    expect(nearestFontWeight([400, 800], 600)).toBe(800);
    expect(nearestFontWeight([400, 700], 500)).toBe(400);
    expect(nearestFontWeight([300], 900)).toBe(300);
    expect(nearestFontWeight([], 400)).toBeUndefined();
  });
});

describe("built-in text retargeting", () => {
  const elements: Element[] = [
    { ...createTextElement({}), id: "headline", fontFamily: "Screenshot Studio Display", weight: 800 },
    { ...createTextElement({}), id: "custom", fontFamily: "Inter", weight: 700 },
    {
      id: "group", type: "group", x: 0, y: 0, width: 100, height: 100, rotation: 0, opacity: 1, locked: false, visible: true,
      children: [{ ...createTextElement({}), id: "body", fontFamily: "Screenshot Studio Sans", weight: 400 }],
    },
  ];
  const identities = (result: Element[]) => result
    .flatMap((element) => element.type === "group" ? element.children : [element])
    .map((leaf) => leaf.type === "text" ? `${leaf.id}:${leaf.fontFamily}:${leaf.weight}` : leaf.id);

  it("moves only built-in text, inside groups too, and keeps project fonts", () => {
    expect(identities(retargetBuiltInText(elements, [jp(400), jp(800)], "Noto Sans JP"))).toEqual([
      "headline:Noto Sans JP:800", "custom:Inter:700", "body:Noto Sans JP:400",
    ]);
    expect(() => retargetBuiltInText(elements, [], "Noto Sans JP")).toThrow('Font "Noto Sans JP" is not registered in the project');
  });

  it("localizes only when the locale's script font is registered", () => {
    expect(identities(localizeBuiltInText(elements, [jp(400)], "ja"))).toEqual([
      "headline:Noto Sans JP:400", "custom:Inter:700", "body:Noto Sans JP:400",
    ]);
    expect(localizeBuiltInText(elements, [jp(400)], "ko")).toEqual(elements);
    expect(localizeBuiltInText(elements, [jp(400)], "ar")).toEqual(elements);
  });
});
