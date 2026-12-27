// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { transformerAppearance } from "./transformer-appearance.js";

describe("transformer appearance", () => {
  it("keeps the selection border and handles compact", () => {
    expect(transformerAppearance).toMatchObject({
      anchorSize: 6,
      anchorStrokeWidth: 1,
      borderStrokeWidth: 1,
    });
  });
});
