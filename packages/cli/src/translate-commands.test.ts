// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckIssue, CheckReport } from "./check-command.js";
import { COMMAND_FLAG_SPECS, parseCommandFlags } from "./command-flags.js";
import { formatCsv, parseCsv } from "./csv.js";
import { runTranslateCommand } from "./translate-commands.js";
import type { TranslationFile } from "./translate-file.js";
import { boxLineCapacity, explicitLines, graphemeLength, lengthHint } from "./translate-fit.js";
import type { TranslateImportReport } from "./translate-import.js";
import { createTextMeasure } from "./translate-text-measure.js";

const mocks = vi.hoisted(() => ({
  collectCheckReport: vi.fn(),
  renderThroughEditor: vi.fn(),
}));
vi.mock("./check-command.js", () => ({ collectCheckReport: mocks.collectCheckReport }));
vi.mock("./render-through-editor.js", () => ({ renderThroughEditor: mocks.renderThroughEditor }));

const roots: string[] = [];
beforeEach(() => {
  mocks.collectCheckReport.mockReset();
  mocks.renderThroughEditor.mockReset();
});
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const common = { rotation: 0, opacity: 1, locked: false, visible: true };
// 120 / (48 × 1.2) = 2.08, so every text box below holds two lines.
const text = (id: string, content: string, extra = {}) => ({
  id, type: "text", ...common, x: 40, y: 60, width: 500, height: 120, content,
  fontFamily: "Screenshot Studio Sans", size: 48, weight: 400, lineHeight: 1.2, letterSpacing: 0,
  align: "left", color: "#FFFFFF", ...extra,
});

function screen(id: string, name: string, locale: string, copy: [string, string], options: { rtl?: boolean; lockTitle?: boolean } = {}) {
  const prefix = locale === "en" ? "" : `${locale}-`;
  return {
    id, name, platform: "apple", device: "iphone", locale, direction: options.rtl ? "rtl" : "ltr",
    artboard: { width: 660, height: 1434 }, background: { type: "solid", color: "#111111" },
    elements: [
      text(`${prefix}title`, copy[0], { name: "Headline", role: "heading", locked: options.lockTitle ?? false }),
      {
        id: `${prefix}badge`, type: "group", ...common, x: 10, y: 10, width: 200, height: 60,
        children: [text(`${prefix}badge-label`, copy[1])],
      },
      text(`${prefix}empty`, " "),
    ],
  };
}

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "translate-command-"));
  roots.push(dir);
  const projectPath = join(dir, "app-store-screenshots.json");
  await writeFile(projectPath, JSON.stringify({
    meta: { name: "Translate", schemaVersion: 1 }, fonts: [], preferredExportLayoutId: "default",
    layouts: [{
      id: "default", name: "Default", mode: "isolated",
      screens: [
        screen("hero", "Hero", "en", ["Track every run", "4.9 stars"]),
        screen("more", "More", "en", ["Share it", "Top rated"]),
        // A fresh clone: German still carries the English copy, except one finished string.
        screen("hero-de", "Hero", "de", ["Track every run", "4,9 Sterne"]),
        screen("more-de", "More", "de", ["Share it", "Top rated"], { lockTitle: true }),
        // Arabic was renamed after cloning, so its "More" screen no longer pairs.
        screen("hero-ar", "Hero", "ar", ["تتبع كل جري", "4.9 stars"], { rtl: true }),
        screen("more-ar", "Others", "ar", ["Share it", "Top rated"], { rtl: true }),
      ],
    }],
  }));
  return { dir, projectPath, file: (name: string) => join(dir, name) };
}

const read = (path: string) => readFile(path, "utf8");

async function exportFile(projectPath: string, out: string, flags: Record<string, string> = {}) {
  return runTranslateCommand(projectPath, ["export"], { locale: "de", out, ...flags });
}

async function importFile(projectPath: string, path: string, flags: Record<string, string> = {}, measure?: () => Promise<CheckReport>) {
  const result = await runTranslateCommand(projectPath, ["import", path], { json: "true", ...flags }, measure ? { measure } : {});
  return { ...result, report: JSON.parse(result.output) as TranslateImportReport };
}

/** Fills translation cells of a translate-export CSV by row key. */
async function fillCsv(path: string, translations: Record<string, string>) {
  const [header, ...rows] = parseCsv(await read(path));
  for (const row of rows) {
    const value = translations[`${row[0]}/${row[1]}`];
    if (value !== undefined) row[3] = value;
  }
  await writeFile(path, formatCsv([header!, ...rows]));
}

async function textOf(projectPath: string, screenId: string, elementId: string): Promise<string> {
  const project = JSON.parse(await read(projectPath));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test-only raw JSON walk
  const found = project.layouts[0].screens.find((s: any) => s.id === screenId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test-only raw JSON walk
  const leaves = found.elements.flatMap((element: any) => element.children ?? [element]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test-only raw JSON walk
  return leaves.find((element: any) => element.id === elementId).content;
}

function checkReport(issues: Partial<CheckIssue>[], textMeasured = true): CheckReport {
  return {
    layoutId: "default", layoutName: "Default", textMeasured, strict: false, ok: issues.length === 0,
    counts: { blockers: issues.filter((issue) => issue.level === "blocker").length, warnings: 0 },
    issues: issues.map((issue) => ({
      id: "x", kind: "text-overflow", level: "warning", message: "Text overflows its layer box",
      layoutId: "default", screenId: null, size: null, locale: null, elementId: null, ...issue,
    } as CheckIssue)),
  };
}

describe("translation helpers", () => {
  it("counts graphemes, hard lines, and box capacity the way the renderer lays lines out", () => {
    expect(graphemeLength("Café 👍🏽")).toBe(6);
    expect(explicitLines("a\r\nb\nc\rd")).toBe(4);
    expect(boxLineCapacity({ height: 120, size: 48, lineHeight: 1.2 })).toBe(2);
    expect(boxLineCapacity({ height: 115.2, size: 48, lineHeight: 1.2 })).toBe(2);
    expect(boxLineCapacity({ height: 40, size: 48, lineHeight: 1.2 })).toBe(0);
    expect(lengthHint(9)).toBe(13);
    expect(lengthHint(100)).toBe(130);
  });
});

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
      ["screen", "element", "source", "de", "status", "target_screen", "target_element", "screen_name", "slide", "size", "element_name", "role",
        "box_width", "box_height", "font_size", "line_height", "max_lines", "source_lines", "source_length", "length_hint"],
      ["hero", "title", "Track every run", "", "untranslated", "hero-de", "de-title", "Hero", "1", "apple/iphone", "Headline", "heading",
        "500", "120", "48", "1.2", "2", "1", "15", "20"],
      ["more", "badge-label", "Top rated", "", "untranslated", "more-de", "de-badge-label", "More", "2", "apple/iphone", "", "",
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

describe("translate import", () => {
  it("writes translations through the copy path, ignores context columns, and clears the job", async () => {
    const { projectPath, file } = await fixture();
    await exportFile(projectPath, file("de.csv"));
    await fillCsv(file("de.csv"), { "hero/title": "Jeden Lauf, \"genau\"", "more/badge-label": "Top bewertet" });
    const { report, exitCode } = await importFile(projectPath, file("de.csv"));
    expect(exitCode).toBe(0);
    expect(report).toMatchObject({ dryRun: false, layout: "default", locale: "de", written: 2, skipped: 0, unchanged: 0, measured: false, fit: [], ok: true });
    expect(await textOf(projectPath, "hero-de", "de-title")).toBe("Jeden Lauf, \"genau\"");
    expect(await textOf(projectPath, "more-de", "de-badge-label")).toBe("Top bewertet");
    expect((await runTranslateCommand(projectPath, ["status"], { locale: "de" })).output).toBe("de: 3/4 translated, 0 untranslated, 1 locked");
    // Re-importing the same file is a no-op that still reports fit.
    const again = await importFile(projectPath, file("de.csv"));
    expect(again.report).toMatchObject({ written: 0, unchanged: 2, ok: true });
  });

  it("dry-run reports without writing a byte", async () => {
    const { projectPath, file } = await fixture();
    await exportFile(projectPath, file("de.json"));
    const job = JSON.parse(await read(file("de.json"))) as TranslationFile;
    job.rows[0]!.translation = "Eins\nZwei\nDrei";
    await writeFile(file("de.json"), JSON.stringify(job));
    const before = await read(projectPath);
    const { report, exitCode, output } = await importFile(projectPath, file("de.json"), { "dry-run": "true" });
    expect(await read(projectPath)).toBe(before);
    expect(exitCode).toBe(1);
    expect(report).toMatchObject({ dryRun: true, written: 1, ok: false });
    expect(report.fit).toEqual([expect.objectContaining({
      kind: "line-limit", level: "error", screen: "hero", element: "title", targetScreen: "hero-de", targetElement: "de-title",
    })]);
    expect(output).toContain("but the box holds 2");
    const text = await runTranslateCommand(projectPath, ["import", file("de.json")], { "dry-run": "true" });
    expect(text.output).toContain("Dry run (nothing written): would write 1, skipped 0, unchanged 0");
    expect(text.output).toContain("screenshots element set hero-de de-title --json");
  });

  it("writes a translation that breaks the line limit but fails the run", async () => {
    const { projectPath, file } = await fixture();
    await exportFile(projectPath, file("de.csv"));
    await fillCsv(file("de.csv"), { "hero/title": "Eins\nZwei\nDrei" });
    const { report, exitCode } = await importFile(projectPath, file("de.csv"));
    expect(exitCode).toBe(1);
    expect(report.written).toBe(1);
    expect(await textOf(projectPath, "hero-de", "de-title")).toBe("Eins\nZwei\nDrei");
  });

  it("warns about long or padded translations, and --strict fails on warnings and skips", async () => {
    const { projectPath, file } = await fixture();
    await exportFile(projectPath, file("de.csv"));
    await fillCsv(file("de.csv"), { "hero/title": "Verfolge wirklich jeden einzelnen Lauf", "more/badge-label": "Top bewertet " });
    const { report, exitCode } = await importFile(projectPath, file("de.csv"));
    expect(exitCode).toBe(0);
    expect(report.fit.map((issue) => [issue.kind, issue.level, issue.targetElement])).toEqual([
      ["length-risk", "warning", "de-title"],
      ["whitespace", "warning", "de-badge-label"],
    ]);
    expect(report.fit[0]!.message).toMatch(/38 characters against a hint of 20/);
    const strict = await importFile(projectPath, file("de.csv"), { strict: "true" });
    expect(strict).toMatchObject({ exitCode: 1, report: { ok: false, written: 0, unchanged: 2 } });
  });

  it("keeps copy import's guards: stale sources skip, unknown rows write nothing, locked layers skip", async () => {
    const { projectPath, file } = await fixture();
    await writeFile(file("de.csv"), formatCsv([
      ["screen", "element", "source", "de"],
      ["hero", "title", "Old headline", "Alte Zeile"],
      ["more", "title", "Share it", "Teile es"],
    ]));
    const { report, exitCode } = await importFile(projectPath, file("de.csv"));
    expect(report).toMatchObject({ written: 0, skipped: 2, ok: true });
    expect(exitCode).toBe(0);
    expect(report.warnings).toEqual([
      "Skipped hero/title [de]: base text changed since export (use --force to write anyway)",
      "Skipped more/title [de]: layer is locked",
    ]);
    expect((await importFile(projectPath, file("de.csv"), { strict: "true" })).exitCode).toBe(1);
    expect((await importFile(projectPath, file("de.csv"), { force: "true" })).report.written).toBe(1);

    await writeFile(file("bad.csv"), formatCsv([["screen", "element", "source", "de"], ["nope", "title", "x", "y"]]));
    const before = await read(projectPath);
    await expect(importFile(projectPath, file("bad.csv"))).rejects.toThrow(/Unknown base-locale text layers \(nothing written\): nope\/title/);
    expect(await read(projectPath)).toBe(before);
  });

  it("rejects files that are not one-locale translation jobs", async () => {
    const { projectPath, file } = await fixture();
    const write = async (name: string, body: string) => { await writeFile(file(name), body); return file(name); };
    await expect(importFile(projectPath, await write("multi.csv", "screen,element,source,de,ar\r\n")))
      .rejects.toThrow(/unknown columns: ar.*copy import/);
    await expect(importFile(projectPath, await write("ctx.csv", "screen,element,source,status\r\n")))
      .rejects.toThrow(/column 4 must be the target locale/);
    await expect(importFile(projectPath, await write("short.csv", "screen,element,source\r\n")))
      .rejects.toThrow(/header must start with screen,element,source,<locale>/);
    await expect(importFile(projectPath, await write("base.csv", "screen,element,source,en\r\nhero,title,Track every run,x\r\n")))
      .rejects.toThrow(/base locale/);
    await expect(importFile(projectPath, await write("fr.csv", "screen,element,source,fr\r\n")))
      .rejects.toThrow(/Unknown locale "fr".*screenshots locale add fr --from en/);
    await expect(importFile(projectPath, await write("ragged.csv", "screen,element,source,de\r\nhero,title\r\n")))
      .rejects.toThrow(/row 2 has 2 columns; expected 4/);
    await expect(importFile(projectPath, await write("copy.json", JSON.stringify({ locales: ["de"], rows: [] }))))
      .rejects.toThrow(/needs "locale".*copy import/);
    await expect(importFile(projectPath, await write("v2.json", JSON.stringify({ format: "screenshot-studio-translation", version: 2, locale: "de", rows: [] }))))
      .rejects.toThrow(/Unsupported translation file version 2/);
    await expect(importFile(projectPath, await write("row.json", JSON.stringify({ locale: "de", rows: [{ screen: "hero" }] }))))
      .rejects.toThrow(/row 1 needs string/);
    await expect(importFile(projectPath, await write("broken.json", "{"))).rejects.toThrow(/not valid JSON/);
    await expect(importFile(projectPath, await write("x.txt", ""))).rejects.toThrow(/\.csv or \.json/);
  });

  it("--render reports measured overflow of imported layers and counts other overflows", async () => {
    const { projectPath, file } = await fixture();
    await exportFile(projectPath, file("de.csv"));
    await fillCsv(file("de.csv"), { "hero/title": "Verfolge jeden Lauf", "more/badge-label": "Top bewertet" });
    const measure = vi.fn(async () => checkReport([
      { screenId: "hero-de", elementId: "de-title", locale: "de" },
      { screenId: "hero-de", elementId: "de-badge-label", locale: "de" },
      { screenId: "hero-ar", elementId: "ar-title", locale: "ar" },
    ]));
    const { report, exitCode } = await importFile(projectPath, file("de.csv"), { render: "true" }, measure);
    expect(measure).toHaveBeenCalledWith("default");
    expect(exitCode).toBe(1);
    expect(report).toMatchObject({ written: 2, measured: true, otherOverflows: 1, ok: false });
    expect(report.fit).toEqual([expect.objectContaining({
      kind: "text-overflow", level: "error", screen: "hero", element: "title", targetScreen: "hero-de", targetElement: "de-title",
    })]);
    const text = await runTranslateCommand(projectPath, ["import", file("de.csv")], { render: "true" }, { measure });
    expect(text.output).toContain("Fit [de]: 1 error (measured with the renderer)");
    expect(text.output).toContain("1 other text layer in de also overflow");

    measure.mockResolvedValueOnce(checkReport([]));
    expect((await importFile(projectPath, file("de.csv"), { render: "true" }, measure))).toMatchObject({ exitCode: 0, report: { ok: true, measured: true } });
  });

  it("--render fails when text could not be measured, and refuses --dry-run or a missing renderer", async () => {
    const { projectPath, file } = await fixture();
    await exportFile(projectPath, file("de.csv"));
    const measure = async () => checkReport([{ kind: "unresolved-font", level: "blocker", message: "Font \"X\" 400 is not registered" }], false);
    const { report, exitCode } = await importFile(projectPath, file("de.csv"), { render: "true" }, measure);
    expect(exitCode).toBe(1);
    expect(report.measured).toBe(false);
    expect(report.fit[0]).toMatchObject({ kind: "not-measured", level: "error" });
    expect(report.fit[0]!.message).toContain("Font \"X\" 400 is not registered");
    await expect(importFile(projectPath, file("de.csv"), { render: "true", "dry-run": "true" }, measure)).rejects.toThrow(/without --dry-run/);
    await expect(importFile(projectPath, file("de.csv"), { render: "true" })).rejects.toThrow(/no renderer/);
  });

  it("--render reports a measurement failure after the write as not-measured, not as a failed import", async () => {
    const { projectPath, file } = await fixture();
    await exportFile(projectPath, file("de.csv"));
    await fillCsv(file("de.csv"), { "hero/title": "Verfolge jeden Lauf" });
    const measure = vi.fn(async (): Promise<CheckReport> => { throw new Error("The editor could not render this project"); });
    const { report, exitCode } = await importFile(projectPath, file("de.csv"), { render: "true" }, measure);
    expect(exitCode).toBe(1);
    expect(report).toMatchObject({ written: 1, measured: false, ok: false });
    expect(report.fit[0]).toMatchObject({ kind: "not-measured", level: "error", screen: null, element: null });
    expect(report.fit[0]!.message).toContain("The editor could not render this project");
    expect(await textOf(projectPath, "hero-de", "de-title")).toBe("Verfolge jeden Lauf");
  });

  it("--render readies the renderer before writing, so a setup failure leaves the project unchanged", async () => {
    const { projectPath, file } = await fixture();
    await exportFile(projectPath, file("de.csv"));
    await fillCsv(file("de.csv"), { "hero/title": "Verfolge jeden Lauf" });
    const before = await read(projectPath);
    const measure = vi.fn(async () => checkReport([]));
    const prepareMeasure = vi.fn(async (): Promise<void> => { throw new Error("Chromium is not installed"); });
    await expect(runTranslateCommand(projectPath, ["import", file("de.csv")], { render: "true" }, { measure, prepareMeasure }))
      .rejects.toThrow("Chromium is not installed");
    expect(await read(projectPath)).toBe(before);
    expect(measure).not.toHaveBeenCalled();

    // Without --render nothing needs a renderer, and with it setup runs once before measuring.
    prepareMeasure.mockReset().mockResolvedValue(undefined);
    await runTranslateCommand(projectPath, ["import", file("de.csv")], { "dry-run": "true" }, { measure, prepareMeasure });
    expect(prepareMeasure).not.toHaveBeenCalled();
    const result = await runTranslateCommand(projectPath, ["import", file("de.csv")], { render: "true" }, { measure, prepareMeasure });
    expect(result.exitCode).toBe(0);
    expect(prepareMeasure).toHaveBeenCalledOnce();
    expect(prepareMeasure.mock.invocationCallOrder[0]).toBeLessThan(measure.mock.invocationCallOrder[0]!);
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

describe("createTextMeasure", () => {
  it("routes the measurement through the editor's render inbox inside an editor run", async () => {
    mocks.renderThroughEditor.mockResolvedValue({ output: JSON.stringify(checkReport([])), exitCode: 0 });
    const prepareRender = vi.fn(async () => {});
    const { prepare, measure } = createTextMeasure({ projectPath: "/p/app-store-screenshots.json", storeSpecsPath: "/specs.json", inbox: "/inbox", prepareRender });
    await prepare();
    expect(await measure("default")).toMatchObject({ textMeasured: true, issues: [] });
    expect(mocks.renderThroughEditor).toHaveBeenCalledWith("check", { render: "true", json: "true", layout: "default" }, "/inbox");
    expect(prepareRender).not.toHaveBeenCalled();
    expect(mocks.collectCheckReport).not.toHaveBeenCalled();
  });

  it("surfaces an editor error instead of a parse failure", async () => {
    mocks.renderThroughEditor.mockResolvedValue({ output: "The editor could not render this project", exitCode: 2 });
    const { measure } = createTextMeasure({ projectPath: "/p", storeSpecsPath: "/s", inbox: "/inbox" });
    await expect(measure("default")).rejects.toThrow("The editor could not render this project");
    mocks.renderThroughEditor.mockResolvedValue({ output: "{\"ok\":true}", exitCode: 0 });
    await expect(measure("default")).rejects.toThrow(/unexpected check report/);
  });

  it("runs check --render with the CLI's own render host in a terminal", async () => {
    mocks.collectCheckReport.mockResolvedValue({ report: checkReport([]), notes: [] });
    const prepareRender = vi.fn(async () => {});
    const { prepare, measure } = createTextMeasure({ projectPath: "/p/app-store-screenshots.json", storeSpecsPath: "/specs.json", prepareRender });
    await prepare();
    expect(prepareRender).toHaveBeenCalledOnce();
    expect(mocks.collectCheckReport).not.toHaveBeenCalled();
    expect(await measure("main")).toMatchObject({ textMeasured: true });
    expect(prepareRender).toHaveBeenCalledOnce();
    expect(mocks.collectCheckReport).toHaveBeenCalledWith(
      { project: "/p/app-store-screenshots.json", layout: "main", render: "true" },
      "/specs.json",
    );
    expect(mocks.renderThroughEditor).not.toHaveBeenCalled();
  });
});
