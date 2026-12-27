// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { boxLineCapacity, explicitLines, graphemeLength, lengthHint } from "./translate-fit.js";

describe("translation helpers", () => {
  it("counts graphemes, hard lines, and box capacity the way the renderer lays lines out", () => {
    expect(graphemeLength("Café 👍🏽")).toBe(6);
    expect(explicitLines("a\r\nb\nc\rd")).toBe(4);
    expect(boxLineCapacity({ height: 120, size: 48, lineHeight: 1.2 })).toBe(2);
    expect(boxLineCapacity({ height: 115.2, size: 48, lineHeight: 1.2 })).toBe(2);
    expect(boxLineCapacity({ height: 40, size: 48, lineHeight: 1.2 })).toBe(0);
    expect(lengthHint(9)).toBe(13);
    expect(lengthHint(100)).toBe(130);
  });
});
