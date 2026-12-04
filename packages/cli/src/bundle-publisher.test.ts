// SPDX-License-Identifier: Apache-2.0
import { mkdir, readFile, readdir, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import JSZip from "jszip";
import { afterEach, describe, expect, it } from "vitest";
import { writeBundleOutputs } from "./bundle-publisher.js";
import {
  entries,
  execFileAsync,
  pngBytes,
} from "./bundle-publisher-test-support.js";
import { DURABLE_SCENARIO_TIMEOUT_MS } from "./durable-scenario-test-support.js";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";

afterEach(removeTempRoots);

describe("writeBundleOutputs", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("writes PNG files and one zip with matching entries", async () => {
    const outDir = await makeTempRoot("bundle-output-");
    const zipPath = await writeBundleOutputs({
      outDir,
      entries: [
        { entry: entries[0]!, png: pngBytes() },
        { entry: entries[1]!, png: pngBytes() },
      ],
    });

    await expect(stat(join(outDir, entries[0]!.relativePath))).resolves.toBeTruthy();
    await expect(stat(join(outDir, entries[1]!.relativePath))).resolves.toBeTruthy();

    const zip = await JSZip.loadAsync(await readFile(zipPath));
    expect(Object.values(zip.files).filter((file) => !file.dir).map((file) => file.name).sort()).toEqual([
      "android/phone/uk/02-two-two.png",
      "apple/iphone/en/01-one-one.png",
    ]);
  });

  it("preserves a portable Unicode output path", async () => {
    const outDir = await makeTempRoot("bundle-output-unicode-");
    const relativePath = "日本語/écrans/01-héros.png";

    await writeBundleOutputs({
      outDir,
      entries: [{
        entry: { ...entries[0]!, relativePath },
        png: pngBytes(),
      }],
    });

    expect(await readFile(join(outDir, relativePath))).toEqual(pngBytes());
  });

  it("writes byte-identical zip files for identical entries", async () => {
    const firstOutDir = await makeTempRoot("bundle-output-deterministic-first-");
    const secondOutDir = await makeTempRoot("bundle-output-deterministic-second-");
    const renderedEntries = [
      { entry: entries[0]!, png: pngBytes() },
      { entry: entries[1]!, png: pngBytes() },
    ];

    const firstZip = await writeBundleOutputs({ outDir: firstOutDir, entries: renderedEntries });
    const secondZip = await writeBundleOutputs({ outDir: secondOutDir, entries: renderedEntries });

    expect(await readFile(firstZip)).toEqual(await readFile(secondZip));
  });

  it("preflights the complete batch before rejecting a traversal path", async () => {
    const base = await makeTempRoot("bundle-output-unsafe-");
    const outDir = join(base, "export");
    await expect(writeBundleOutputs({
      outDir,
      entries: [
        { entry: entries[0]!, png: pngBytes() },
        { entry: { ...entries[1]!, relativePath: "../escaped.png" }, png: pngBytes() },
      ],
    })).rejects.toThrow(/Unsafe bundle output path/);
    await expect(stat(join(outDir, entries[0]!.relativePath))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(join(base, "escaped.png"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects every non-portable path and reserved ZIP collision before touching output", async () => {
    const invalidPaths = [
      "C:/drive.png",
      "file:asset.png",
      "https://example.com/asset.png",
      "",
      ".",
      "nested/../asset.png",
      "nested\\asset.png",
      "nul\0asset.png",
      "app-store-screenshots-bundle.zip",
      "APP-STORE-SCREENSHOTS-BUNDLE.ZIP",
    ];

    for (const [index, relativePath] of invalidPaths.entries()) {
      const base = await makeTempRoot(`bundle-output-invalid-${index}-`);
      const outDir = join(base, "export");
      await expect(writeBundleOutputs({
        outDir,
        entries: [
          { entry: entries[0]!, png: pngBytes() },
          { entry: { ...entries[1]!, relativePath }, png: pngBytes() },
        ],
      })).rejects.toThrow(/Unsafe bundle output path|Duplicate bundle output path/);
      await expect(stat(outDir)).rejects.toMatchObject({ code: "ENOENT" });
    }
  });

  it("rejects duplicate output paths before writing the first file", async () => {
    const outDir = await makeTempRoot("bundle-output-duplicate-");
    await expect(writeBundleOutputs({
      outDir,
      entries: [
        { entry: entries[0]!, png: pngBytes() },
        { entry: { ...entries[1]!, relativePath: entries[0]!.relativePath }, png: pngBytes() },
      ],
    })).rejects.toThrow(/Duplicate bundle output path/);
    await expect(stat(join(outDir, entries[0]!.relativePath))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects a symlinked later output before overwriting outside the bundle root", async () => {
    const base = await makeTempRoot("bundle-output-symlink-");
    const outDir = join(base, "export");
    const outside = join(base, "outside.png");
    const linkedOutput = join(outDir, entries[1]!.relativePath);
    await mkdir(dirname(linkedOutput), { recursive: true });
    await symlink(outside, linkedOutput);

    await expect(writeBundleOutputs({
      outDir,
      entries: [
        { entry: entries[0]!, png: pngBytes() },
        { entry: entries[1]!, png: pngBytes() },
      ],
    })).rejects.toThrow(/symbolic link/);
    await expect(stat(join(outDir, entries[0]!.relativePath))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(outside)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects a symlinked output directory before writing", async () => {
    const base = await makeTempRoot("bundle-directory-symlink-");
    const outDir = join(base, "export");
    const outside = join(base, "outside");
    await mkdir(join(outDir, "apple"), { recursive: true });
    await mkdir(outside);
    await symlink(outside, join(outDir, "apple", "iphone"));

    await expect(writeBundleOutputs({
      outDir,
      entries: [{ entry: entries[0]!, png: pngBytes() }],
    })).rejects.toThrow(/symbolic link/);
    await expect(stat(join(outside, "en", "01-one-one.png"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("creates a missing output root below a symlinked ancestor the caller chose", async () => {
    const base = await makeTempRoot("bundle-root-symlink-anchor-");
    const realAnchor = join(base, "real-anchor");
    const linkedAnchor = join(base, "linked-anchor");
    const outDir = join(linkedAnchor, "missing", "output");
    await mkdir(realAnchor);
    await symlink(realAnchor, linkedAnchor);

    await writeBundleOutputs({
      outDir,
      entries: [{ entry: entries[0]!, png: pngBytes() }],
    });

    expect(await readFile(join(realAnchor, "missing", "output", entries[0]!.relativePath))).toEqual(pngBytes());
  });

  it("rejects a symlinked output root without writing into its target", async () => {
    const base = await makeTempRoot("bundle-root-symlink-");
    const outside = join(base, "outside");
    const outDir = join(base, "export");
    await mkdir(outside);
    await symlink(outside, outDir);

    await expect(writeBundleOutputs({
      outDir,
      entries: [{ entry: entries[0]!, png: pngBytes() }],
    })).rejects.toThrow(/symbolic link/i);

    expect(await readdir(outside)).toEqual([]);
  });

  it("rejects an existing directory leaf", async () => {
    const outDir = await makeTempRoot("bundle-output-directory-leaf-");
    const destination = join(outDir, entries[0]!.relativePath);
    await mkdir(destination, { recursive: true });

    await expect(writeBundleOutputs({
      outDir,
      entries: [{ entry: entries[0]!, png: pngBytes() }],
    })).rejects.toThrow(/regular file|existing directory/i);

    expect((await stat(destination)).isDirectory()).toBe(true);
  });

  it.skipIf(process.platform === "win32")("rejects an existing FIFO leaf", async () => {
    const outDir = await makeTempRoot("bundle-output-fifo-leaf-");
    const destination = join(outDir, entries[0]!.relativePath);
    await mkdir(dirname(destination), { recursive: true });
    await execFileAsync("mkfifo", [destination]);

    await expect(writeBundleOutputs({
      outDir,
      entries: [{ entry: entries[0]!, png: pngBytes() }],
    })).rejects.toThrow(/regular file/i);

    expect((await stat(destination)).isFIFO()).toBe(true);
  });

  it.skipIf(process.platform === "win32")("rejects an existing device leaf", async () => {
    await expect(writeBundleOutputs({
      outDir: "/dev",
      entries: [{ entry: { ...entries[0]!, relativePath: "null" }, png: pngBytes() }],
    })).rejects.toThrow(/regular file/i);
  });

  it("deliberately replaces an existing regular generated file on rerun", async () => {
    const outDir = await makeTempRoot("bundle-output-replace-");
    const destination = join(outDir, entries[0]!.relativePath);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, "stale");

    await writeBundleOutputs({
      outDir,
      entries: [{ entry: entries[0]!, png: pngBytes() }],
    });

    expect(await readFile(destination)).toEqual(pngBytes());
  });
});
