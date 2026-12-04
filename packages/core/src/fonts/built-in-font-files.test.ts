// SPDX-License-Identifier: Apache-2.0
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILT_IN_FONT_FACES, BUILT_IN_FONT_FILES } from "@screenshot-studio/core/model";
import {
  BUILT_IN_FONT_URL_PREFIX,
  BUILT_IN_FONTS_DIRECTORY,
  builtInFontContentType,
  builtInFontDistributionFiles,
  builtInFontResponse,
  readBuiltInFont,
} from "./built-in-font-files.mjs";

// A pass-through spy, so a test can make one stat fail with a chosen error code.
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, stat: vi.fn(actual.stat) };
});

const errno = (code: string) => Object.assign(new Error(code), { code });
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("built-in font files", () => {
  it("live in the package-owned core directory", () => {
    expect(relative(repoRoot, BUILT_IN_FONTS_DIRECTORY).split(sep)).toEqual(["packages", "core", "assets", "fonts"]);
    expect(BUILT_IN_FONT_URL_PREFIX).toBe("/fonts/");
  });

  it("hold exactly the files the built-in faces load, with no orphans", async () => {
    const fontFiles = (await readdir(BUILT_IN_FONTS_DIRECTORY)).filter((name) => /\.(?:ttf|woff2)$/.test(name));

    expect(new Set(BUILT_IN_FONT_FILES)).toEqual(new Set(BUILT_IN_FONT_FACES.map((face) => face.file)));
    expect(fontFiles.sort()).toEqual([...BUILT_IN_FONT_FILES].sort());
  });

  it("serve every catalog file with its declared format", async () => {
    for (const face of BUILT_IN_FONT_FACES) {
      const font = await readBuiltInFont(face.file);
      expect(font?.contentType, face.file).toBe(face.format === "truetype" ? "font/ttf" : "font/woff2");
      expect(font?.bytes.equals(await readFile(join(BUILT_IN_FONTS_DIRECTORY, face.file))), face.file).toBe(true);
    }
  });

  it("accepts only flat versioned font names", () => {
    expect(builtInFontContentType("screenshot-studio-sans-regular-v1.ttf")).toBe("font/ttf");
    expect(builtInFontContentType("screenshot-studio-display-regular-v1.woff2")).toBe("font/woff2");
    for (const name of [
      "OFL.txt",
      "README.md",
      "ui/screenshot-studio-ui-variable-v1.ttf",
      "../assets/fonts/screenshot-studio-sans-regular-v1.ttf",
      "..%2fsecret.ttf",
      "Screenshot-Studio.ttf",
      "font.woff",
      "",
    ]) {
      expect(builtInFontContentType(name), name).toBeUndefined();
    }
  });

  it("reads nothing for a license, a subdirectory, a missing file, or a directory named like a font", async () => {
    const root = await mkdtemp(join(tmpdir(), "built-in-font-files-"));
    roots.push(root);
    await mkdir(join(root, "ui"));
    await mkdir(join(root, "folder-v1.ttf"));
    await writeFile(join(root, "ui", "private-v1.ttf"), "ui");
    await writeFile(join(root, "studio-v1.woff2"), "bytes");
    await writeFile(join(root, "OFL.txt"), "license");

    expect((await readBuiltInFont("studio-v1.woff2", root))?.bytes.toString()).toBe("bytes");
    expect(await readBuiltInFont("OFL.txt", root)).toBeUndefined();
    expect(await readBuiltInFont("ui/private-v1.ttf", root)).toBeUndefined();
    expect(await readBuiltInFont("missing-v1.ttf", root)).toBeUndefined();
    expect(await readBuiltInFont("folder-v1.ttf", root)).toBeUndefined();
  });

  it("treats a name the file system rejects as not found, but surfaces every other read failure", async () => {
    // Long enough to exceed every platform limit; still a well-formed flat font name.
    const overLong = `${"a".repeat(40_000)}-v1.ttf`;
    expect(builtInFontContentType(overLong)).toBe("font/ttf");
    expect(await readBuiltInFont(overLong)).toBeUndefined();
    expect((await builtInFontResponse(overLong)).status).toBe(404);

    for (const code of ["ENAMETOOLONG", "EINVAL"]) {
      vi.mocked(stat).mockRejectedValueOnce(errno(code));
      expect(await readBuiltInFont("screenshot-studio-sans-regular-v1.ttf"), code).toBeUndefined();
    }
    for (const code of ["EACCES", "EIO", "EMFILE"]) {
      vi.mocked(stat).mockRejectedValueOnce(errno(code));
      await expect(readBuiltInFont("screenshot-studio-sans-regular-v1.ttf"), code).rejects.toMatchObject({ code });
    }
  });

  it("answer a font request with its bytes, or a plain 404 for anything else", async () => {
    const file = "screenshot-studio-sans-regular-v1.ttf";
    const font = await builtInFontResponse(file);

    expect(font.status).toBe(200);
    expect(Object.fromEntries(font.headers)).toEqual({
      "cache-control": "no-store",
      "content-type": "font/ttf",
      "x-content-type-options": "nosniff",
    });
    expect(Buffer.from(await font.arrayBuffer()).equals(await readFile(join(BUILT_IN_FONTS_DIRECTORY, file)))).toBe(true);
    for (const name of ["OFL.txt", "README.md", "ui/screenshot-studio-ui-variable-v1.ttf", "missing-v1.woff2"]) {
      const missing = await builtInFontResponse(name);
      expect(missing.status, name).toBe(404);
      expect(missing.headers.get("content-type"), name).toBe("text/plain; charset=utf-8");
    }
  });

  it("distribute the fonts with every OFL license and the provenance README", async () => {
    const files = await builtInFontDistributionFiles();

    expect(files).toEqual([...files].sort());
    expect(files.filter((name) => /\.(?:ttf|woff2)$/.test(name))).toEqual([...BUILT_IN_FONT_FILES].sort());
    expect(files.filter((name) => !/\.(?:ttf|woff2)$/.test(name))).toEqual([
      "OFL-Inter.txt",
      "OFL-NotoSans.txt",
      "OFL-NotoSansArabic.txt",
      "OFL-NotoSansHebrew.txt",
      "OFL.txt",
      "README.md",
    ]);
  });
});
