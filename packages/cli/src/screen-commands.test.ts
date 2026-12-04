// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import type { Project } from "@screenshot-studio/core/model";
import { DEFAULT_STORE_SPECS } from "@screenshot-studio/core/export";
import { updateProjectFile } from "./project-io.js";
import {
  addScreenToProject,
  formatScreenList,
  removeScreenFromProject,
  reorderScreenInProject,
  resolveScreenAction,
  runScreenCommand,
} from "./screen-commands.js";

// Each scenario chains several locked, fsync'd project writes: well under a second idle, but
// several seconds on Windows while the full suite saturates disk and CPU.
const DURABLE_SCENARIO_TIMEOUT_MS = 20_000;

const temporaryRoots: string[] = [];

// Windows can briefly hold fresh temp files open (indexing, antivirus): retry instead of failing.
afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
});

async function temporaryDirectory(prefix: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  temporaryRoots.push(directory);
  return directory;
}

const specs = structuredClone(DEFAULT_STORE_SPECS);
specs.platforms.apple.families.iphone.leadStoreSizeId = "6.9";
specs.platforms.apple.families.iphone.targets = [
  { id: "6.9", label: "6.9", width: 1320, height: 2868, orientation: "portrait" },
  { id: "6.5", label: "6.5", width: 1284, height: 2778, orientation: "portrait" },
];
specs.platforms.apple.families.ipad.targets = [
  { id: "13", label: "13", width: 2048, height: 2732, orientation: "portrait" },
];
specs.platforms.android.families.phone.targets = [
  { id: "phone-portrait", label: "Phone", width: 1080, height: 1920, orientation: "portrait" },
];

function sampleProject(): Project {
  return {
    meta: { name: "CLI Project", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [
      {
        id: "default",
        name: "Default",
        mode: "connected",
        screens: [
          {
            id: "hero",
            name: "Hero",
            platform: "apple",
            device: "iphone",
            locale: "en",
            direction: "ltr",
            artboard: { width: 1320, height: 2868 },
            background: { type: "solid", color: "#101827" },
            elements: [],
          },
          {
            id: "details",
            name: "Details",
            platform: "apple",
            device: "iphone",
            locale: "en",
            direction: "ltr",
            artboard: { width: 1320, height: 2868 },
            background: { type: "solid", color: "#101827" },
            elements: [],
          },
        ],
      },
    ],
  };
}

describe("screen commands", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("rejects a flag the subcommand would ignore", () => {
    expect(() => resolveScreenAction(["list"], { json: "true" })).toThrow("--json applies only to screen show");
    expect(() => resolveScreenAction(["rm", "hero"], { to: "2" })).toThrow("--to applies only to screen reorder");
    expect(resolveScreenAction(["show", "hero"], { json: "true" })).toEqual({ kind: "show", id: "hero" });
  });

  it("resolves screen subcommands from args and flags", () => {
    expect(resolveScreenAction(["list"], {})).toEqual({ kind: "list" });
    expect(resolveScreenAction(["rm", "hero"], {})).toEqual({ kind: "rm", id: "hero" });
    expect(resolveScreenAction(["rm", "hero"], { cascade: "true" })).toEqual({
      kind: "rm", id: "hero", cascadeVariants: true,
    });
    expect(resolveScreenAction(["reorder", "hero"], { to: "2" })).toEqual({
      kind: "reorder",
      id: "hero",
      to: 2,
    });
    expect(resolveScreenAction(["add"], { platform: "apple", device: "iphone", locale: "en" })).toEqual({
      kind: "add",
      options: { platform: "apple", device: "iphone", locale: "en" },
    });
    expect(resolveScreenAction(["add"], {
      platform: "apple",
      device: "iphone",
      locale: "ar",
      direction: "rtl",
    })).toEqual({
      kind: "add",
      options: { platform: "apple", device: "iphone", locale: "ar", direction: "rtl" },
    });
  });

  it("rejects malformed screen subcommands", () => {
    expect(() => resolveScreenAction([], {})).toThrow(/Usage: screenshots screen/);
    expect(() => resolveScreenAction(["rm"], {})).toThrow(/screen rm <id>/);
    expect(() => resolveScreenAction(["fill-sizes"], {})).toThrow(/screen fill-sizes <id>/);
    expect(() => resolveScreenAction(["reorder", "hero"], {})).toThrow(/--to/);
    expect(() => resolveScreenAction(["migrate-lead"], { platform: "apple", device: "iphone" }))
      .toThrow("screen migrate-lead requires --from");
    expect(() => resolveScreenAction(["add"], { platform: "apple", device: "iphone" })).toThrow(/--locale/);
    expect(() => resolveScreenAction(["add"], {
      platform: "apple", device: "iphone", locale: "ar", direction: "auto",
    })).toThrow(/ltr or rtl/);
  });

  it("formats screens in export order", () => {
    const source = sampleProject();
    const screens = source.layouts[0]!.screens;
    screens.push({
      ...structuredClone(screens[0]!),
      id: "hero-65",
      variantOf: "hero",
      storeTargetId: "6.5",
    });
    expect(formatScreenList(source, "default")).toBe(
      "1 hero apple/iphone en Hero\n2 details apple/iphone en Details\n"
      + "3 hero-65 apple/iphone en Hero target=6.5 variant-of=hero",
    );
  });

  it("identifies an independent exact-size screen without claiming it is paired", () => {
    const source = sampleProject();
    source.layouts[0]!.screens.push({
      ...structuredClone(source.layouts[0]!.screens[0]!),
      id: "standalone-65",
      storeTargetId: "6.5",
    });

    expect(formatScreenList(source, "default")).toContain(
      "3 standalone-65 apple/iphone en Hero target=6.5",
    );
    expect(formatScreenList(source, "default")).not.toContain("standalone-65 apple/iphone en Hero target=6.5 variant-of=");
  });

  it("adds a lead-size screen to the selected layout", () => {
    const project = addScreenToProject(sampleProject(), "default", specs, {
      id: "ipad-hero",
      name: "iPad Hero",
      platform: "apple",
      device: "ipad",
      locale: "uk",
    });

    expect(project.layouts[0]!.screens.at(-1)).toMatchObject({
      id: "ipad-hero",
      name: "iPad Hero",
      platform: "apple",
      device: "ipad",
      locale: "uk",
      artboard: { width: 2048, height: 2732 },
      background: { type: "solid", color: "#FFFFFF" },
      elements: [],
    });
  });

  it("rejects a non-lead target for a new root screen", () => {
    expect(() => addScreenToProject(sampleProject(), "default", specs, {
      name: "Invalid root target",
      platform: "apple",
      device: "iphone",
      locale: "en",
      sizeId: "6.5",
    })).toThrow(/non-lead.*variant/i);
  });

  it("reports an unknown target before applying the non-lead root policy", () => {
    expect(() => addScreenToProject(sampleProject(), "default", specs, {
      name: "Unknown target",
      platform: "apple",
      device: "iphone",
      locale: "en",
      sizeId: "typo",
    })).toThrow(/Unknown size "typo".*Known: 6\.9, 6\.5/);
  });

  it("derives a unique id from the name when id is omitted", () => {
    const project = addScreenToProject(sampleProject(), "default", specs, {
      name: "Hero",
      platform: "android",
      device: "phone",
      locale: "en",
    });

    expect(project.layouts[0]!.screens.at(-1)?.id).toBe("hero-2");
  });

  it("passes an explicit direction when a lower-level screen starts a locale", () => {
    const project = addScreenToProject(sampleProject(), "default", specs, {
      name: "Arabic Hero",
      platform: "apple",
      device: "iphone",
      locale: "ar",
      direction: "rtl",
    });

    expect(project.layouts[0]!.screens.at(-1)).toMatchObject({ locale: "ar", direction: "rtl" });
  });

  it("removes a screen and refuses to remove the last one", () => {
    const project = removeScreenFromProject(sampleProject(), "default", "details");
    expect(project.layouts[0]!.screens.map((screen) => screen.id)).toEqual(["hero"]);
    expect(() => removeScreenFromProject(project, "default", "hero")).toThrow(/last root screen.*en/);
  });

  it("moves a screen to a 1-based position", () => {
    const project = reorderScreenInProject(sampleProject(), "default", "details", 1);
    expect(project.layouts[0]!.screens.map((screen) => screen.id)).toEqual(["details", "hero"]);
  });

  it("runs screen commands against a project file", async () => {
    const dir = await temporaryDirectory("screenshot-studio-screen-command-");
    const projectPath = join(dir, "app-store-screenshots.json");
    const specsPath = join(dir, "store-specs.json");
    await writeFile(projectPath, `${JSON.stringify(sampleProject(), null, 2)}\n`, "utf8");
    await writeFile(specsPath, `${JSON.stringify(specs, null, 2)}\n`, "utf8");

    const listBefore = await runScreenCommand(projectPath, specsPath, ["list"], {});
    expect(listBefore).toContain("1 hero apple/iphone en Hero");

    await runScreenCommand(projectPath, specsPath, ["add"], {
      platform: "android",
      device: "phone",
      locale: "en",
      name: "Android Hero",
    });
    await runScreenCommand(projectPath, specsPath, ["reorder", "android-hero"], { to: "1" });
    await runScreenCommand(projectPath, specsPath, ["rm", "details"], {});

    const written = JSON.parse(await readFile(projectPath, "utf8")) as Project;
    expect(written.layouts[0]!.screens.map((screen) => screen.id)).toEqual(["android-hero", "hero"]);
  });

  it("migrates primary screens from a previous lead and reports when nothing is left", async () => {
    const dir = await temporaryDirectory("screenshot-studio-screen-migrate-");
    const projectPath = join(dir, "app-store-screenshots.json");
    const specsPath = join(dir, "store-specs.json");
    await writeFile(projectPath, `${JSON.stringify(sampleProject(), null, 2)}\n`, "utf8");
    await writeFile(specsPath, `${JSON.stringify(DEFAULT_STORE_SPECS, null, 2)}\n`, "utf8");
    const flags = { platform: "apple", device: "iphone", from: "6.9" };

    await expect(runScreenCommand(projectPath, specsPath, ["migrate-lead"], flags))
      .resolves.toBe("Migrated 2 apple/iphone en primary screen(s) in layout default");
    const written = JSON.parse(await readFile(projectPath, "utf8")) as Project;
    expect(written.layouts[0]!.screens.map(({ id, storeTargetId, variantOf, artboard }) =>
      [id, storeTargetId, variantOf, artboard.width])).toEqual([
      ["hero", undefined, undefined, 1206],
      ["details", undefined, undefined, 1206],
      [expect.any(String), "6.9", "hero", 1320],
      [expect.any(String), "6.9", "details", 1320],
    ]);
    await expect(runScreenCommand(projectPath, specsPath, ["migrate-lead"], flags))
      .resolves.toBe('No apple/iphone primary screens need migration from "6.9"');
  });

  it("preserves independent exact screens by default and supports an explicit cascade", async () => {
    const dir = await temporaryDirectory("screenshot-studio-screen-cascade-");
    const projectPath = join(dir, "app-store-screenshots.json");
    const specsPath = join(dir, "store-specs.json");
    const project = sampleProject();
    const screens = project.layouts[0]!.screens;
    screens.push({
      ...structuredClone(screens[1]!),
      id: "details-65",
      variantOf: "details",
      storeTargetId: "6.5",
      artboard: { width: 1284, height: 2778 },
    });
    const exact = `${JSON.stringify(project, null, 2)}\n`;
    await writeFile(projectPath, exact, "utf8");
    await writeFile(specsPath, `${JSON.stringify(specs, null, 2)}\n`, "utf8");

    await runScreenCommand(projectPath, specsPath, ["rm", "details"], {});
    let written = JSON.parse(await readFile(projectPath, "utf8")) as Project;
    expect(written.layouts[0]!.screens.map((screen) => screen.id)).toEqual(["hero", "details-65"]);
    expect(written.layouts[0]!.screens[1]!.variantOf).toBeUndefined();

    await writeFile(projectPath, exact, "utf8");
    await runScreenCommand(projectPath, specsPath, ["rm", "details"], { cascade: "true" });
    written = JSON.parse(await readFile(projectPath, "utf8")) as Project;
    expect(written.layouts[0]!.screens.map((screen) => screen.id)).toEqual(["hero"]);
  });

  it("queues mutation behind the project lease while list remains lock-free", async () => {
    const dir = await temporaryDirectory("screenshot-studio-screen-coordination-");
    const projectPath = join(dir, "app-store-screenshots.json");
    const specsPath = join(dir, "store-specs.json");
    await writeFile(projectPath, `${JSON.stringify(sampleProject(), null, 2)}\n`, "utf8");
    await writeFile(specsPath, `${JSON.stringify(specs, null, 2)}\n`, "utf8");
    let releaseHeld!: () => void;
    const heldMayFinish = new Promise<void>((resolve) => { releaseHeld = resolve; });
    let heldEntered!: () => void;
    const heldDidEnter = new Promise<void>((resolve) => { heldEntered = resolve; });

    const held = updateProjectFile(projectPath, async (project) => {
      heldEntered();
      await heldMayFinish;
      return {
        project: { ...project, meta: { ...project.meta, name: "Held writer" } },
        value: undefined,
      };
    });
    const heldOutcome = held.then(
      () => ({ status: "fulfilled" as const }),
      (error: unknown) => ({ status: "rejected" as const, error }),
    );
    await heldDidEnter;
    await expect(runScreenCommand(projectPath, specsPath, ["list"], {}))
      .resolves.toContain("1 hero apple/iphone en Hero");

    const addOptions = {
      platform: "android",
      device: "phone",
      locale: "en",
      name: "Queued screen",
    } as const;
    await expect(runScreenCommand(
      projectPath,
      specsPath,
      ["add"],
      addOptions,
      { timeoutMs: 0 },
    )).rejects.toThrow(/Timed out.*project mutation lock/i);

    releaseHeld();
    const heldResult = await heldOutcome;
    const commandResult = await runScreenCommand(
      projectPath,
      specsPath,
      ["add"],
      addOptions,
      { timeoutMs: 0 },
    );

    expect(heldResult.status).toBe("fulfilled");
    expect(commandResult).toContain("queued-screen android/phone en Queued screen");
    const written = JSON.parse(await readFile(projectPath, "utf8")) as Project;
    expect(written.meta.name).toBe("Held writer");
    expect(written.layouts[0]!.screens.some((screen) => screen.name === "Queued screen")).toBe(true);
  });

  it("shows a screen as JSON and replaces its background", async () => {
    const dir = await temporaryDirectory("screenshot-studio-screen-set-");
    const projectPath = join(dir, "app-store-screenshots.json");
    await writeFile(projectPath, `${JSON.stringify(sampleProject(), null, 2)}\n`, "utf8");

    const shown = JSON.parse(await runScreenCommand(projectPath, "", ["show", "hero"], {}));
    expect(shown).toMatchObject({ id: "hero", platform: "apple", device: "iphone" });

    await expect(runScreenCommand(projectPath, "", ["set", "hero"], {
      background: JSON.stringify({ type: "linear-gradient", from: "#000000", to: "#FFFFFF" }),
    })).resolves.toBe("Updated background of hero");
    const written = JSON.parse(await readFile(projectPath, "utf8")) as Project;
    expect(written.layouts[0]!.screens[0]!.background)
      .toEqual({ type: "linear-gradient", from: "#000000", to: "#FFFFFF", angle: 0 });

    await expect(runScreenCommand(projectPath, "", ["set", "hero"], { background: '{"type":"solid","color":"blue"}' }))
      .rejects.toThrow(/Invalid project JSON[\s\S]*background/);
    await expect(runScreenCommand(projectPath, "", ["set", "hero"], {
      background: '{"type":"image","assetUrl":"assets/missing.png"}',
    })).rejects.toThrow(/Media file not found/);
    await expect(runScreenCommand(projectPath, "", ["show", "nope"], {})).rejects.toThrow(/Unknown screen "nope"/);
  });

  describe("exact sizes", () => {
    const featured = structuredClone(specs);
    featured.platforms.android.families.phone.leadStoreSizeId = "phone-portrait";
    featured.platforms.android.families.phone.targets.push({
      id: "feature-graphic", label: "Feature graphic", width: 1024, height: 500, orientation: "landscape", kind: "promotion",
    });

    async function project() {
      const dir = await temporaryDirectory("screenshot-studio-screen-sizes-");
      const path = join(dir, "app-store-screenshots.json");
      const specsPath = join(dir, "store-specs.json");
      await writeFile(path, `${JSON.stringify(sampleProject(), null, 2)}\n`, "utf8");
      await writeFile(specsPath, `${JSON.stringify(featured, null, 2)}\n`, "utf8");
      return {
        run: (args: string[], flags: Record<string, string> = {}) => runScreenCommand(path, specsPath, args, flags),
        edit: async (change: (document: Project) => void) => {
          const document = JSON.parse(await readFile(path, "utf8")) as Project;
          change(document);
          await writeFile(path, `${JSON.stringify(document, null, 2)}\n`, "utf8");
        },
        sizes: async () => (JSON.parse(await readFile(path, "utf8")) as Project).layouts[0]!.screens
          .map((screen) => [screen.storeTargetId, screen.variantOf]),
      };
    }

    it("adds, synchronizes, and removes an exact size", async () => {
      const { run, sizes } = await project();

      await expect(run(["add-size", "hero"], { size: "6.5" })).resolves.toMatch(/^Added \S+ \(6\.5\) Hero$/);
      await expect(run(["add-size", "hero"], { size: "6.5" })).resolves.toBe("hero already has that size");
      await expect(run(["sync-sizes", "hero"], { mode: "synchronized" }))
        .resolves.toMatch(/^Set the sizes of hero's family to synchronized\nAdded \S+ \(6\.5\) Details$/);
      expect(await sizes()).toEqual([[undefined, undefined], [undefined, undefined], ["6.5", "hero"], ["6.5", "details"]]);

      await expect(run(["reorder", "hero"], { to: "3" })).rejects.toThrow(/between 1 and 2: with Sync sizes/);
      await expect(run(["rm-size", "hero"], { size: "6.5" })).resolves.toMatch(/^Removed .* Hero\nRemoved .* Details$/);
      expect(await sizes()).toEqual([[undefined, undefined], [undefined, undefined]]);
      await expect(run(["rm-size", "hero"], { size: "6.5" })).rejects.toThrow(/does not exist/);
    });

    it("refuses the lead size and an unknown size", async () => {
      const { run } = await project();
      await expect(run(["add-size", "hero"], { size: "6.9" })).rejects.toThrow(/lead size/);
      await expect(run(["add-size", "hero"], { size: "nope" })).rejects.toThrow(/nope/);
      await expect(run(["add-size", "missing"], { size: "6.5" })).rejects.toThrow(/Unknown screen "missing"/);
      await expect(run(["sync-sizes", "hero"], { mode: "sync" })).rejects.toThrow(/--mode synchronized or independent/);
    });

    it("never multiplies a Feature Graphic across synchronized slots", async () => {
      const { run } = await project();
      await run(["add"], { platform: "android", device: "phone", locale: "en", id: "droid" });
      await run(["add"], { platform: "android", device: "phone", locale: "en", id: "droid-two" });
      await run(["add-size", "droid"], { size: "feature-graphic" });
      await expect(run(["sync-sizes", "droid"], { mode: "synchronized" })).rejects.toThrow(/one image per listing/);

      await run(["rm-size", "droid"], { size: "feature-graphic" });
      await run(["sync-sizes", "droid"], { mode: "synchronized" });
      await expect(run(["add-size", "droid"], { size: "feature-graphic" })).rejects.toThrow(/one image per listing/);
    });

    it("removes a size from every separate slot only with --cascade", async () => {
      const { run, sizes } = await project();
      await run(["add-size", "hero"], { size: "6.5" });
      await run(["add-size", "details"], { size: "6.5" });

      await expect(run(["rm-size", "hero"], { size: "6.5" })).rejects.toThrow(/also on 1 other screen.*--cascade/);
      expect(await sizes()).toHaveLength(4);
      await run(["rm-size", "hero"], { size: "6.5", cascade: "true" });
      expect(await sizes()).toHaveLength(2);
    });

    it("refuses to add a size through a standalone exact size", async () => {
      const { run, sizes } = await project();
      await run(["add-size", "details"], { size: "6.5" });
      const kept = /Kept (\S+)/.exec(await run(["rm", "details"]))![1]!;

      await expect(run(["add-size", kept], { size: "6.5" })).rejects.toThrow(/standalone exact size/);
      expect(await sizes()).toEqual([[undefined, undefined], ["6.5", undefined]]);
      await expect(run(["sync-sizes", "hero"], { mode: "synchronized" })).resolves.toContain(`Paired ${kept} (6.5) Details with hero`);
      await expect(run(["sync-sizes", "hero"], { mode: "synchronized" })).resolves.toBe("The sizes of hero's family are already synchronized");
    });

    it("synchronizes a family that holds a size the store specs do not know", async () => {
      const { run, edit } = await project();
      await edit((document) => {
        document.layouts[0]!.screens.push({
          ...structuredClone(document.layouts[0]!.screens[0]!), id: "odd", variantOf: "hero", storeTargetId: "9.9",
        });
      });
      await expect(run(["sync-sizes", "hero"], { mode: "synchronized" })).resolves.toMatch(/Added \S+ \(9\.9\) Details/);
    });

    it("copies one screen into another locale", async () => {
      const { run, edit } = await project();
      await edit((document) => {
        document.layouts[0]!.screens.push({ ...structuredClone(document.layouts[0]!.screens[0]!), id: "hero-de", locale: "de" });
      });
      await expect(run(["copy", "details"], { locale: "de" })).resolves.toMatch(/^Added \S+ \(primary\) Details$/);
      await expect(run(["copy", "details"], { locale: "fr" })).rejects.toThrow(/Unknown locale "fr"/);
      await expect(run(["copy", "details"])).rejects.toThrow("screen copy requires --locale");
    });

    it("says which screens rm removed and which it kept as standalone sizes", async () => {
      const { run } = await project();
      await run(["add-size", "details"], { size: "6.5" });
      await expect(run(["rm", "details"])).resolves
        .toMatch(/^1 hero [^]*\nRemoved details \(primary\) Details\nKept \S+ \(6\.5\) Details as a standalone size; remove it with screen rm \S+$/);
    });
  });
});
