// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import { fragmentPlacementMessage, fragmentPlacementReasons, type FragmentPlacementReason } from "./fragment-placement.js";

const color = "#FFD60A";

function reasonsFor(content: string, direction: "ltr" | "rtl", fragment: string, occurrence = 0) {
  let start = -1;
  for (let found = 0; found <= occurrence; found += 1) start = content.indexOf(fragment, start + 1);
  if (start < 0) throw new Error(`"${fragment}" is not in "${content}"`);
  return fragmentPlacementReasons(content, direction, [{ start, end: start + fragment.length, color }]);
}

// Every row was compared with the browser's own layout of the line. A blocked row is one the canvas
// prefix width misplaces by more than a couple of pixels; a passing row is placed exactly.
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
