// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";
import JSZip from "jszip";
import { PNG } from "pngjs";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { startMcpClient } from "./support/mcp-stdio-client.js";
import {
  freePort,
  installPackedCli,
  renderHostDirectories,
  repoRoot,
  run,
  stagedEditorPackage,
  stagedPackage,
  stopProcessTree,
} from "./support/packaged-cli-harness.js";

let directory: string;
let consumer: string;
let projectDirectory: string;
let bin: string;
let packedFiles: string[];
let packedBytes: number;
let packedName: string;
let editorTarball: string;
let editorPackedFiles: string[];
let store: string;
let sharpRuntimePackageNames: string[];

beforeAll(async () => {
  await run("pnpm", ["build:cli-package"], repoRoot, 300_000);
  directory = await makeTempRoot("packaged-cli-");
  ({
    consumer,
    projectDirectory,
    bin,
    packedFiles,
    packedBytes,
    packedName,
    editorTarball,
    editorPackedFiles,
    store,
    sharpRuntimePackageNames,
  } = await installPackedCli(directory));
}, 300_000);

afterAll(removeTempRoots);

describe("Packaged CLI", () => {
  it("contains the candidate metadata and only the explicit executable/runtime surface", async () => {
    const manifest = JSON.parse(await readFile(join(stagedPackage, "package.json"), "utf8"));
    expect(packedName).toBe("screenshot-studio-cli-0.3.1.tgz");
    expect(manifest).toMatchObject({
      name: "@screenshot-studio/cli",
      version: "0.3.1",
      repository: {
        url: "git+https://github.com/VitaliiDeveloper/Screenshot-Studio.git",
        directory: "packages/cli",
      },
      publishConfig: { access: "public" },
      dependencies: { playwright: "1.62.0", sharp: "0.35.5" },
    });
    expect(manifest.private).toBeUndefined();
    expect(packedFiles).toEqual([
      "dist/index.js",
      "dist/index.js.map",
      "dist/project-agent-guide.md",
      "LICENSE",
      "NOTICE",
      "package.json",
      "README.md",
      "runtime/fonts/OFL-BarlowCondensed.txt",
      "runtime/fonts/OFL-Fraunces.txt",
      "runtime/fonts/OFL-Inter.txt",
      "runtime/fonts/OFL-NotoSans.txt",
      "runtime/fonts/OFL-NotoSansArabic.txt",
      "runtime/fonts/OFL-NotoSansHebrew.txt",
      "runtime/fonts/OFL-Nunito.txt",
      "runtime/fonts/OFL.txt",
      "runtime/fonts/README.md",
      "runtime/fonts/screenshot-studio-arabic-extrabold-v1.woff2",
      "runtime/fonts/screenshot-studio-arabic-regular-v1.woff2",
      "runtime/fonts/screenshot-studio-arabic-semibold-v1.woff2",
      "runtime/fonts/screenshot-studio-condensed-extrabold-v1.woff2",
      "runtime/fonts/screenshot-studio-condensed-latin-ext-extrabold-v1.woff2",
      "runtime/fonts/screenshot-studio-display-extrabold-v1.woff2",
      "runtime/fonts/screenshot-studio-display-regular-v1.woff2",
      "runtime/fonts/screenshot-studio-display-semibold-v1.woff2",
      "runtime/fonts/screenshot-studio-hebrew-extrabold-v1.woff2",
      "runtime/fonts/screenshot-studio-hebrew-regular-v1.woff2",
      "runtime/fonts/screenshot-studio-hebrew-semibold-v1.woff2",
      "runtime/fonts/screenshot-studio-rounded-extrabold-v1.woff2",
      "runtime/fonts/screenshot-studio-rounded-latin-ext-extrabold-v1.woff2",
      "runtime/fonts/screenshot-studio-sans-cyrillic-ext-regular-v1.woff2",
      "runtime/fonts/screenshot-studio-sans-cyrillic-regular-v1.woff2",
      "runtime/fonts/screenshot-studio-sans-greek-ext-regular-v1.woff2",
      "runtime/fonts/screenshot-studio-sans-greek-regular-v1.woff2",
      "runtime/fonts/screenshot-studio-sans-latin-ext-regular-v1.woff2",
      "runtime/fonts/screenshot-studio-sans-regular-v1.ttf",
      "runtime/fonts/screenshot-studio-serif-extrabold-v1.woff2",
      "runtime/fonts/screenshot-studio-serif-latin-ext-extrabold-v1.woff2",
      "runtime/render-page.js",
      "runtime/skills/screenshot-studio/agents/openai.yaml",
      "runtime/skills/screenshot-studio/references/art-direction.md",
      "runtime/skills/screenshot-studio/references/critic.md",
      "runtime/skills/screenshot-studio/references/translation.md",
      "runtime/skills/screenshot-studio/scripts/init-project.mjs",
      "runtime/skills/screenshot-studio/SKILL.md",
      "runtime/store-specs.json",
      "THIRD_PARTY_NOTICES.md",
    ]);
    expect(packedFiles.some((path) => path.startsWith("src/") || path.includes("fixtures"))).toBe(false);
    expect(packedBytes).toBeLessThan(4 * 1024 * 1024);

    const editorManifest = JSON.parse(await readFile(join(stagedEditorPackage, "package.json"), "utf8"));
    expect(basename(editorTarball)).toBe("screenshot-studio-editor-0.3.1.tgz");
    expect(editorManifest).toMatchObject({ name: "@screenshot-studio/editor", version: "0.3.1" });
    expect(editorManifest.private).toBeUndefined();
    expect(editorManifest.dependencies).toBeUndefined();
    expect(editorManifest.bin).toBeUndefined();
    expect(editorPackedFiles).toEqual([
      "LICENSE",
      "NOTICE",
      "package.json",
      "README.md",
      "runtime/web.zip",
      "THIRD_PARTY_NOTICES.md",
    ]);
    const installedImagePackages = await readdir(join(consumer, "node_modules", "@img"));
    expect(installedImagePackages).toEqual(expect.arrayContaining(sharpRuntimePackageNames));
  });

  it("installs, initializes, manages, and exports through the CLI alone", async () => {
    const initialized = await run(bin, [
      "init",
      "--dir",
      projectDirectory,
      "--name",
      "Packaged Smoke",
    ], consumer);
    expect(initialized.stdout).toContain(`Initialized project in ${projectDirectory}`);

    const projectPath = join(projectDirectory, "app-store-screenshots.json");
    const project = JSON.parse(await readFile(projectPath, "utf8"));
    expect(project).toMatchObject({
      meta: { name: "Packaged Smoke", schemaVersion: 1 },
      preferredExportLayoutId: "default",
      layouts: [{ id: "default", name: "Default", mode: "isolated", screens: [{ id: "hero" }] }],
    });
    expect(await readFile(join(projectDirectory, "AGENTS.md"), "utf8"))
      .toContain("screenshots <command>");

    const listed = await run(bin, ["screen", "list", "--project", projectPath], consumer);
    expect(listed.stdout).toContain("hero");

    const outputDirectory = join(projectDirectory, "packaged-export");
    const exported = await run(bin, [
      "export",
      "--screen",
      "hero",
      "--size",
      "6.3",
      "--project",
      projectPath,
      "--out",
      outputDirectory,
    ], consumer, 300_000);
    expect(exported.stdout).toContain("(1206x2622)");

    const files = await readdir(outputDirectory);
    expect(files).toHaveLength(1);
    expect(basename(files[0]!)).toContain("apple-iphone-6.3");
    const png = PNG.sync.read(await readFile(join(outputDirectory, files[0]!)));
    expect({ width: png.width, height: png.height }).toEqual({ width: 1206, height: 2622 });

    const bundleDirectory = join(projectDirectory, "packaged-bundle");
    const bundled = await run(bin, [
      "export",
      "--project", projectPath,
      "--out", bundleDirectory,
    ], consumer, 300_000);
    expect(bundled.stdout).toContain("Exported 1 screenshots");
    expect(bundled.stdout).toContain("Wrote bundle");

    const bundledPngPath = "apple/iphone/locale-en/size-6.3/01-hero-6.3.png";
    const bundledPng = PNG.sync.read(await readFile(join(bundleDirectory, bundledPngPath)));
    expect({ width: bundledPng.width, height: bundledPng.height })
      .toEqual({ width: 1206, height: 2622 });
    const archive = await JSZip.loadAsync(
      await readFile(join(bundleDirectory, "app-store-screenshots-bundle.zip")),
    );
    expect(Object.values(archive.files)
      .filter((entry) => !entry.dir)
      .map((entry) => entry.name))
      .toEqual([bundledPngPath]);

    const outputPath = join(outputDirectory, files[0]!);
    const priorOutput = await readFile(outputPath);
    const hostsBeforeFailure = await renderHostDirectories();
    project.fonts = [{
      family: "Missing Font",
      weight: 400,
      source: "uploaded",
      path: "assets/fonts/missing.ttf",
    }];
    project.layouts[0].screens[0].elements = [{
      id: "missing-font-text",
      type: "text",
      x: 40,
      y: 40,
      width: 400,
      height: 120,
      rotation: 0,
      opacity: 1,
      locked: false,
      visible: true,
      content: "Missing font",
      fontFamily: "Missing Font",
      size: 48,
      weight: 400,
      lineHeight: 1.2,
      letterSpacing: 0,
      align: "left",
      color: "#FFFFFF",
    }];
    await writeFile(projectPath, `${JSON.stringify(project, null, 2)}\n`);

    const exportArgs = [
      "export",
      "--screen",
      "hero",
      "--size",
      "6.3",
      "--project",
      projectPath,
      "--out",
      outputDirectory,
    ];
    await expect(run(bin, exportArgs, consumer, 300_000)).rejects.toThrow(/font|asset|404/i);
    expect(await readFile(outputPath)).toEqual(priorOutput);
    expect(await renderHostDirectories()).toEqual(hostsBeforeFailure);

    project.fonts = [];
    project.layouts[0].screens[0].elements = [];
    await writeFile(projectPath, `${JSON.stringify(project, null, 2)}\n`);
    await expect(run(bin, exportArgs, consumer, 300_000)).resolves.toMatchObject({
      stdout: expect.stringContaining("(1206x2622)"),
    });
    expect(await readFile(outputPath)).toEqual(priorOutput);
    expect(await renderHostDirectories()).toEqual(hostsBeforeFailure);
  });

  // Both commands publish files with a durable directory sync, which every supported OS must allow.
  it("imports captures and assets through the packaged CLI", async () => {
    const importDirectory = join(consumer, "import-smoke");
    await run(bin, ["init", "--dir", importDirectory], consumer);
    const projectPath = join(importDirectory, "app-store-screenshots.json");
    const captureDirectory = join(consumer, "import-captures");
    const capturePath = join(captureDirectory, "apple", "iphone", "en", "01.png");
    await mkdir(join(captureDirectory, "apple", "iphone", "en"), { recursive: true });
    const capture = new PNG({ width: 1206, height: 2622 });
    capture.data.fill(0xff);
    await writeFile(capturePath, PNG.sync.write(capture));

    const imported = await run(bin, ["import", captureDirectory, "--project", projectPath], consumer);
    expect(imported.stdout).toContain("Imported 1 screenshots");
    expect(await readdir(join(importDirectory, "assets", "imports"))).toHaveLength(1);

    const asset = await run(bin, ["asset", "import", capturePath, "--project", projectPath], consumer);
    expect(asset.stdout).toContain("Imported assets/imported/01.png");
    await expect(stat(join(importDirectory, "assets", "imported", "01.png"))).resolves.toBeTruthy();
  });

  // Bundled commands the export path never calls. None of them renders, so they need no browser.
  describe("bundled modules", () => {
    let modulesDirectory: string;
    let modulesProject: string;

    beforeAll(async () => {
      modulesDirectory = join(directory, "modules-project");
      modulesProject = join(modulesDirectory, "app-store-screenshots.json");
      await run(bin, ["init", "--dir", modulesDirectory, "--name", "Packaged Modules"], consumer);
    });

    // sharp stays external to the bundle, so rasterizing proves the installed native runtime loads.
    it("rasterizes an SVG asset through the installed sharp runtime", async () => {
      const svg = join(directory, "mark.svg");
      await writeFile(
        svg,
        '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#0a84ff"/></svg>\n',
      );
      const imported = await run(bin, [
        "asset", "import", svg, "--width", "96", "--project", modulesProject,
      ], consumer);
      const assetPath = /Imported (\S+) \(rasterized from SVG\)/u.exec(imported.stdout)?.[1];
      expect(assetPath, imported.stdout).toBeDefined();
      const png = PNG.sync.read(await readFile(join(modulesDirectory, assetPath!)));
      expect({ width: png.width, height: png.height }).toEqual({ width: 96, height: 48 });
    });

    // Without simulators or adb the listing degrades to "unavailable"; it must not crash. adb stays
    // hidden: it would start its server daemon in `consumer`, and Windows cannot delete a folder that
    // a running process uses as its working directory.
    it("lists capture devices", async () => {
      const devices = JSON.parse((await run(bin, ["capture", "devices", "--json"], consumer, undefined, withoutAdb()))
        .stdout);
      expect(devices).toMatchObject({
        ios: { available: expect.any(Boolean) },
        android: { available: false },
      });
    });

    it("exchanges translations through status, export, and a dry-run import", async () => {
      const exchange = join(directory, "de.json");
      await run(bin, ["element", "add", "hero", "--type", "text", "--project", modulesProject], consumer);
      await run(bin, ["locale", "add", "de", "--from", "en", "--project", modulesProject], consumer);

      const status = JSON.parse((await run(bin, [
        "translate", "status", "--json", "--project", modulesProject,
      ], consumer)).stdout);
      expect(Array.isArray(status.locales)).toBe(true);

      const exported = JSON.parse((await run(bin, [
        "translate", "export", "--locale", "de", "--all", "--out", exchange, "--json",
        "--project", modulesProject,
      ], consumer)).stdout);
      expect(exported.rows).toBeGreaterThan(0);

      const dryRun = JSON.parse((await run(bin, [
        "translate", "import", exchange, "--dry-run", "--json", "--project", modulesProject,
      ], consumer)).stdout);
      expect(dryRun).toMatchObject({ ok: true });
    });

    // The MCP SDK is inside dist/index.js; drive it over stdio as an agent client would.
    it("serves the read-only MCP tools over stdio", async () => {
      const cliEntry = join(consumer, "node_modules", "@screenshot-studio", "cli", "dist", "index.js");
      const mcp = startMcpClient(spawn(
        process.execPath,
        [cliEntry, "mcp", "--project", modulesProject, "--read-only"],
        { cwd: consumer, env: { ...process.env, INIT_CWD: consumer } },
      ));
      try {
        const initialized = await mcp.request("initialize", {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "packaged-cli-test", version: "0.0.0" },
        }) as { serverInfo?: { name?: string } };
        expect(initialized.serverInfo?.name).toBeTruthy();
        mcp.notify("notifications/initialized");

        const { tools } = await mcp.request("tools/list", {}) as { tools: Array<{ name: string }> };
        const names = tools.map((tool) => tool.name);
        expect(names).toContain("inspect_project");
        expect(names.filter((name) => /upload|store.?key|export/u.test(name))).toEqual([]);

        const inspected = await mcp.request("tools/call", { name: "inspect_project", arguments: {} }) as {
          isError?: boolean;
          content: unknown;
        };
        expect(inspected.isError).toBeFalsy();
        expect(JSON.stringify(inspected.content)).toContain("Packaged Modules");

        const guide = await mcp.request("tools/call", { name: "get_guide", arguments: { guide: "critic" } }) as {
          isError?: boolean;
          content: unknown;
        };
        expect(guide.isError).toBeFalsy();
        expect(JSON.stringify(guide.content)).toContain("# Screenshot critic");
      } finally {
        await mcp.close();
      }
    });
  });

  it("starts the editor only once the matching editor package is installed", async () => {
    const projectPath = join(projectDirectory, "app-store-screenshots.json");
    await expect(run(bin, ["dev", "--project", projectPath], consumer))
      .rejects.toThrow("npm install --global @screenshot-studio/editor@0.3.1");

    await run("pnpm", ["--store-dir", store, "add", editorTarball, "--prefer-offline", "--ignore-scripts"], consumer);
    const port = await freePort();
    const hostsBefore = await renderHostDirectories();
    const cliEntry = join(consumer, "node_modules", "@screenshot-studio", "cli", "dist", "index.js");
    const child = spawn(process.execPath, [cliEntry, "dev", "--project", projectPath, "--port", String(port)], {
      cwd: consumer,
      env: { ...process.env, INIT_CWD: consumer },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk) => { output += String(chunk); });
    child.stderr.on("data", (chunk) => { output += String(chunk); });
    try {
      const url = await new Promise<string>((resolveUrl, reject) => {
        const timer = setTimeout(() => reject(new Error(`Editor did not start:\n${output}`)), 180_000);
        child.stdout.on("data", () => {
          const match = /Editor running at (\S+)/.exec(output);
          if (match) {
            clearTimeout(timer);
            resolveUrl(match[1]!);
          }
        });
        child.once("exit", (code) => {
          clearTimeout(timer);
          reject(new Error(`Editor exited with ${code}:\n${output}`));
        });
      });
      expect(url).toBe(`http://localhost:${port}/editor`);
      expect((await fetch(url)).status).toBe(200);
    } finally {
      await stopProcessTree(child);
      // A Windows tree kill skips the CLI's own cleanup, so remove the host it unpacked.
      for (const name of await renderHostDirectories()) {
        if (!hostsBefore.includes(name)) await rm(join(tmpdir(), name), { recursive: true, force: true });
      }
    }
  }, 300_000);
});

function withoutAdb(): NodeJS.ProcessEnv {
  const adb = process.platform === "win32" ? "adb.exe" : "adb";
  const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
  const entries = (process.env[pathKey] ?? "").split(delimiter).filter((entry) => !existsSync(join(entry, adb)));
  return { [pathKey]: entries.join(delimiter), ANDROID_HOME: "", ANDROID_SDK_ROOT: "" };
}
