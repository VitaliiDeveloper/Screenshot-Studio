// SPDX-License-Identifier: Apache-2.0
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import {
  extractWebArchive,
  materializeSharpRuntime,
  preparePackagedRenderHost,
} from "./packaged-render-host.js";

// Copies the real Sharp runtime, native libvips binaries included, which antivirus scanning makes
// slow on a loaded Windows machine.
const REAL_SHARP_COPY_TIMEOUT_MS = 20_000;
const temporaryDirectories: string[] = [];

// Cleanup runs even when an assertion fails, and Windows can briefly hold fresh temp files open
// (indexing, antivirus): retry instead of failing.
afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, {
    recursive: true,
    force: true,
    maxRetries: 5,
  })));
});

async function temporaryDirectory(prefix: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

describe("extractWebArchive", () => {
  it("materializes the packaged standalone host tree", async () => {
    const directory = await temporaryDirectory("render-host-archive-");
    const archivePath = join(directory, "web.zip");
    const destination = join(directory, "extracted");
    const archive = new JSZip();
    archive.file("apps/web/server.js", "server");
    await writeFile(archivePath, await archive.generateAsync({ type: "nodebuffer" }));

    await extractWebArchive(archivePath, destination);
    await expect(readFile(join(destination, "apps/web/server.js"), "utf8")).resolves.toBe("server");
  });

  it("restores internal package directory links from the portable manifest", async () => {
    const directory = await temporaryDirectory("render-host-links-");
    const archivePath = join(directory, "web.zip");
    const destination = join(directory, "extracted");
    const archive = new JSZip();
    archive.file("node_modules/.pnpm/react/index.js", "react");
    archive.file(".screenshot-studio-links.json", JSON.stringify({
      version: 1,
      links: [{
        path: "apps/web/node_modules/react",
        target: "node_modules/.pnpm/react",
        type: "directory",
      }],
    }));
    await writeFile(archivePath, await archive.generateAsync({ type: "nodebuffer" }));

    await extractWebArchive(archivePath, destination);
    await expect(readFile(join(destination, "apps/web/node_modules/react/index.js"), "utf8"))
      .resolves.toBe("react");
  });

  it("rejects links whose target escapes the extracted host", async () => {
    const directory = await temporaryDirectory("render-host-link-escape-");
    const archivePath = join(directory, "web.zip");
    const archive = new JSZip();
    archive.file("apps/web/server.js", "server");
    archive.file(".screenshot-studio-links.json", JSON.stringify({
      version: 1,
      links: [{ path: "apps/web/node_modules/react", target: "../outside", type: "directory" }],
    }));
    await writeFile(archivePath, await archive.generateAsync({ type: "nodebuffer" }));

    await expect(extractWebArchive(archivePath, join(directory, "extracted")))
      .rejects.toThrow(/Unsafe packaged render-host link/);
  });

  it("rejects an archive entry whose original path escapes the extracted host", async () => {
    const directory = await temporaryDirectory("render-host-path-escape-");
    const archivePath = join(directory, "web.zip");
    const archive = new JSZip();
    archive.file("../outside.txt", "outside");
    await writeFile(archivePath, await archive.generateAsync({ type: "nodebuffer" }));

    await expect(extractWebArchive(archivePath, join(directory, "extracted")))
      .rejects.toThrow(/Unsafe packaged render-host path/);
  });

  it("rejects a link manifest whose original archive path escapes the extracted host", async () => {
    const directory = await temporaryDirectory("render-host-manifest-path-escape-");
    const archivePath = join(directory, "web.zip");
    const archive = new JSZip();
    archive.file(
      "../.screenshot-studio-links.json",
      JSON.stringify({ version: 1, links: [] }),
      { createFolders: false },
    );
    await writeFile(archivePath, await archive.generateAsync({ type: "nodebuffer" }));

    await expect(extractWebArchive(archivePath, join(directory, "extracted")))
      .rejects.toThrow(/Unsafe packaged render-host path/);
  });
});

describe("preparePackagedRenderHost", () => {
  it("validates and prepares an extracted standalone host", async () => {
    const directory = await temporaryDirectory("render-host-preparation-");
    const archivePath = join(directory, "web.zip");
    const archive = new JSZip();
    archive.file("apps/web/server.js", "server");
    await writeFile(archivePath, await archive.generateAsync({ type: "nodebuffer" }));
    const materialize = vi.fn(async () => [] as string[]);

    const host = await preparePackagedRenderHost(4789, archivePath, materialize);

    expect(host.command).toBe(process.execPath);
    expect(host.args[0]!.split(sep).join("/")).toMatch(/apps\/web\/server\.js$/);
    expect(host.env).toMatchObject({ NODE_ENV: "production", PORT: "4789", HOSTNAME: "127.0.0.1" });
    const extracted = join(host.cwd, "..", "..");
    expect(host.env.SCREENSHOT_STUDIO_DATA_ROOT).toBeDefined();
    expect(host.env.SCREENSHOT_STUDIO_DATA_ROOT!.startsWith(extracted)).toBe(false);
    expect(materialize).toHaveBeenCalledTimes(1);
    await host.cleanup();
  });
});

describe("materializeSharpRuntime", () => {
  it("finds the installed platform package even when package.json is not exported", { timeout: REAL_SHARP_COPY_TIMEOUT_MS }, async () => {
    const directory = await temporaryDirectory("sharp-runtime-installed-");
    const copied = await materializeSharpRuntime(directory);

    expect(copied).toContain("sharp");
    expect(copied).toContain("@img/colour");
    expect(copied.some((name) => /^@img\/sharp-(?!libvips)/.test(name))).toBe(true);
  });

  it("copies required and installed optional packages into the extracted host", async () => {
    const directory = await temporaryDirectory("sharp-runtime-");
    const packages = join(directory, "packages");
    const destination = join(directory, "host");
    const manifests = new Map<string, string>();
    for (const [name, manifest] of [
      ["sharp", { dependencies: { "sharp-required": "1" }, optionalDependencies: { "sharp-native": "1", "sharp-missing": "1" } }],
      ["sharp-required", {}],
      ["sharp-native", {}],
    ] as const) {
      const path = join(packages, name, "package.json");
      await mkdir(join(packages, name), { recursive: true });
      await writeFile(path, JSON.stringify({ name, ...manifest }));
      manifests.set(name, path);
    }

    const copied = await materializeSharpRuntime(destination, (name) => {
      const manifest = manifests.get(name);
      if (!manifest) throw new Error(`Missing ${name}`);
      return manifest;
    });

    expect(copied).toEqual(["sharp", "sharp-native", "sharp-required"]);
    await expect(readFile(join(destination, "node_modules", "sharp", "package.json"), "utf8"))
      .resolves.toContain('"name":"sharp"');
    await expect(readFile(join(destination, "node_modules", "sharp-native", "package.json"), "utf8"))
      .resolves.toContain('"name":"sharp-native"');
  });
});
