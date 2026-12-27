// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, it, expect } from "vitest";
import { parseProject, ProjectValidationError, SCHEMA_VERSION } from "./index.js";
import { validProject } from "./schema-test-fixtures.js";

const LEGACY_SCREEN_FAMILIES = [
  ["apple", "iphone"],
  ["apple", "ipad"],
  ["apple", "macos"],
  ["apple", "tvos"],
  ["apple", "watchos"],
  ["android", "phone"],
  ["android", "tablet-7"],
  ["android", "tablet-10"],
  ["windows", "desktop"],
  ["web", "desktop"],
  ["web", "laptop"],
  ["web", "tablet"],
  ["web", "mobile"],
] as const;

const LEGACY_DEVICE_FRAME_IDS = [
  "iphone", "android-phone", "tablet", "desktop", "laptop", "browser", "tv", "watch",
] as const;

describe("parseProject", () => {
  it("accepts a valid project and applies element defaults", () => {
    const project = parseProject(validProject());
    const el = project.layouts[0]!.screens[0]!.elements[0]!;
    expect(el.opacity).toBe(1);
    expect(el.visible).toBe(true);
    expect(el.rotation).toBe(0);
  });

  it("accepts connected mode", () => {
    const raw = validProject();
    raw.layouts[0]!.mode = "connected";
    expect(parseProject(raw).layouts[0]!.mode).toBe("connected");
  });

  it("accepts the complete schema v1 project without mutating the raw input", () => {
    const raw = validProject();
    raw.meta.schemaVersion = 1 as typeof SCHEMA_VERSION;
    const before = structuredClone(raw);

    const project = parseProject(raw);

    expect(project.meta.schemaVersion).toBe(1);
    expect(project.layouts[0]!.screens[0]!.direction).toBe("ltr");
    expect(raw).toEqual(before);
  });

  it.each(LEGACY_SCREEN_FAMILIES)(
    "keeps strict-v1 %s/%s project literals valid without migration",
    (platform, device) => {
      const raw = validProject();
      Object.assign(raw.layouts[0]!.screens[0]!, { platform, device });

      const parsed = parseProject(raw);

      expect(parsed.meta.schemaVersion).toBe(1);
      expect(parsed.layouts[0]!.screens[0]).toMatchObject({ platform, device });
    },
  );

  it("keeps every legacy device-frame literal valid in a strict-v1 project", () => {
    const raw = validProject();
    (raw.layouts[0]!.screens[0]! as unknown as { elements: unknown[] }).elements =
      LEGACY_DEVICE_FRAME_IDS.map((deviceType, index) => ({
        id: `legacy-frame-${index}`,
        type: "device-frame",
        x: 0,
        y: 0,
        width: 100,
        height: 200,
        deviceType,
      }));

    const parsed = parseProject(raw);

    expect(parsed.meta.schemaVersion).toBe(1);
    expect(parsed.layouts[0]!.screens[0]!.elements.map((element) =>
      element.type === "device-frame" ? element.deviceType : undefined))
      .toEqual(LEGACY_DEVICE_FRAME_IDS);
  });

  it.each([
    ["apple", "visionos"],
    ["android", "chromebook"],
    ["android", "tv"],
    ["android", "wear"],
    ["android", "automotive"],
    ["android", "xr"],
    ["windows", "xbox"],
    ["windows", "holographic"],
  ] as const)("accepts the widened %s/%s output family", (platform, device) => {
    const raw = validProject();
    Object.assign(raw.layouts[0]!.screens[0]!, { platform, device });

    expect(parseProject(raw).layouts[0]!.screens[0]).toMatchObject({ platform, device });
  });

  it("rejects square orientation as an unknown persisted Screen field", () => {
    const raw = validProject();
    Object.assign(raw.layouts[0]!.screens[0]!, { orientation: "square" });

    expect(() => parseProject(raw)).toThrow(ProjectValidationError);
  });

  it.each([2, 10])("rejects newer schema version %s and says to update the CLI", (version) => {
    const raw = validProject();
    raw.meta.schemaVersion = version as typeof SCHEMA_VERSION;

    expect(() => parseProject(raw)).toThrow(
      `Project schema version ${version} is newer than this build supports (version 1). `
      + "Update the Screenshot Studio CLI to open it: npm install --global @screenshot-studio/cli@latest, "
      + "or brew upgrade screenshot-studio.",
    );
  });

  it.each([0, 1.5])("rejects schema version %s, which has no migration, with a dedicated error", (version) => {
    const raw = validProject();
    raw.meta.schemaVersion = version as typeof SCHEMA_VERSION;

    expect(() => parseProject(raw)).toThrow(
      `Unsupported project schema version ${version}. This build reads version 1 and has no migration from version ${version}.`,
    );
  });

  it.each([
    ["missing", undefined],
    ["non-numeric", "1"],
  ])("rejects a %s schema version through strict validation", (_case, version) => {
    const raw = validProject() as unknown as {
      meta: Record<string, unknown>;
    };
    const meta = raw.meta as Record<string, unknown>;
    if (version === undefined) delete meta.schemaVersion;
    else meta.schemaVersion = version;

    expect(() => parseProject(raw)).toThrow(ProjectValidationError);
  });

  it("does not migrate the historical incomplete v1 structure", () => {
    const raw = validProject() as unknown as {
      meta: Record<string, unknown>;
      layouts: Array<{ mode?: unknown }>;
    };
    delete raw.layouts[0]!.mode;
    (raw.meta as Record<string, unknown>).schemaVersion = 1;

    expect(() => parseProject(raw)).toThrow(ProjectValidationError);
  });

  it("accepts strict linear-gradient and image backgrounds with defaults", () => {
    const gradient = validProject() as unknown as {
      layouts: Array<{ screens: Array<Record<string, unknown>> }>;
    };
    const gradientScreen = gradient.layouts[0]!.screens[0]!;
    gradientScreen.background = { type: "linear-gradient", from: "#112233", to: "#AABBCC" };
    expect(parseProject(gradient).layouts[0]!.screens[0]!.background).toEqual({
      type: "linear-gradient", from: "#112233", to: "#AABBCC", angle: 0,
    });

    const image = validProject() as unknown as {
      layouts: Array<{ screens: Array<Record<string, unknown>> }>;
    };
    const imageScreen = image.layouts[0]!.screens[0]!;
    imageScreen.background = { type: "image", assetUrl: "assets/background.png" };
    expect(parseProject(image).layouts[0]!.screens[0]!.background).toEqual({
      type: "image", assetUrl: "assets/background.png", fit: "cover", color: "#000000",
    });
  });

  it("rejects invalid background values and unknown fields", () => {
    for (const background of [
      { type: "linear-gradient", from: "#000000", to: "#FFFFFF", angle: 361 },
      { type: "image", assetUrl: "", fit: "cover", color: "#000000" },
      { type: "solid", color: "#000000", opacity: 0.5 },
    ]) {
      const raw = validProject() as unknown as {
        layouts: Array<{ screens: Array<Record<string, unknown>> }>;
      };
      raw.layouts[0]!.screens[0]!.background = background;
      expect(() => parseProject(raw)).toThrow(ProjectValidationError);
    }
  });

  it("validates root and store-target variant relationships", () => {
    const raw = validProject();
    const variant = structuredClone(raw.layouts[0]!.screens[0]!);
    variant.id = "hero-65";
    variant.artboard = { width: 1284, height: 2778 };
    Object.assign(variant, {
      variantOf: raw.layouts[0]!.screens[0]!.id,
      storeTargetId: "6.5",
    });
    raw.layouts[0]!.screens.push(variant);
    expect(parseProject(raw).layouts[0]!.screens[1]).toMatchObject({
      variantOf: raw.layouts[0]!.screens[0]!.id,
      storeTargetId: "6.5",
    });

    const missingTarget = structuredClone(raw);
    delete (missingTarget.layouts[0]!.screens[1]! as unknown as Record<string, unknown>).storeTargetId;
    expect(() => parseProject(missingTarget)).toThrow(/variantOf requires storeTargetId/);

    const duplicate = structuredClone(raw);
    duplicate.layouts[0]!.screens.push({ ...structuredClone(duplicate.layouts[0]!.screens[1]!), id: "hero-65-copy" });
    expect(() => parseProject(duplicate)).toThrow(/duplicate store target variant/);
  });

  it("accepts standalone exact-size screens only for an independent screen set", () => {
    const independent = validProject();
    const standalone = structuredClone(independent.layouts[0]!.screens[0]!);
    standalone.id = "standalone-small";
    standalone.name = "Standalone small";
    Object.assign(standalone, { storeTargetId: "small" });
    independent.layouts[0]!.screens.push(standalone);

    expect(parseProject(independent).layouts[0]!.screens[1]).toMatchObject({
      id: "standalone-small",
      storeTargetId: "small",
    });
    expect(parseProject(independent).layouts[0]!.screens[1]!.variantOf).toBeUndefined();

    const synchronized = structuredClone(independent);
    Object.assign(synchronized.layouts[0]!, {
      screenSetPolicies: [{
        platform: "apple",
        device: "iphone",
        locale: "en",
        mode: "synchronized",
      }],
    });
    expect(() => parseProject(synchronized))
      .toThrow(/must match the root screen count and order/);
  });

  it("accepts a strict synchronized screen-set policy only when every target matches root order", () => {
    const raw = validProject();
    const secondRoot = structuredClone(raw.layouts[0]!.screens[0]!);
    secondRoot.id = "s2";
    secondRoot.name = "Screen 2";
    const firstVariant = structuredClone(raw.layouts[0]!.screens[0]!);
    firstVariant.id = "s1-small";
    Object.assign(firstVariant, { variantOf: "s1", storeTargetId: "small" });
    const secondVariant = structuredClone(secondRoot);
    secondVariant.id = "s2-small";
    Object.assign(secondVariant, { variantOf: "s2", storeTargetId: "small" });
    raw.layouts[0]!.screens.push(secondRoot, firstVariant, secondVariant);
    Object.assign(raw.layouts[0]!, {
      screenSetPolicies: [{
        platform: "apple",
        device: "iphone",
        locale: "en",
        mode: "synchronized",
      }],
    });

    expect(parseProject(raw).layouts[0]!.screenSetPolicies?.[0]?.mode)
      .toBe("synchronized");

    const missingSlot = structuredClone(raw);
    missingSlot.layouts[0]!.screens.pop();
    expect(() => parseProject(missingSlot)).toThrow(/must match the root screen count and order/);

    const wrongOrder = structuredClone(raw);
    const variants = wrongOrder.layouts[0]!.screens.splice(2, 2);
    wrongOrder.layouts[0]!.screens.push(variants[1]!, variants[0]!);
    expect(() => parseProject(wrongOrder)).toThrow(/must match the root screen count and order/);
  });

  it("rejects duplicate or orphaned screen-set policies", () => {
    const duplicate = validProject();
    Object.assign(duplicate.layouts[0]!, {
      screenSetPolicies: [
        { platform: "apple", device: "iphone", locale: "en", mode: "independent" },
        { platform: "apple", device: "iphone", locale: "en", mode: "synchronized" },
      ],
    });
    expect(() => parseProject(duplicate)).toThrow(/duplicate screen set policy/);

    const orphaned = validProject();
    Object.assign(orphaned.layouts[0]!, {
      screenSetPolicies: [{
        platform: "web",
        device: "desktop",
        locale: "en",
        mode: "independent",
      }],
    });
    expect(() => parseProject(orphaned)).toThrow(/has no matching output family/);
  });

  it("rejects duplicate screen ids before resolving variant references", () => {
    const raw = validProject();
    raw.layouts[0]!.screens.push(structuredClone(raw.layouts[0]!.screens[0]!));
    expect(() => parseProject(raw)).toThrow(/duplicate screen id/);
  });

  it("rejects unknown keys (strict contract)", () => {
    const bad = validProject();
    (bad as Record<string, unknown>).unexpected = true;
    expect(() => parseProject(bad)).toThrow(ProjectValidationError);
  });

  it("rejects a non-hex color", () => {
    const bad = validProject();
    bad.layouts[0]!.screens[0]!.background.color = "black";
    expect(() => parseProject(bad)).toThrow(ProjectValidationError);
  });

  it("rejects an unknown element type via the discriminated union", () => {
    const bad = validProject();
    (bad.layouts[0]!.screens[0]!.elements[0] as Record<string, unknown>).type = "screenshot";
    expect(() => parseProject(bad)).toThrow(ProjectValidationError);
  });

  it("requires at least one screen", () => {
    const bad = validProject();
    bad.layouts[0]!.screens = [];
    expect(() => parseProject(bad)).toThrow(ProjectValidationError);
  });
});
