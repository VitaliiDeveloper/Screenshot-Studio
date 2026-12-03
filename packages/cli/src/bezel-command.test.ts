// SPDX-License-Identifier: Apache-2.0
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { GroupElement } from "@screenshot-studio/core/model";
import { COMMAND_FLAG_SPECS, parseCliCommandFlags, parseCommandFlags } from "./command-flags.js";
import { resolveElementAction, runElementCommand } from "./element-commands.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** A 200x400 bezel: opaque frame, transparent outside corners, and a 160x360 screen at 20,20. */
async function bezelPng(options: { opaque?: boolean } = {}): Promise<Buffer> {
  const width = 200;
  const height = 400;
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const corner = (x < 4 || x >= width - 4) && (y < 4 || y >= height - 4);
      const screen = x >= 20 && x < 180 && y >= 20 && y < 380;
      const island = x >= 80 && x < 120 && y >= 28 && y < 40;
      data[offset] = 16;
      data[offset + 1] = 16;
      data[offset + 2] = 18;
      data[offset + 3] = options.opaque || island ? 255 : corner || screen ? 0 : 255;
    }
  }
  return sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "bezel-command-"));
  roots.push(dir);
  const projectPath = join(dir, "app-store-screenshots.json");
  await mkdir(join(dir, "assets"));
  await writeFile(join(dir, "assets/bezel.png"), await bezelPng());
  await writeFile(join(dir, "assets/flat.png"), await bezelPng({ opaque: true }));
  await writeFile(join(dir, "assets/flat.jpg"), await sharp(await bezelPng({ opaque: true })).jpeg().toBuffer());
  await writeFile(join(dir, "assets/shot.png"), await sharp({
    create: { width: 1206, height: 2622, channels: 3, background: "#FF0000" },
  }).png().toBuffer());
  await writeFile(join(dir, "assets/notes.png"), "not an image");
  const project = {
    meta: { name: "Bezels", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{
      id: "default",
      name: "Default",
      mode: "isolated",
      screens: [{
        id: "hero", name: "hero", platform: "apple", device: "iphone", locale: "en", direction: "ltr",
        artboard: { width: 1000, height: 1500 }, background: { type: "solid", color: "#111111" }, elements: [],
      }],
    }],
  };
  await writeFile(projectPath, JSON.stringify(project));
  return { dir, projectPath };
}

async function savedElements(projectPath: string) {
  const saved = JSON.parse(await readFile(projectPath, "utf8"));
  return saved.layouts[0].screens[0].elements as unknown[];
}

describe("element bezel arguments", () => {
  it("parses the screen, bezel, screenshot, and optional geometry", () => {
    expect(resolveElementAction(["bezel", "hero", "assets/bezel.png"], {
      screenshot: "assets/shot.png",
      "screen-area": "20,20,160,360",
      "screen-radius": "12",
      x: "-40",
      y: "100",
      width: "400",
    })).toEqual({
      kind: "bezel",
      screen: "hero",
      bezel: "assets/bezel.png",
      screenshot: "assets/shot.png",
      screenArea: { x: 20, y: 20, width: 160, height: 360 },
      screenRadius: 12,
      x: -40,
      y: 100,
      width: 400,
    });
  });

  it("rejects a missing screenshot, malformed numbers, extra arguments, and stray bezel flags", () => {
    expect(() => resolveElementAction(["bezel", "hero", "assets/bezel.png"], {})).toThrow(/requires --screenshot/);
    expect(() => resolveElementAction(["bezel", "hero"], { screenshot: "a.png" })).toThrow(/Usage: screenshots element bezel/);
    expect(() => resolveElementAction(["bezel", "hero", "b.png", "extra"], { screenshot: "a.png" })).toThrow(/Usage/);
    expect(() => resolveElementAction(["bezel", "hero", "b.png"], { screenshot: "a.png", width: "0" }))
      .toThrow(/--width must be a positive number/);
    expect(() => resolveElementAction(["bezel", "hero", "b.png"], { screenshot: "a.png", "screen-radius": "-1" }))
      .toThrow(/--screen-radius must be zero or a positive number/);
    expect(() => resolveElementAction(["bezel", "hero", "b.png"], { screenshot: "a.png", x: "" }))
      .toThrow(/--x must be a number/);
    expect(() => resolveElementAction(["bezel", "hero", "b.png"], { screenshot: "a.png", "screen-area": "1,2,3" }))
      .toThrow(/x,y,width,height/);
    expect(() => resolveElementAction(["add", "hero"], { type: "shape", screenshot: "a.png" }))
      .toThrow(/--screenshot applies only to element bezel/);
    expect(() => resolveElementAction(["list"], { width: "10" })).toThrow(/--width applies only to element bezel/);
  });

  it("declares the bezel flags on the element command and scopes a dangling one to bezel", () => {
    expect(parseCommandFlags(
      ["bezel", "hero", "assets/b.png", "--screenshot", "assets/s.png", "--x", "-12"],
      COMMAND_FLAG_SPECS.element,
    ).flags).toEqual({ screenshot: "assets/s.png", x: "-12" });
    expect(() => parseCliCommandFlags("element", ["add", "hero", "--width"]))
      .toThrow(/--width applies only to element bezel/);
  });
});

describe("element bezel", () => {
  it("detects the screen area and adds a schema-valid screenshot-under-bezel group", async () => {
    const { projectPath } = await fixture();
    const output = await runElementCommand(projectPath, ["bezel", "hero", "assets/bezel.png"], {
      screenshot: "assets/shot.png",
    });
    expect(output).toMatch(/^Added device bezel hero\/\S+ \(600x1200\)$/m);
    expect(output).toContain("screen area 160x360 at 20,20 of the 200x400 bezel (detected)");

    const [group] = await savedElements(projectPath);
    const parsed = GroupElement.parse(group);
    // Default placement: 80% of the 1500px artboard height, centred on the 1000px width.
    expect(parsed).toMatchObject({ x: 200, y: 150, width: 600, height: 1200, name: "Device bezel" });
    expect(parsed.children).toMatchObject([
      { type: "screenshot", name: "Screen", assetUrl: "assets/shot.png", x: 60, y: 60, width: 480, height: 1080, fit: "cover", cornerRadius: 0 },
      { type: "image", name: "Bezel", assetUrl: "assets/bezel.png", x: 0, y: 0, width: 600, height: 1200, fit: "contain" },
    ]);
    expect(output).toContain(`screenshot ${parsed.children[0]!.id}, bezel image ${parsed.children[1]!.id}`);
  });

  it("uses an explicit screen area, radius, and placement without detection", async () => {
    const { projectPath } = await fixture();
    const output = await runElementCommand(projectPath, ["bezel", "hero", "assets/flat.png"], {
      screenshot: "assets/shot.png",
      "screen-area": "10,10,180,380",
      "screen-radius": "20",
      x: "50",
      y: "60",
      width: "100",
    });
    expect(output).toContain("screen area 180x380 at 10,10 of the 200x400 bezel\n");
    const [group] = await savedElements(projectPath);
    expect(GroupElement.parse(group)).toMatchObject({
      x: 50,
      y: 60,
      width: 100,
      height: 200,
      children: [{ x: 5, y: 5, width: 90, height: 190, cornerRadius: 10 }, { width: 100, height: 200 }],
    });
  });

  it("explains how to recover when a bezel has no transparent screen, and leaves the project unchanged", async () => {
    const { projectPath } = await fixture();
    const before = await readFile(projectPath, "utf8");
    for (const bezel of ["assets/flat.png", "assets/flat.jpg"]) {
      await expect(runElementCommand(projectPath, ["bezel", "hero", bezel], { screenshot: "assets/shot.png" }))
        .rejects.toThrow(/no transparent screen area.*Pass --screen-area x,y,width,height/s);
    }
    await expect(readFile(projectPath, "utf8")).resolves.toBe(before);
  });

  it("refuses media outside the project, non-images, unknown screens, and areas outside the bezel", async () => {
    const { dir, projectPath } = await fixture();
    const before = await readFile(projectPath, "utf8");
    const run = (bezel: string, flags: Record<string, string>, screen = "hero") =>
      runElementCommand(projectPath, ["bezel", screen, bezel], { screenshot: "assets/shot.png", ...flags });

    await expect(run(join(dir, "assets/bezel.png"), {})).rejects.toThrow(/must be project-relative/);
    await expect(run("../bezel.png", {})).rejects.toThrow(/must be project-relative|not found/);
    await expect(run("assets/missing.png", {})).rejects.toThrow(/not found in project/);
    await expect(run("assets/notes.png", {})).rejects.toThrow();
    await expect(run("assets/bezel.png", { screenshot: "assets/notes.png" })).rejects.toThrow();
    await expect(run("assets/bezel.png", {}, "nope")).rejects.toThrow(/Unknown screen "nope"/);
    await expect(run("assets/bezel.png", { "screen-area": "100,20,160,360" }))
      .rejects.toThrow(/must lie inside the 200x400 bezel image/);
    await expect(readFile(projectPath, "utf8")).resolves.toBe(before);
  });
});
