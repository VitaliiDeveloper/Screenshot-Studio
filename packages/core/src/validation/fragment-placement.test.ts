// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import {
  fragmentPlacementMessage,
  fragmentPlacementReasons,
  snapFragmentRange,
  type FragmentPlacementReason,
} from "./fragment-placement.js";

const color = "#FFD60A";

function reasonsFor(content: string, direction: "ltr" | "rtl", fragment: string, occurrence = 0) {
  let start = -1;
  for (let found = 0; found <= occurrence; found += 1) start = content.indexOf(fragment, start + 1);
  if (start < 0) throw new Error(`"${fragment}" is not in "${content}"`);
  return fragmentPlacementReasons(content, direction, [{ start, end: start + fragment.length, color }]);
}

// A blocked row is an edge whose canvas prefix width is not its visual position; a passing row is one
// the renderer places exactly.
const truthTable: Array<[string, "ltr" | "rtl", string, FragmentPlacementReason[]]> = [
  ["Track your sleep tonight", "ltr", "sleep", []],
  ["Unbelievably simple", "ltr", "believ", []],
  ["Hello, world.", "ltr", "world", []],
  ["Version 2.0 is here", "ltr", "2.0", []],
  ["Price $5 today", "ltr", "5", []],
  ["Go 🚀 now", "ltr", "🚀", []],
  ["Say مرحبا بالعالم to the world", "ltr", "مرحبا بالعالم", []],
  ["Say مرحبا بالعالم to the world", "ltr", "بالعالم", ["mixed-direction"]],
  ["Say مرحبا بالعالم 2024 to", "ltr", "مرحبا بالعالم 2024", []],
  ["Say مرحبا بالعالم 2024 to", "ltr", "2024", ["mixed-direction"]],
  ["Say שלום עולם now", "ltr", "שלום עולם", []],
  ["Say שלום עולם now", "ltr", "עולם", ["mixed-direction"]],
  ["השווה את iPhone 15 Pro לדגמים", "rtl", "iPhone 15 Pro", []],
  ["השווה את iPhone 15 Pro לדגמים", "rtl", "15 Pro", ["mixed-direction"]],
  ["השווה את iPhone 15 Pro לדגמים", "rtl", "iPhone", ["mixed-direction"]],
  ["השווה את iPhone 15 Pro לדגמים", "rtl", "Pro", ["mixed-direction"]],
  ["השווה בין דגמים ובחר", "rtl", "דגמים", []],
  ["חסוך 50% היום", "rtl", "50%", []],
  ["חסוך 50% היום", "rtl", "חסוך", []],
  ["חסוך 50% היום", "rtl", "0", ["mixed-direction"]],
  ["חסוך 50% היום", "rtl", "50", ["mixed-direction"]],
  ["רק $5 לחודש", "rtl", "$5", []],
  ["רק $5 לחודש", "rtl", "5", ["mixed-direction"]],
  ["פתוח 10:30 עד 18:00", "rtl", "10:30", []],
  ["פתוח 10:30 עד 18:00", "rtl", "עד", []],
  ["פתוח 10:30 עד 18:00", "rtl", "30", ["mixed-direction"]],
  ["נסה את iPhone. עכשיו", "rtl", "iPhone", []],
  ["נסה את iPhone, עכשיו", "rtl", "iPhone", []],
  ["נסה את iPhone.", "rtl", "iPhone", []],
  ["חסוך 15 20 היום", "rtl", "15", []],
  ["חסוך 15 20 היום", "rtl", "20", []],
  ["תתבע iOS 17 ו-Android", "rtl", "iOS 17", []],
  ["תתבע iOS 17 ו-Android", "rtl", "Android", []],
  ["تتبع نومك واستيقظ منتعشًا", "rtl", "نومك واستيقظ", []],
  ["تتبع نومك واستيقظ منتعشًا", "rtl", "منتعشًا", []],
  ["تتبع نومك واستيقظ منتعشًا", "rtl", "ستيق", ["joined-word"]],
  ["خصم ٥٠٪ اليوم", "rtl", "٥٠٪", []],
  ["خصم ٥٠٪ اليوم", "rtl", "٥٠", []],
  ["خصم ٥٠٪ اليوم", "rtl", "٠", ["mixed-direction"]],
  ["خصم 50% اليوم", "rtl", "50%", []],
  ["خصم 50% اليوم", "rtl", "50", []],
  ["خصم 50% اليوم", "rtl", "0", ["mixed-direction"]],
  ["اشترِ iPhone 15 الآن", "rtl", "iPhone 15", []],
  ["اشترِ iPhone 15 الآن", "rtl", "الآن", []],
  ["اشترِ iPhone 15 الآن", "rtl", "15", ["mixed-direction"]],
  ["وفر حتى 30% مع Pro.", "rtl", "Pro", []],
  ["وفر حتى 30% مع Pro.", "rtl", "30%", []],
];

describe("fragmentPlacementReasons", () => {
  it.each(truthTable)("%s (%s) [%s]", (content, direction, fragment, expected) => {
    expect(reasonsFor(content, direction, fragment)).toEqual(expected);
  });

  it("blocks an edge inside a grapheme cluster", () => {
    // "e" followed by a combining acute accent is one grapheme.
    expect(fragmentPlacementReasons("Cafe\u0301 open", "ltr", [{ start: 0, end: 4, color }])).toEqual(["grapheme"]);
    expect(fragmentPlacementReasons("Cafe\u0301 open", "ltr", [{ start: 0, end: 5, color }])).toEqual([]);
    expect(fragmentPlacementReasons("Go 👍🏽 now", "ltr", [{ start: 3, end: 5, color }])).toEqual(["grapheme"]);
  });

  it("treats combining marks and a joiner as part of a joined Arabic word", () => {
    const content = "تتبع منتعشًا";
    const start = content.indexOf("منت");
    expect(fragmentPlacementReasons(content, "rtl", [{ start, end: start + 3, color }])).toEqual(["joined-word"]);
    // The joiner belongs to the first letter's grapheme, so the edge after it is a grapheme boundary.
    expect(fragmentPlacementReasons("ب\u200Dت", "rtl", [{ start: 0, end: 2, color }])).toEqual(["joined-word"]);
  });

  it("treats the Arabic tatweel as a joining Arabic letter", () => {
    const kashida = "تتبع نـومك";
    expect(fragmentPlacementReasons(kashida, "rtl", [{ start: 5, end: 6, color }])).toEqual(["joined-word"]);
    expect(fragmentPlacementReasons(kashida, "rtl", [{ start: 5, end: kashida.length, color }])).toEqual([]);
    expect(reasonsFor(`Say ${kashida} now`, "ltr", kashida)).toEqual([]);
    expect(reasonsFor(`Say ${kashida} now`, "ltr", "ومك")).toEqual(["mixed-direction", "joined-word"]);
  });

  it("judges each paragraph on its own and ignores edges at line starts and ends", () => {
    const content = "Say مرحبا\nworld today";
    expect(fragmentPlacementReasons(content, "ltr", [{ start: content.indexOf("world"), end: content.length, color }]))
      .toEqual([]);
    expect(fragmentPlacementReasons(content, "ltr", [{ start: 4, end: 9, color }])).toEqual([]);
  });

  it("reports each reason once, in a fixed order", () => {
    const content = "שָׁלוֹם iPhone 15 Pro";
    const fragments = [
      { start: 1, end: 3, color },
      { start: content.indexOf("15"), end: content.indexOf("15") + 2, color },
      { start: content.indexOf("Pro"), end: content.indexOf("Pro") + 1, color },
    ];
    expect(fragmentPlacementReasons(content, "rtl", fragments)).toEqual(["grapheme", "mixed-direction"]);
    expect(fragmentPlacementMessage(["grapheme", "mixed-direction", "joined-word"])).toBe(
      "Highlight cannot be placed exactly: an edge splits a character; an edge falls inside text of the other writing direction; an edge splits a word whose letters join",
    );
  });
});

describe("snapFragmentRange", () => {
  const snapped = (content: string, direction: "ltr" | "rtl", selected: string, occurrence = 0) => {
    let start = -1;
    for (let found = 0; found <= occurrence; found += 1) start = content.indexOf(selected, start + 1);
    const range = snapFragmentRange(content, direction, { start, end: start + selected.length });
    return content.slice(range.start, range.end);
  };

  it.each([
    ["keeps a range the canvas places exactly", "Unbelievably simple", "ltr", "believ", "believ"],
    ["widens a partial joined Arabic word to the word", "تتبع كل جري", "rtl", "تب", "تتبع"],
    ["widens a word inside an opposite-direction run to the whole run", "Say مرحبا بالعالم to the world", "ltr", "بالعالم", "مرحبا بالعالم"],
    ["widens a Latin word inside right-to-left text to its run", "השווה את iPhone 15 Pro לדגמים", "rtl", "15", "iPhone 15 Pro"],
    ["widens a digit inside a number to the number", "חסוך 50% היום", "rtl", "0", "50%"],
  ] as const)("%s", (_name, content, direction, selected, expected) => {
    expect(snapped(content, direction, selected)).toBe(expected);
  });

  it("widens an edge inside a character, and keeps the text's ends and line breaks", () => {
    expect(snapFragmentRange("Go \u{1F680} now", "ltr", { start: 4, end: 5 })).toEqual({ start: 3, end: 5 });
    expect(snapFragmentRange("مرحبا", "rtl", { start: 0, end: 5 })).toEqual({ start: 0, end: 5 });
    expect(snapFragmentRange("Say مرحبا\nworld", "ltr", { start: 4, end: 9 })).toEqual({ start: 4, end: 9 });
  });
});
