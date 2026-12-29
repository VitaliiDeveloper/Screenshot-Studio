// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildRenderPage } from "./render-page-build.mjs";

describe("buildRenderPage", () => {
  it("bundles one self-contained browser script with the core engine and built-in font faces", async () => {
    const { code, inputs } = await buildRenderPage();

    expect(code.length).toBeGreaterThan(10_000);
    expect(code).not.toMatch(/\brequire\(["']|from\s*["']node:|import\(["']/);
    expect(code).toContain("Screenshot Studio Display");
    expect(code).toContain("/fonts/screenshot-studio-sans-regular-v1.ttf");
    const engineRender = resolve(import.meta.dirname, "../../core/src/engine/render.ts");
    expect(inputs).toContain(engineRender);
    expect(inputs.every((input) => resolve(input) === input)).toBe(true);
  }, 60_000);

  it("is deterministic so the editor and the CLI serve identical bytes", async () => {
    const [first, second] = await Promise.all([buildRenderPage(), buildRenderPage()]);

    expect(second.code).toBe(first.code);
  }, 60_000);
});
