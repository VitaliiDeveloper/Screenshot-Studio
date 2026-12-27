// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { writeFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempRoots } from "@screenshot-studio/core/test-support";
import { COMMAND_FLAG_SPECS, parseCommandFlags } from "./command-flags.js";
import { parseCsv } from "./csv.js";
import { runTranslateCommand } from "./translate-commands.js";
import type { TranslationFile } from "./translate-file.js";
import { exportFile, fixture, read } from "./translate-test-support.js";

afterEach(removeTempRoots);

describe("translate status", () => {
  it("counts translated, untranslated, unmatched, and locked layers per target locale", async () => {
    const { projectPath } = await fixture();
    const { output, exitCode } = await runTranslateCommand(projectPath, ["status"], {});
    expect(exitCode).toBe(0);
    expect(output).toBe([
      "de: 1/4 translated, 2 untranslated, 1 locked",
      "ar: 1/4 translated, 1 untranslated, 2 unmatched",
    ].join("\n"));
    const json = JSON.parse((await runTranslateCommand(projectPath, ["status"], { locale: "ar", json: "true" })).output);
    expect(json).toEqual({
      layout: "default",
      base: "en",
      locales: [{ locale: "ar", total: 4, translated: 1, untranslated: 1, unmatched: ["more/title", "more/badge-label"], locked: [] }],
    });
  });

  it("points an unknown locale at locale add and refuses the base locale", async () => {
    const { projectPath } = await fixture();
    await expect(runTranslateCommand(projectPath, ["status"], { locale: "fr" }))
      .rejects.toThrow(/Unknown locale "fr".*screenshots locale add fr --from en/);
    await expect(runTranslateCommand(projectPath, ["status"], { locale: "en" })).rejects.toThrow(/base locale/);
  });
});

describe("translate export", () => {
  it("writes only untranslated rows with fit context, empty translation cells, and a BOM", async () => {
    const { projectPath, file } = await fixture();
    const result = await exportFile(projectPath, file("de.csv"));
    expect(result.output).toBe(`Exported 2 untranslated text layers for de to ${file("de.csv")}`);
    const raw = await read(file("de.csv"));
    expect(raw.charCodeAt(0)).toBe(0xfeff);
    expect(raw.startsWith("screen", 1)).toBe(true);
    expect(parseCsv(raw)).toEqual([
      ["screen", "element", "source", "de", "markup", "status", "target_screen", "target_element", "screen_name", "slide", "size", "element_name", "role",
        "box_width", "box_height", "font_size", "line_height", "max_lines", "source_lines", "source_length", "length_hint"],
      ["hero", "title", "Track every run", "", "false", "untranslated", "hero-de", "de-title", "Hero", "1", "apple/iphone", "Headline", "heading",
        "500", "120", "48", "1.2", "2", "1", "15", "20"],
      ["more", "badge-label", "Top rated", "", "false", "untranslated", "more-de", "de-badge-label", "More", "2", "apple/iphone", "", "",
        "500", "120", "48", "1.2", "2", "1", "9", "13"],
    ]);
  });

  it("includes translated rows prefilled with --all and writes the JSON job format", async () => {
    const { projectPath, file } = await fixture();
    const result = await exportFile(projectPath, file("de.json"), { all: "true", json: "true" });
    expect(JSON.parse(result.output)).toEqual({ file: file("de.json"), layout: "default", base: "en", locale: "de", rows: 3 });
    const job = JSON.parse(await read(file("de.json"))) as TranslationFile;
    expect(job).toMatchObject({ format: "screenshot-studio-translation", version: 1, layout: "default", base: "en", locale: "de", direction: "ltr" });
    expect(job.rows.map((row) => [row.screen, row.element, row.status, row.translation])).toEqual([
      ["hero", "title", "untranslated", ""],
      ["hero", "badge-label", "translated", "4,9 Sterne"],
      ["more", "badge-label", "untranslated", ""],
    ]);
    expect(job.rows[0]!.context).toEqual({
      targetScreen: "hero-de", targetElement: "de-title", screenName: "Hero", slide: 1, size: "apple/iphone", elementName: "Headline", role: "heading",
      boxWidth: 500, boxHeight: 120, fontSize: 48, lineHeight: 1.2, maxLines: 2, sourceLines: 1, sourceLength: 15, lengthHint: 20,
    });
  });

  it("writes markup in the source and translation of a highlighted row and keeps fit context on visible text", async () => {
    const { projectPath, file } = await fixture();
    const raw = JSON.parse(await read(projectPath));
    raw.layouts[0].screens[0].elements[0].fragments = [{ start: 12, end: 15, color: "#FFD60A" }];
    Object.assign(raw.layouts[0].screens[2].elements[0], {
      content: "Verfolge jeden Lauf",
      fragments: [{ start: 15, end: 19, color: "#FFD60A" }],
    });
    raw.layouts[0].screens[1].elements[1].children[0].content = "[Top] rated";
    await writeFile(projectPath, JSON.stringify(raw));
    await exportFile(projectPath, file("de.json"), { all: "true" });
    const job = JSON.parse(await read(file("de.json"))) as TranslationFile;
    expect(job.rows.map((row) => [row.screen, row.element, row.source, row.markup, row.translation])).toEqual([
      ["hero", "title", "Track every [run]", true, "Verfolge jeden [Lauf]"],
      ["hero", "badge-label", "4.9 stars", false, "4,9 Sterne"],
      ["more", "badge-label", "[Top] rated", false, "Top rated"],
    ]);
    expect(job.rows[0]!.context).toMatchObject({ sourceLength: 15, lengthHint: 20 });

    await exportFile(projectPath, file("de.csv"), { all: "true" });
    expect(parseCsv(await read(file("de.csv"))).map((record) => record.slice(2, 5))).toEqual([
      ["source", "de", "markup"],
      ["Track every [run]", "Verfolge jeden [Lauf]", "true"],
      ["4.9 stars", "4,9 Sterne", "false"],
      ["[Top] rated", "Top rated", "false"],
    ]);
  });

  it("requires exactly one target locale and an output file, and refuses unsafe targets", async () => {
    const { projectPath, file } = await fixture();
    await expect(runTranslateCommand(projectPath, ["export"], { out: file("x.csv") })).rejects.toThrow(/one --locale/);
    await expect(runTranslateCommand(projectPath, ["export"], { locale: "de,ar", out: file("x.csv") })).rejects.toThrow(/one --locale/);
    await expect(runTranslateCommand(projectPath, ["export"], { locale: "de" })).rejects.toThrow(/requires --out/);
    await expect(exportFile(projectPath, file("x.txt"))).rejects.toThrow(/\.csv or \.json/);
    await expect(exportFile(projectPath, projectPath)).rejects.toThrow(/must not target the project document/);
    await expect(exportFile(projectPath, file("assets/de.csv"))).rejects.toThrow(/must not target/);
    await writeFile(file("taken.csv"), "keep");
    await expect(exportFile(projectPath, file("taken.csv"))).rejects.toThrow(/already exists; pass --force/);
    expect(await read(file("taken.csv"))).toBe("keep");
    await exportFile(projectPath, file("taken.csv"), { force: "true" });
    expect(await read(file("taken.csv"))).toContain("screen,element,source,de");
  });
});

describe("translate command surface", () => {
  it("shows usage and rejects flags outside their subcommand", async () => {
    const { projectPath, file } = await fixture();
    await expect(runTranslateCommand(projectPath, [], {})).rejects.toThrow(/Usage: screenshots translate/);
    await expect(runTranslateCommand(projectPath, ["import"], {})).rejects.toThrow(/Usage: screenshots translate/);
    await expect(runTranslateCommand(projectPath, ["import", "a.csv"], { out: "b.csv" })).rejects.toThrow(/--out applies only to translate export/);
    await expect(runTranslateCommand(projectPath, ["export"], { locale: "de", out: file("a.csv"), render: "true" }))
      .rejects.toThrow(/--render applies only to translate import/);
    await expect(runTranslateCommand(projectPath, ["status", "extra"], {})).rejects.toThrow(/Unexpected argument "extra"/);
    await expect(runTranslateCommand(projectPath, ["import", "a.csv", "b.csv"], {})).rejects.toThrow(/Unexpected argument "b.csv"/);
  });

  it("accepts its flags through the shared parser", () => {
    expect(parseCommandFlags(
      ["import", "de.csv", "--dry-run", "--render", "--strict", "--force", "--json", "--layout", "default"],
      COMMAND_FLAG_SPECS.translate,
    )).toEqual({
      args: ["import", "de.csv"],
      flags: { "dry-run": "true", render: "true", strict: "true", force: "true", json: "true", layout: "default" },
    });
    expect(parseCommandFlags(["export", "--locale", "de", "--out", "de.csv", "--all"], COMMAND_FLAG_SPECS.translate).flags)
      .toEqual({ locale: "de", out: "de.csv", all: "true" });
  });
});
