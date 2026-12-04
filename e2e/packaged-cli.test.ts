// SPDX-License-Identifier: Apache-2.0
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile as execFileCallback, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer } from "node:net";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import JSZip from "jszip";
import { PNG } from "pngjs";
import { workspaceSharpRuntimePackages } from "../scripts/packed-sharp-runtime.mjs";
import { pnpmCommand } from "../scripts/pnpm-command.mjs";

const execFile = promisify(execFileCallback);
const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const stagedPackage = join(repoRoot, "packages", "cli", "package");
const stagedEditorPackage = join(repoRoot, "packages", "editor", "package");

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

async function run(command: string, args: string[], cwd: string, timeout = 180_000) {
  let executable = command;
  let executableArgs = args;
  if (command === "pnpm") {
    [executable, executableArgs] = pnpmCommand(args);
  } else if (process.platform === "win32" && command.endsWith(".cmd")) {
    executable = process.env.ComSpec ?? "cmd.exe";
    executableArgs = ["/d", "/s", "/c", command, ...args];
  }

  try {
    return await execFile(executable, executableArgs, {
      cwd,
      timeout,
      maxBuffer: 10 * 1024 * 1024,
      env: {
        ...process.env,
        INIT_CWD: cwd,
        PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1",
      },
    });
  } catch (error) {
    const failure = error as Error & { stdout?: string; stderr?: string };
    throw new Error(
      `${failure.message}\n${failure.stdout ?? ""}\n${failure.stderr ?? ""}`.trim(),
      { cause: error },
    );
  }
}

async function renderHostDirectories(): Promise<string[]> {
  return (await readdir(tmpdir(), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("screenshot-studio-web-"))
    .map((entry) => entry.name)
    .sort();
}

beforeAll(async () => {
  await run("pnpm", ["build:cli-package"], repoRoot, 300_000);
  directory = await mkdtemp(join(tmpdir(), "packaged-cli-"));
  consumer = join(directory, "consumer");
  projectDirectory = join(directory, "project");
  await mkdir(consumer, { recursive: true });
  await writeFile(join(consumer, "package.json"), '{"name":"packaged-cli-smoke","private":true}\n');

  const packed = await run("pnpm", [
    "--dir",
    stagedPackage,
    "pack",
    "--json",
    "--pack-destination",
    directory,
  ], repoRoot);
  const details = JSON.parse(packed.stdout) as {
    filename: string;
    files: Array<{ path: string }>;
  };
  packedFiles = details.files.map((file) => file.path);
  packedBytes = (await stat(details.filename)).size;
  packedName = basename(details.filename);

  const editorPacked = JSON.parse((await run("pnpm", [
    "--dir",
    stagedEditorPackage,
    "pack",
    "--json",
    "--pack-destination",
    directory,
  ], repoRoot)).stdout) as { filename: string; files: Array<{ path: string }> };
  editorTarball = editorPacked.filename;
  editorPackedFiles = editorPacked.files.map((file) => file.path);

  // The editor package is installed only by the last test: everything before it runs on the slim CLI.
  store = (await run("pnpm", ["store", "path"], repoRoot)).stdout.trim();
  await run("pnpm", [
    "--store-dir",
    store,
    "add",
    details.filename,
    "--prefer-offline",
    "--ignore-scripts",
  ], consumer);
  const sharpRuntimePackages = await workspaceSharpRuntimePackages(repoRoot);
  sharpRuntimePackageNames = sharpRuntimePackages.map((path) => basename(path));
  await run("pnpm", [
    "--store-dir",
    store,
    "add",
    ...sharpRuntimePackages,
    "--prefer-offline",
    "--ignore-scripts",
  ], consumer);

  bin = process.platform === "win32"
    ? join(consumer, "node_modules", ".bin", "screenshots.cmd")
    : join(consumer, "node_modules", ".bin", "screenshots");
  if (process.platform !== "win32") await chmod(bin, 0o755);
}, 300_000);

afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

describe("Packaged CLI", () => {
  it("contains the candidate metadata and only the explicit executable/runtime surface", async () => {
    const manifest = JSON.parse(await readFile(join(stagedPackage, "package.json"), "utf8"));
    expect(packedName).toBe("screenshot-studio-cli-0.1.2.tgz");
    expect(manifest).toMatchObject({
      name: "@screenshot-studio/cli",
      version: "0.1.2",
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
      "runtime/fonts/OFL-Inter.txt",
      "runtime/fonts/OFL-NotoSans.txt",
      "runtime/fonts/OFL-NotoSansArabic.txt",
      "runtime/fonts/OFL-NotoSansHebrew.txt",
      "runtime/fonts/OFL.txt",
      "runtime/fonts/README.md",
      "runtime/fonts/screenshot-studio-arabic-extrabold-v1.woff2",
      "runtime/fonts/screenshot-studio-arabic-regular-v1.woff2",
      "runtime/fonts/screenshot-studio-arabic-semibold-v1.woff2",
      "runtime/fonts/screenshot-studio-display-extrabold-v1.woff2",
      "runtime/fonts/screenshot-studio-display-regular-v1.woff2",
      "runtime/fonts/screenshot-studio-display-semibold-v1.woff2",
      "runtime/fonts/screenshot-studio-hebrew-extrabold-v1.woff2",
      "runtime/fonts/screenshot-studio-hebrew-regular-v1.woff2",
      "runtime/fonts/screenshot-studio-hebrew-semibold-v1.woff2",
      "runtime/fonts/screenshot-studio-sans-cyrillic-ext-regular-v1.woff2",
      "runtime/fonts/screenshot-studio-sans-cyrillic-regular-v1.woff2",
      "runtime/fonts/screenshot-studio-sans-greek-ext-regular-v1.woff2",
      "runtime/fonts/screenshot-studio-sans-greek-regular-v1.woff2",
      "runtime/fonts/screenshot-studio-sans-regular-v1.ttf",
      "runtime/render-page.js",
      "runtime/skills/screenshot-studio/references/art-direction.md",
      "runtime/skills/screenshot-studio/references/critic.md",
      "runtime/skills/screenshot-studio/references/translation.md",
      "runtime/skills/screenshot-studio/SKILL.md",
      "runtime/store-specs.json",
      "THIRD_PARTY_NOTICES.md",
    ]);
    expect(packedFiles.some((path) => path.startsWith("src/") || path.includes("fixtures"))).toBe(false);
    expect(packedBytes).toBeLessThan(4 * 1024 * 1024);

    const editorManifest = JSON.parse(await readFile(join(stagedEditorPackage, "package.json"), "utf8"));
    expect(basename(editorTarball)).toBe("screenshot-studio-editor-0.1.2.tgz");
    expect(editorManifest).toMatchObject({ name: "@screenshot-studio/editor", version: "0.1.2" });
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

    // Without simulators or adb the listing degrades to "unavailable"; it must not crash.
    it("lists capture devices", async () => {
      const devices = JSON.parse((await run(bin, ["capture", "devices", "--json"], consumer)).stdout);
      expect(devices).toMatchObject({
        ios: { available: expect.any(Boolean) },
        android: { available: expect.any(Boolean) },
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
      } finally {
        await mcp.close();
      }
    });
  });

  it("starts the editor only once the matching editor package is installed", async () => {
    const projectPath = join(projectDirectory, "app-store-screenshots.json");
    await expect(run(bin, ["dev", "--project", projectPath], consumer))
      .rejects.toThrow("npm install --global @screenshot-studio/editor@0.1.2");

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

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolvePort(typeof address === "object" && address ? address.port : 0));
    });
  });
}

type JsonRpcResponse = { id?: number; result?: unknown; error?: unknown };

/** A minimal newline-delimited JSON-RPC client for an MCP server on the child's stdio. */
function startMcpClient(server: ChildProcessWithoutNullStreams) {
  let stderr = "";
  let buffered = "";
  let nextId = 1;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const exited = new Promise<void>((resolveExit) => server.once("exit", () => resolveExit()));

  server.stderr.on("data", (chunk) => { stderr += String(chunk); });
  server.stdout.on("data", (chunk) => {
    buffered += String(chunk);
    for (let end = buffered.indexOf("\n"); end >= 0; end = buffered.indexOf("\n")) {
      const line = buffered.slice(0, end).trim();
      buffered = buffered.slice(end + 1);
      if (!line) continue;
      const message = JSON.parse(line) as JsonRpcResponse;
      const waiter = message.id === undefined ? undefined : pending.get(message.id);
      if (!waiter) continue;
      pending.delete(message.id!);
      if (message.error) waiter.reject(new Error(`MCP error: ${JSON.stringify(message.error)}`));
      else waiter.resolve(message.result);
    }
  });
  server.once("exit", (code, signal) => {
    for (const waiter of pending.values()) {
      waiter.reject(new Error(`MCP server exited (${code ?? signal}) before answering:\n${stderr}`));
    }
    pending.clear();
  });

  const send = (message: object) => server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

  return {
    request(method: string, params: object): Promise<unknown> {
      const id = nextId++;
      return new Promise((resolveRequest, rejectRequest) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          rejectRequest(new Error(`MCP ${method} timed out:\n${stderr}`));
        }, 60_000);
        pending.set(id, {
          resolve: (value) => { clearTimeout(timer); resolveRequest(value); },
          reject: (error) => { clearTimeout(timer); rejectRequest(new Error(`MCP ${method}: ${error.message}`)); },
        });
        send({ id, method, params });
      });
    },
    notify(method: string) {
      send({ method });
    },
    // Closing stdin ends a stdio MCP server; kill it only if it does not exit on its own.
    async close() {
      if (server.exitCode !== null || server.signalCode !== null) return;
      server.stdin.end();
      const timer = setTimeout(() => server.kill(), 10_000);
      await exited;
      clearTimeout(timer);
    },
  };
}

async function stopProcessTree(child: ReturnType<typeof spawn>): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolveExit) => child.once("exit", () => resolveExit()));
  if (process.platform === "win32") {
    // Windows has no SIGINT for a child process; end the CLI and the editor host it started together.
    await execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"]).catch(() => undefined);
  } else {
    child.kill("SIGINT");
  }
  await exited;
}
