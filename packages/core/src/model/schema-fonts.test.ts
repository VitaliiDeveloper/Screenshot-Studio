// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, it, expect } from "vitest";
import {
  DEFAULT_FONT_WEIGHT,
  FONT_WEIGHT_MAX,
  FONT_WEIGHT_MIN,
  FONT_WEIGHT_STEP,
  FontWeight,
  parseProject,
  ProjectValidationError,
} from "./index.js";
import { setRawFonts, validProject } from "./schema-test-fixtures.js";

describe("FontWeight", () => {
  it("publishes one bounded default contract for every consumer", () => {
    expect(FONT_WEIGHT_MIN).toBe(100);
    expect(FONT_WEIGHT_MAX).toBe(900);
    expect(FONT_WEIGHT_STEP).toBe(100);
    expect(DEFAULT_FONT_WEIGHT).toBe(400);
    expect(FontWeight.parse(undefined)).toBe(DEFAULT_FONT_WEIGHT);
    expect(FontWeight.parse(FONT_WEIGHT_MIN)).toBe(FONT_WEIGHT_MIN);
    expect(FontWeight.parse(FONT_WEIGHT_MAX)).toBe(FONT_WEIGHT_MAX);
    expect(FontWeight.safeParse(FONT_WEIGHT_MIN - 1).success).toBe(false);
    expect(FontWeight.safeParse(FONT_WEIGHT_MAX + 1).success).toBe(false);
    expect(FontWeight.safeParse(450.5).success).toBe(false);
  });
});

describe("FontAsset", () => {
  it("accepts a file-backed uploaded font", () => {
    const p = validProject();
    setRawFonts(p, [{ family: "Pacifico", source: "uploaded", path: "assets/fonts/Pacifico-Regular.ttf", weight: 400 }]);
    expect(() => parseProject(p)).not.toThrow();
  });

  it("accepts google as file provenance", () => {
    const p = validProject();
    setRawFonts(p, [{ family: "Inter", source: "google", path: "assets/fonts/inter-400.ttf", weight: 400 }]);
    expect(() => parseProject(p)).not.toThrow();
  });

  it("rejects legacy base64 font data", () => {
    const p = validProject();
    setRawFonts(p, [{ family: "Pacifico", source: "uploaded", data: "AAAA", weight: 400 }]);
    expect(() => parseProject(p)).toThrow(ProjectValidationError);
  });

  it("rejects duplicate font family and weight", () => {
    const p = validProject();
    setRawFonts(p, [
      { family: "Inter", source: "uploaded", path: "assets/fonts/inter-a.ttf", weight: 400 },
      { family: "Inter", source: "google", path: "assets/fonts/inter-b.ttf", weight: 400 },
    ]);
    expect(() => parseProject(p)).toThrow(ProjectValidationError);
  });
});
