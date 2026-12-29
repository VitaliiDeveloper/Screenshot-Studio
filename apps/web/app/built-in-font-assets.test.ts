// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BUILT_IN_FONT_FACES,
  BUILT_IN_FONT_IDENTITIES,
  BUILT_IN_SCRIPT_UNICODE_RANGES,
} from "@screenshot-studio/core/model";
import { readFontkitMetadata } from "@screenshot-studio/cli/system-fonts";
import { BUILT_IN_FONTS_DIRECTORY } from "@screenshot-studio/core/fonts/files";

const appRoot = dirname(fileURLToPath(import.meta.url));
const fontRoot = BUILT_IN_FONTS_DIRECTORY;
const builtInFontsCss = resolve(appRoot, "../../../packages/core/src/fonts/built-in-fonts.css");

const FONT_FILES = [
  {
    family: "Screenshot Studio Sans",
    weight: 400,
    filename: "screenshot-studio-sans-regular-v1.ttf",
    format: "truetype",
    sha256: "d2a8188db7fdd567bbd94017cec0622373d47206d45281b7c501f0775cdee83a",
  },
  {
    family: "Screenshot Studio Display",
    weight: 400,
    filename: "screenshot-studio-display-regular-v1.woff2",
    format: "woff2",
    sha256: "3a9463a58c3e7ba1e3cd65b5dbff91a35c508ff78a104cd1121feff83efeb787",
  },
  {
    family: "Screenshot Studio Display",
    weight: 600,
    filename: "screenshot-studio-display-semibold-v1.woff2",
    format: "woff2",
    sha256: "d9f63a82b826fb0117c92715c3a52a2d2247bc321bc39341420bf52d91e8277a",
  },
  {
    family: "Screenshot Studio Display",
    weight: 800,
    filename: "screenshot-studio-display-extrabold-v1.woff2",
    format: "woff2",
    sha256: "97eeee5a6f4f22fef1f607cf8836104d65968f03e59bc068a7586bf18364a8a7",
  },
  {
    family: "Screenshot Studio Serif",
    weight: 800,
    filename: "screenshot-studio-serif-extrabold-v1.woff2",
    format: "woff2",
    sha256: "6f4fbca8024bf97611608ee79749c79bf65c107e0510287b10be87de2427b01e",
    upstream: "Fraunces",
    license: "OFL-Fraunces.txt",
  },
  {
    family: "Screenshot Studio Condensed",
    weight: 800,
    filename: "screenshot-studio-condensed-extrabold-v1.woff2",
    format: "woff2",
    sha256: "9ed3c73ccd2e89475e331eb044c3ce83d9c7894d4cb7e73f04e74bf89a135480",
    upstream: "Barlow Condensed ExtraBold",
    license: "OFL-BarlowCondensed.txt",
  },
  {
    family: "Screenshot Studio Rounded",
    weight: 800,
    filename: "screenshot-studio-rounded-extrabold-v1.woff2",
    format: "woff2",
    sha256: "c67319f41da50e4100b40203c31b289223758c4ba524b480c733186a83dfaac5",
    upstream: "Nunito ExtraLight",
    license: "OFL-Nunito.txt",
  },
] as const;

const DISPLAY_FILES = FONT_FILES.filter(({ family }) => family === "Screenshot Studio Display");

/** Bundled script faces; see packages/core/assets/fonts/README.md for provenance. */
const SCRIPT_FILES = [
  { filename: "screenshot-studio-serif-latin-ext-extrabold-v1.woff2", family: "Fraunces", weight: 800, sha256: "a66bc1928a0813a33f2d0a3c7720a836c8b5b5d39b871bceedc8d873157c9f63" },
  { filename: "screenshot-studio-condensed-latin-ext-extrabold-v1.woff2", family: "Barlow Condensed ExtraBold", weight: 800, sha256: "3911a313c2db7b69b20c9a6135cc0008086e9d877693efcda5be2dc4da46f1eb" },
  { filename: "screenshot-studio-rounded-latin-ext-extrabold-v1.woff2", family: "Nunito ExtraLight", weight: 800, sha256: "24791c3e38d1f962eee873044074bfcfced1407a119fad6d817410d314b7d811" },
  { filename: "screenshot-studio-arabic-regular-v1.woff2", family: "Noto Sans Arabic", weight: 400, sha256: "4e2ca0745c908761dc5c5db951662873887c59366fa1a5693ad22c0864abf1bd" },
  { filename: "screenshot-studio-arabic-semibold-v1.woff2", family: "Noto Sans Arabic", weight: 600, sha256: "52a2cd4b0ff37ac84ef9af585af2eca0a300d49ea4934cf023827de54fdc354f" },
  { filename: "screenshot-studio-arabic-extrabold-v1.woff2", family: "Noto Sans Arabic", weight: 800, sha256: "5920e36f0f5b480d673d8136ef4ebe420ffaca08219074d8d37ee90c9160eb1f" },
  // The upstream instancer names every Hebrew cut after the variable font's Thin default.
  { filename: "screenshot-studio-hebrew-regular-v1.woff2", family: "Noto Sans Hebrew Thin", weight: 400, sha256: "330b5c315ebac6a102bea95898207a4fdae4a6180d27783dfbb2a700deb61845" },
  { filename: "screenshot-studio-hebrew-semibold-v1.woff2", family: "Noto Sans Hebrew Thin", weight: 600, sha256: "6d5ef398060957c6eada76470717c23f1e3286f677ef15c1aa3064549eb05aa1" },
  { filename: "screenshot-studio-hebrew-extrabold-v1.woff2", family: "Noto Sans Hebrew Thin", weight: 800, sha256: "0ca80bf7c302dd6aecd0946e8d072b24a6f463085271f72a32e07d2a284018f0" },
  // Studio Sans only: Noto Sans subsets of the same design as its Latin primary face.
  { filename: "screenshot-studio-sans-latin-ext-regular-v1.woff2", family: "Noto Sans", weight: 400, sha256: "c8e6bf928ae88c948ebc49dbe1df01ea5505d12408904ea3302309b26487fbca" },
  { filename: "screenshot-studio-sans-cyrillic-regular-v1.woff2", family: "Noto Sans", weight: 400, sha256: "05af9e705d3b63aedba67197d19fb448b97353e1386930716c7e835b08f126ba" },
  { filename: "screenshot-studio-sans-cyrillic-ext-regular-v1.woff2", family: "Noto Sans", weight: 400, sha256: "fa8331498f2c20fe4e4288eb00ed832c9ebcd8f5e7529a45a557e870baeaed93" },
  { filename: "screenshot-studio-sans-greek-regular-v1.woff2", family: "Noto Sans", weight: 400, sha256: "c7c42b4b60ab0553cabd0a22b12d7ac595ae1fb90f4dff814e1a42e4eb95d0d6" },
  { filename: "screenshot-studio-sans-greek-ext-regular-v1.woff2", family: "Noto Sans", weight: 400, sha256: "cf9669423c4b33c00dca35269187661f7311d23c753190afb7af9f36d701e5ba" },
] as const;

function fontFaces(css: string): string[] {
  return css.split("@font-face").slice(1);
}

describe("built-in renderer font assets", () => {
  it.each([...FONT_FILES, ...SCRIPT_FILES])("pins $filename to exact checked-in bytes", async ({ filename, sha256 }) => {
    const bytes = await readFile(resolve(fontRoot, filename));

    expect(createHash("sha256").update(bytes).digest("hex")).toBe(sha256);
  });

  it("keeps the core catalog aligned with the browser font faces", async () => {
    const [css, globals] = await Promise.all([
      readFile(builtInFontsCss, "utf8"),
      readFile(resolve(appRoot, "globals.css"), "utf8"),
    ]);
    const faces = fontFaces(css);

    expect(BUILT_IN_FONT_IDENTITIES.map(({ family, weight }) => ({ family, weight })))
      .toEqual(FONT_FILES.map(({ family, weight }) => ({ family, weight })));
    expect(BUILT_IN_FONT_FACES.filter((face) => !face.script).map(({ family, weight, file, format }) => ({ family, weight, file, format })))
      .toEqual(FONT_FILES.map(({ family, weight, filename, format }) => ({ family, weight, file: filename, format })));
    expect(new Set(BUILT_IN_FONT_FACES.filter((face) => face.script).map((face) => face.file)))
      .toEqual(new Set([...SCRIPT_FILES.map((file) => file.filename), "screenshot-studio-display-extrabold-v1.woff2"]));
    // Declaration order matters: the browser checks later faces of a family first.
    expect(faces).toHaveLength(BUILT_IN_FONT_FACES.length);
    BUILT_IN_FONT_FACES.forEach((face, index) => {
      const lines = [
        ` {`,
        `  font-family: "${face.family}";`,
        `  src: url("/fonts/${face.file}") format("${face.format}");`,
        `  font-style: normal;`,
        `  font-weight: ${face.weight};`,
        `  font-display: block;`,
        ...(face.script ? [`  unicode-range: ${BUILT_IN_SCRIPT_UNICODE_RANGES[face.script]};`] : []),
        `}`,
      ];
      expect(faces[index]!.trimEnd()).toBe(lines.join("\n"));
    });
    for (const identity of BUILT_IN_FONT_IDENTITIES) {
      const scripts = BUILT_IN_FONT_FACES
        .filter((face) => face.family === identity.family && face.weight === identity.weight)
        .map((face) => face.script ?? "primary");
      expect(scripts, `${identity.family} ${identity.weight}`).toEqual(identity.family === "Screenshot Studio Sans"
        ? ["primary", "arabic", "hebrew", "latin-ext", "cyrillic", "cyrillic-ext", "greek", "greek-ext"]
        : identity.family === "Screenshot Studio Display"
          ? ["primary", "arabic", "hebrew"]
          : ["primary", "arabic", "hebrew", "latin-ext", "greek-cyrillic"]);
    }
    expect(css).not.toContain("node_modules");
    expect(globals).toContain('@import "../../../packages/core/src/fonts/built-in-fonts.css";');
  });

  it("ships the license of each built-in family", async () => {
    const license = (name: string) => readFile(resolve(fontRoot, name), "utf8");
    const [noto, inter, arabic, hebrew, notoScripts] = await Promise.all([
      license("OFL.txt"),
      license("OFL-Inter.txt"),
      license("OFL-NotoSansArabic.txt"),
      license("OFL-NotoSansHebrew.txt"),
      license("OFL-NotoSans.txt"),
    ]);

    expect(noto).toContain("Copyright 2015-2021 Google LLC. All Rights Reserved.");
    expect(noto).toContain("SIL OPEN FONT LICENSE Version 1.1");
    expect(inter).toContain("Copyright (c) 2016 The Inter Project Authors");
    expect(inter).toContain("SIL OPEN FONT LICENSE Version 1.1");
    const firstLine = (text: string) => text.split(/\r?\n/, 1)[0] ?? "";
    expect(firstLine(inter)).not.toMatch(/Reserved Font Name/i);
    expect(firstLine(arabic)).toBe("Copyright 2022 The Noto Project Authors (https://github.com/notofonts/arabic)");
    expect(firstLine(hebrew)).toBe("Copyright 2024 The Noto Project Authors (https://github.com/notofonts/hebrew)");
    expect(firstLine(notoScripts)).toBe("Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic)");
    for (const text of [arabic, hebrew, notoScripts]) {
      expect(text).toContain("SIL OPEN FONT LICENSE Version 1.1");
      // No Reserved Font Name in the header, so the renderer may expose the faces under its own names.
      expect(firstLine(text)).not.toMatch(/Reserved Font Name/i);
    }
  });

  it.each(FONT_FILES.filter((file) => "upstream" in file))("$filename ships a licensed static headline cut", async ({ filename, upstream, license }) => {
    const [metadata] = readFontkitMetadata(await readFile(resolve(fontRoot, filename)), filename);
    expect(metadata).toMatchObject({ family: upstream, weight: 800, italic: false, variable: false, collection: false, restrictedEmbedding: false });
    expect(await readFile(resolve(fontRoot, license), "utf8")).toContain("SIL OPEN FONT LICENSE Version 1.1");
  });

  it.each(SCRIPT_FILES)("$filename is a static, embeddable $weight script face", async ({ filename, family, weight }) => {
    const [metadata] = readFontkitMetadata(await readFile(resolve(fontRoot, filename)), filename);

    expect(metadata).toMatchObject({ family, weight, italic: false, variable: false, collection: false, restrictedEmbedding: false });
  });

  it.each(DISPLAY_FILES)("$filename is a static, embeddable $weight face with Cyrillic and Latin Extended-A", async ({ filename, weight }) => {
    const [metadata] = readFontkitMetadata(await readFile(resolve(fontRoot, filename)), filename);

    expect(metadata).toMatchObject({
      family: "Inter Display",
      weight,
      italic: false,
      variable: false,
      collection: false,
      restrictedEmbedding: false,
      coverage: { latin: true, latinExtA: true, cyrillic: true, greek: true },
    });
  });
});
