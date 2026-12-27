// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { runSheetCommand } from "./sheet-command.js";

afterEach(removeTempRoots);

async function project() {
  const root = await makeTempRoot("sheet-command-");
  const path = join(root, "app-store-screenshots.json");
  await writeFile(path, "{}");
  const capture = (name: string) => sharp({ create: { width: 600, height: 1300, channels: 3, background: "#336699" } })
    .png().toFile(join(root, name)).then(() => join(root, name));
  return { root, path, captures: [await capture("01.png"), await capture("02.png")] };
}

describe("runSheetCommand", () => {
  it("writes the images to one sheet in the project's export folder and lists them in order", async () => {
    const { root, path, captures } = await project();

    const output = await runSheetCommand(path, captures, { name: "captures" });

    const sheet = join(root, "export", "contact-sheets", "captures.png");
    expect(output).toContain(`Contact sheet ${sheet} (`);
    expect(output).toContain(`  1 ${captures[0]}\n  2 ${captures[1]}`);
    // Side by side in one row, each at its own size.
    const { width, height } = await sharp(sheet).metadata();
    expect(width).toBeGreaterThan(1200);
    expect(height).toBeLessThan(1400);
  });

  it("refuses a name that is not a plain file name, a missing project, and a file that is not an image", async () => {
    const { root, path, captures } = await project();
    await writeFile(join(root, "notes.txt"), "not an image");

    await expect(runSheetCommand(path, captures, { name: "../x" })).rejects.toThrow("--name takes");
    await expect(runSheetCommand(join(root, "missing.json"), captures, {})).rejects.toThrow("No project at");
    await expect(runSheetCommand(path, [join(root, "notes.txt")], {})).rejects.toThrow("Could not read one of these as an image");
    await expect(runSheetCommand(path, [], {})).rejects.toThrow("Usage: screenshots sheet");
  });
});
