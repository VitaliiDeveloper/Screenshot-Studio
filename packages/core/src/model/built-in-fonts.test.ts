// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import {
  BUILT_IN_SCRIPT_UNICODE_RANGES,
  DEFAULT_TEXT_FONT,
  isBuiltInFontIdentity,
  preferredAuthoringFont,
  type BuiltInFallbackScript,
} from "./built-in-fonts.js";

describe("built-in fonts", () => {
  it("keeps empty projects authorable with a renderer-owned identity", () => {
    expect(preferredAuthoringFont([])).toEqual(DEFAULT_TEXT_FONT);
    expect(isBuiltInFontIdentity(DEFAULT_TEXT_FONT)).toBe(true);
  });

  it("continues to prefer a project's selected custom font", () => {
    const custom = { family: "Project Sans", weight: 700 };

    expect(preferredAuthoringFont([custom])).toBe(custom);
    expect(isBuiltInFontIdentity(custom)).toBe(false);
  });
});

function codePoints(range: string): number[] {
  return range.split(",").flatMap((part) => {
    const [start, end = start] = part.trim().replace(/^U\+/, "").split("-").map((hex) => Number.parseInt(hex, 16));
    return Array.from({ length: end! - start! + 1 }, (_, offset) => start! + offset);
  });
}

const scripts = Object.keys(BUILT_IN_SCRIPT_UNICODE_RANGES) as BuiltInFallbackScript[];
const hex = (codePoint: number) => codePoint.toString(16).toUpperCase().padStart(4, "0");

describe("built-in script face ranges", () => {
  it("pin every script face's unicode-range", () => {
    expect(BUILT_IN_SCRIPT_UNICODE_RANGES).toEqual({
      arabic: "U+0600-06FF, U+0750-077F, U+0870-088E, U+0890-0891, U+0897-08E1, U+08E3-08FF, U+200C-200D, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC",
      hebrew: "U+0590-05FF, U+FB1D-FB4F",
      "latin-ext": "U+0100-0130, U+0132-0151, U+0154-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20B3, U+20B5-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF",
      cyrillic: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116",
      "cyrillic-ext": "U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F",
      greek: "U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF",
      "greek-ext": "U+1F00-1FFF",
      "greek-cyrillic": "U+0301, U+0370-052F, U+1C80-1C8A, U+1F00-1FFF, U+20B4, U+2116, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F",
    });
  });

  it("keep Latin letters out of every non-Latin script face, so a Latin grapheme cluster never draws from one", () => {
    for (const script of scripts.filter((candidate) => candidate !== "latin-ext")) {
      const latin = codePoints(BUILT_IN_SCRIPT_UNICODE_RANGES[script])
        .filter((codePoint) => /\p{Script=Latin}/u.test(String.fromCodePoint(codePoint)));
      expect(latin.map(hex), script).toEqual([]);
    }
  });

  it("take no combining mark Latin text uses except the Cyrillic stress accent and pneumata", () => {
    // A mark Latin can carry is one shared by every script (Inherited) or listing Latin among its
    // script extensions; NFD Latin (e + U+0301 for é) decomposes into such marks.
    const latinMark = (codePoint: number) => {
      const character = String.fromCodePoint(codePoint);
      return /\p{M}/u.test(character) && /\p{Script=Inherited}|\p{Script_Extensions=Latin}/u.test(character);
    };
    const marks = Object.fromEntries(scripts
      .filter((script) => script !== "arabic" && script !== "hebrew")
      .map((script) => [script, codePoints(BUILT_IN_SCRIPT_UNICODE_RANGES[script]).filter(latinMark).map(hex)]));

    expect(marks).toEqual({
      // U+0301 is the stress accent Cyrillic copy writes as а + U+0301 (no precomposed form exists);
      // U+0485-0486 are Church Slavonic pneumata inside the Cyrillic block. Neither reaches Latin
      // text: the browser shapes a base and its marks as one cluster from one face, and the previous
      // test keeps every Latin base out of these ranges, so e + U+0301 stays on the primary face.
      cyrillic: ["0301"],
      "cyrillic-ext": ["0485", "0486"],
      greek: [],
      "greek-ext": [],
      "greek-cyrillic": ["0301", "0485", "0486"],
      // Studio Sans's primary face has no combining macron, diaeresis, or vertical line below, so the
      // Latin Extended range drops them rather than count an NFD cluster split across two faces.
      "latin-ext": [],
    });
  });
});
