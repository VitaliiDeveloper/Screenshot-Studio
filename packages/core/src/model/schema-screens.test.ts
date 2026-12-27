// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, it, expect } from "vitest";
import { parseProject, ProjectValidationError, Screen } from "./index.js";
import { validProject } from "./schema-test-fixtures.js";

describe("Screen platform/device union", () => {
  const baseScreen = {
    id: "s1",
    name: "S",
    locale: "en",
    artboard: { width: 1320, height: 2868 },
    background: { type: "solid", color: "#000000" },
    elements: [],
  };

  it("accepts apple/ipad", () => {
    const r = Screen.safeParse({
      ...baseScreen,
      platform: "apple",
      device: "ipad",
      artboard: { width: 2064, height: 2752 },
    });
    expect(r.success).toBe(true);
  });

  it("accepts android/phone", () => {
    const r = Screen.safeParse({
      ...baseScreen,
      platform: "android",
      device: "phone",
      artboard: { width: 1080, height: 1920 },
    });
    expect(r.success).toBe(true);
  });

  it.each(["tablet-7", "tablet-10"] as const)("accepts android/%s", (device) => {
    expect(Screen.safeParse({ ...baseScreen, platform: "android", device }).success).toBe(true);
  });

  it("rejects promotion as an Android device", () => {
    const raw = validProject();
    raw.layouts[0]!.screens[0] = { ...raw.layouts[0]!.screens[0]!, platform: "android", device: "promotion" } as never;
    expect(() => parseProject(raw)).toThrow(/device/);
  });

  it.each(["desktop", "laptop", "tablet", "mobile"] as const)("accepts web/%s", (device) => {
    expect(Screen.safeParse({ ...baseScreen, platform: "web", device }).success).toBe(true);
  });

  it("rejects apple/phone", () => {
    expect(Screen.safeParse({ ...baseScreen, platform: "apple", device: "phone" }).success).toBe(false);
  });

  it("rejects android/iphone", () => {
    expect(Screen.safeParse({ ...baseScreen, platform: "android", device: "iphone" }).success).toBe(false);
  });
});

describe("Screen direction", () => {
  it("defaults an existing v1 screen to ltr", () => {
    expect(parseProject(validProject()).layouts[0]!.screens[0]!.direction).toBe("ltr");
  });

  it("accepts an explicit rtl direction", () => {
    const project = validProject();
    (project.layouts[0]!.screens[0] as Record<string, unknown>).direction = "rtl";

    expect(parseProject(project).layouts[0]!.screens[0]!.direction).toBe("rtl");
  });

  it("rejects an unknown direction", () => {
    const project = validProject();
    (project.layouts[0]!.screens[0] as Record<string, unknown>).direction = "auto";

    expect(() => parseProject(project)).toThrow(ProjectValidationError);
  });

  it("requires every screen in one locale set to share a direction", () => {
    const project = validProject();
    (project.layouts[0]!.screens[0] as Record<string, unknown>).direction = "ltr";
    project.layouts[0]!.screens.push({
      ...structuredClone(project.layouts[0]!.screens[0]!),
      id: "s2",
      name: "Screen 2",
    });
    (project.layouts[0]!.screens[1] as Record<string, unknown>).direction = "rtl";

    expect(() => parseProject(project)).toThrow(ProjectValidationError);
  });
});
