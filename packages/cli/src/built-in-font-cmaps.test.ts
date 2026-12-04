// SPDX-License-Identifier: Apache-2.0
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { create, type Font } from "fontkit";
import { describe, expect, it } from "vitest";
import {
  BUILT_IN_FONT_CMAPS,
  BUILT_IN_FONT_FACES,
  BUILT_IN_FONT_IDENTITIES,
  BUILT_IN_SCRIPT_UNICODE_RANGES,
  builtInFontCovers,
  uncoveredBuiltInCharacters,
} from "@screenshot-studio/core/model";
import { BUILT_IN_FONTS_DIRECTORY } from "@screenshot-studio/core/fonts/files";

const cmapModule = new URL("../../core/src/model/built-in-font-cmaps.ts", import.meta.url);

function parseUnicodeRange(value: string): [number, number][] {
  return value.split(",").map((part) => {
    const [start, end = start] = part.trim().replace(/^U\+/i, "").split("-");
    return [Number.parseInt(start!, 16), Number.parseInt(end!, 16)];
  });
}

function compress(codePoints: Iterable<number>): string {
  const ranges: [number, number][] = [];
  for (const codePoint of [...new Set(codePoints)].sort((first, second) => first - second)) {
    const last = ranges.at(-1);
    if (last && last[1] === codePoint - 1) last[1] = codePoint;
    else ranges.push([codePoint, codePoint]);
  }
  return ranges.map(([start, end]) => (start === end ? start.toString(16) : `${start.toString(16)}-${end.toString(16)}`)).join(",");
}

/** Recompute every identity's coverage from the checked-in font files and the CSS ranges. */
async function measuredCmaps(): Promise<{ identities: [string, number][]; ranges: string }[]> {
  const fonts = new Map<string, Font>();
  const fontOf = async (file: string) => {
    if (!fonts.has(file)) fonts.set(file, create(await readFile(join(BUILT_IN_FONTS_DIRECTORY, file))) as Font);
    return fonts.get(file)!;
  };
  const entries: { identities: [string, number][]; ranges: string }[] = [];
  for (const identity of BUILT_IN_FONT_IDENTITIES) {
    const codePoints: number[] = [];
    for (const face of BUILT_IN_FONT_FACES) {
      if (face.family !== identity.family || face.weight !== identity.weight) continue;
      const characters = (await fontOf(face.file)).characterSet;
      const ranges = face.script ? parseUnicodeRange(BUILT_IN_SCRIPT_UNICODE_RANGES[face.script]) : null;
      codePoints.push(...characters.filter((codePoint) => (
        !ranges || ranges.some(([start, end]) => codePoint >= start && codePoint <= end)
      )));
    }
    const ranges = compress(codePoints);
    const shared = entries.find((entry) => entry.ranges === ranges);
    if (shared) shared.identities.push([identity.family, identity.weight]);
    else entries.push({ identities: [[identity.family, identity.weight]], ranges });
  }
  return entries;
}

function cmapSource(entries: { identities: [string, number][]; ranges: string }[]): string {
  const body = entries.map((entry) => [
    "  {",
    `    identities: [${entry.identities.map(([family, weight]) => `["${family}", ${weight}]`).join(", ")}],`,
    `    ranges: "${entry.ranges}",`,
    "  },",
  ].join("\n")).join("\n");
  return `// SPDX-License-Identifier: Apache-2.0
// Generated from packages/core/assets/fonts by packages/cli/src/built-in-font-cmaps.test.ts; do not edit.
// Regenerate with: UPDATE_BUILT_IN_FONT_CMAPS=1 pnpm vitest run packages/cli/src/built-in-font-cmaps.test.ts

/** Hexadecimal code point ranges each built-in identity draws from bundled bytes. */
export const BUILT_IN_FONT_CMAPS: readonly {
  identities: readonly (readonly [string, number])[];
  ranges: string;
}[] = [
${body}
];
`;
}

describe("built-in font coverage", () => {
  it("matches the checked-in font files and unicode ranges", async () => {
    const measured = await measuredCmaps();
    if (process.env.UPDATE_BUILT_IN_FONT_CMAPS === "1") {
      await writeFile(fileURLToPath(cmapModule), cmapSource(measured));
    }
    expect(BUILT_IN_FONT_CMAPS).toEqual(measured);
    expect(await readFile(cmapModule, "utf8")).toBe(cmapSource(measured));
  });

  it("draws Arabic and Hebrew from bundled faces for every built-in identity", () => {
    for (const identity of BUILT_IN_FONT_IDENTITIES) {
      const label = `${identity.family} ${identity.weight}`;
      expect(uncoveredBuiltInCharacters(identity, "مرحبا بالعالم ١٢٣ — شكراً"), label).toEqual([]);
      expect(uncoveredBuiltInCharacters(identity, "שלום עולם, תודה רבה"), label).toEqual([]);
      expect(uncoveredBuiltInCharacters(identity, "Plan your day in seconds"), label).toEqual([]);
    }
  });

  it("draws Cyrillic and Greek from bundled faces for every built-in identity", () => {
    const copy = [
      "Привет, мир! Ёлка № 7",
      "Ґанок, їжак, є — ціна 99 ₴",
      "Қазақ тілі: әңгіме, өнер, ұлт, үй, һ, ғ",
      "Српски: ђак, ћерка, џеп, љубав, њива, ј",
      "Ελλάδα: γεια σου, καλημέρα, ΐ ΰ ς",
      "Ἀθῆναι, ᾠδή",
      "уда́рение",
    ];
    for (const identity of BUILT_IN_FONT_IDENTITIES) {
      for (const text of copy) {
        expect(uncoveredBuiltInCharacters(identity, text), `${identity.family} ${identity.weight}: ${text}`).toEqual([]);
      }
    }
  });

  it("draws Latin Extended-A letters from a bundled face for every built-in identity", () => {
    const copy = [
      "Polski: Zażółć gęślą jaźń, Łódź",
      "Čeština: Příliš žluťoučký kůň úpěl ďábelské ódy",
      "Slovenčina: Ľúbostná báseň, ŕ, ĺ, ô",
      "Türkçe: Ağaç, şeker, ılık, İstanbul",
      "Română: Știință, țară, înțelegere",
      "Magyar: Árvíztűrő tükörfúrógép, ő",
      "Hrvatski: Đak, čaj, ćup",
      "Latviešu: Ģimene, ķirbis, ļoti, ņemt, ā ē ī ū",
      "Lietuvių: ąžuolas, ėjo, įėjimas, ųsai",
      "Malti: Ċ ġ ħ ż",
      "Esperanto: ĉ ĝ ĥ ĵ ŝ ŭ",
    ];
    for (const identity of BUILT_IN_FONT_IDENTITIES) {
      for (const text of copy) {
        expect(uncoveredBuiltInCharacters(identity, text), `${identity.family} ${identity.weight}: ${text}`).toEqual([]);
      }
    }
  });

  it("gives Studio Sans's Latin Extended, Cyrillic, and Greek faces the primary face's design and vertical metrics", async () => {
    const metrics = async (file: string) => {
      const font = create(await readFile(join(BUILT_IN_FONTS_DIRECTORY, file))) as Font;
      return { family: font.familyName, unitsPerEm: font.unitsPerEm, ascent: font.ascent, descent: font.descent, lineGap: font.lineGap };
    };
    const primary = await metrics("screenshot-studio-sans-regular-v1.ttf");
    for (const face of BUILT_IN_FONT_FACES.filter((candidate) => /^(?:latin-ext|cyrillic|greek)/.test(candidate.script ?? ""))) {
      expect(await metrics(face.file), face.file).toEqual(primary);
    }
  });

  it("keeps script faces off characters the primary faces draw", async () => {
    // Hyphens and combining marks stay with Inter Display, so LTR copy keeps its pixels.
    for (const codePoint of [0x2010, 0x2011, 0x0307, 0x0308]) {
      expect(builtInFontCovers({ family: "Screenshot Studio Display", weight: 800 }, codePoint)).toBe(true);
      expect(parseUnicodeRange(BUILT_IN_SCRIPT_UNICODE_RANGES.arabic).some(([start, end]) => codePoint >= start && codePoint <= end)).toBe(false);
      expect(parseUnicodeRange(BUILT_IN_SCRIPT_UNICODE_RANGES.hebrew).some(([start, end]) => codePoint >= start && codePoint <= end)).toBe(false);
    }
    // No script face's range meets a character its identity's primary file draws, so every glyph the
    // primary face painted before (all Latin text) still comes from the primary face. The Arabic
    // face's zero-width joiners are the documented exception: they paint nothing and shape Arabic.
    const zeroWidthJoiners = new Set([0x200c, 0x200d]);
    for (const face of BUILT_IN_FONT_FACES.filter((candidate) => candidate.script)) {
      const primary = BUILT_IN_FONT_FACES.find((candidate) => (
        !candidate.script && candidate.family === face.family && candidate.weight === face.weight
      ))!;
      const drawn = new Set((create(await readFile(join(BUILT_IN_FONTS_DIRECTORY, primary.file))) as Font).characterSet);
      const overlap = parseUnicodeRange(BUILT_IN_SCRIPT_UNICODE_RANGES[face.script!])
        .flatMap(([start, end]) => Array.from({ length: end - start + 1 }, (_, index) => start + index))
        .filter((codePoint) => drawn.has(codePoint) && !zeroWidthJoiners.has(codePoint));
      expect(overlap, `${face.file} over ${primary.file}`).toEqual([]);
    }
    // Inter Display draws Latin Extended, Cyrillic, and Greek itself, so only Studio Sans takes those faces.
    expect(BUILT_IN_FONT_FACES.filter((face) => /^(?:latin-ext|cyrillic|greek)/.test(face.script ?? ""))
      .map((face) => `${face.family} ${face.weight}`))
      .toEqual(Array(5).fill("Screenshot Studio Sans 400"));
  });

  it("reports CJK and other uncovered characters once each, ignoring whitespace and format marks", () => {
    expect(uncoveredBuiltInCharacters({ family: "Screenshot Studio Display", weight: 800 }, "今日の予定\n今日 ‍한국어"))
      .toEqual(["今", "日", "の", "予", "定", "한", "국", "어"]);
    expect(uncoveredBuiltInCharacters({ family: "Screenshot Studio Sans", weight: 400 }, "Привет 今日")).toEqual(["今", "日"]);
    expect(uncoveredBuiltInCharacters({ family: "Screenshot Studio Display", weight: 400 }, "Привіт, Ελλάδα")).toEqual([]);
    expect(uncoveredBuiltInCharacters({ family: "Inter", weight: 400 }, "今日")).toEqual([]);
  });
});
