// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { writeFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { removeTempRoots } from "@screenshot-studio/core/test-support";
import type { CheckReport } from "./check-command.js";
import { formatCsv, parseCsv } from "./csv.js";
import { runCopyCommand } from "./copy-commands.js";
import { runLocaleCommand } from "./locale-commands.js";
import { runTranslateCommand } from "./translate-commands.js";
import type { TranslationFile } from "./translate-file.js";
import { checkReport, exportFile, fillCsv, fixture, importFile, read, textOf } from "./translate-test-support.js";

afterEach(removeTempRoots);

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

  it("exports and imports text from a cloned standalone exact-size screen", async () => {
    const { projectPath, file } = await fixture();
    const raw = JSON.parse(await read(projectPath));
    const [hero] = raw.layouts[0].screens;
    Object.assign(hero, { platform: "android", device: "phone", storeTargetId: "play-feature-graphic", artboard: { width: 1024, height: 500 } });
    raw.layouts[0].screens = [hero];
    await writeFile(projectPath, JSON.stringify(raw));
    await runLocaleCommand(projectPath, ["add", "de"], { from: "en" });
    await runCopyCommand(projectPath, ["export"], { out: file("copy.csv") });
    expect(parseCsv(await read(file("copy.csv")))[1]).toEqual(["hero", "title", "Track every run", "Track every run", "false"]);
    await exportFile(projectPath, file("de.csv"), { all: "true" });
    expect(parseCsv(await read(file("de.csv"))).slice(1).map((row) => row.slice(0, 3))).toEqual([
      ["hero", "title", "Track every run"], ["hero", "badge-label", "4.9 stars"],
    ]);
    await fillCsv(file("de.csv"), { "hero/title": "Jeden Lauf" });
    expect((await importFile(projectPath, file("de.csv"))).report).toMatchObject({ written: 1, skipped: 0 });
    expect(JSON.parse(await read(projectPath)).layouts[0].screens[1].elements[0].content).toBe("Jeden Lauf");
  });

  it.each(["status", "markup", "screen", "element", "source", "target_screen", "length_hint"])("round-trips CSV for locale %s even when the code is also a column name", async (locale) => {
    const { projectPath, file } = await fixture();
    await runLocaleCommand(projectPath, ["add", locale], { from: "en" });
    await exportFile(projectPath, file("locale.csv"), { locale });
    expect(parseCsv(await read(file("locale.csv")))[0]![3]).toBe(locale);
    await fillCsv(file("locale.csv"), { "hero/title": "New title" });
    expect((await importFile(projectPath, file("locale.csv"))).report).toMatchObject({ locale, written: 1, skipped: 0 });
    const target = JSON.parse(await read(projectPath)).layouts[0].screens.find((screen: { locale: string }) => screen.locale === locale);
    expect(target.elements[0].content).toBe("New title");
  });

  it("carries highlights over each imported edit and drops the ones a rewrite cuts through", async () => {
    const { projectPath, file } = await fixture();
    const yellow = "#FFD60A";
    const raw = JSON.parse(await read(projectPath));
    raw.layouts[0].screens[2].elements[0].fragments = [{ start: 6, end: 11, color: yellow }, { start: 12, end: 15, color: yellow }];
    raw.layouts[0].screens[3].elements[1].children[0].fragments = [{ start: 0, end: 3, color: yellow }];
    await writeFile(projectPath, JSON.stringify(raw));
    await exportFile(projectPath, file("de.csv"));
    await fillCsv(file("de.csv"), { "hero/title": "Jeden Lauf tracken", "more/badge-label": "Top bewertet" });
    expect((await importFile(projectPath, file("de.csv"))).report).toMatchObject({ written: 2, ok: true });

    const screens = JSON.parse(await read(projectPath)).layouts[0].screens;
    expect(screens[2].elements[0]).toMatchObject({ content: "Jeden Lauf tracken" });
    expect(screens[2].elements[0]).not.toHaveProperty("fragments");
    expect(screens[3].elements[1].children[0]).toMatchObject({ content: "Top bewertet", fragments: [{ start: 0, end: 3, color: yellow }] });
  });

  it("reads markup rows into highlights and checks their fit on the visible text", async () => {
    const { projectPath, file } = await fixture();
    const yellow = "#FFD60A";
    const raw = JSON.parse(await read(projectPath));
    raw.layouts[0].screens[0].elements[0].fragments = [{ start: 12, end: 15, color: yellow }];
    raw.layouts[0].screens[2].elements[0].fragments = [{ start: 12, end: 15, color: yellow }];
    await writeFile(projectPath, JSON.stringify(raw));
    await exportFile(projectPath, file("de.csv"));

    await fillCsv(file("de.csv"), { "hero/title": "Eins\n[Zwei]\nDrei" });
    const tooTall = await importFile(projectPath, file("de.csv"), { "dry-run": "true" });
    expect(tooTall.report.fit).toEqual([expect.objectContaining({ kind: "line-limit", screen: "hero", element: "title" })]);

    // 22 characters with brackets, 20 without: exactly the hint, so no length warning.
    await fillCsv(file("de.csv"), { "hero/title": "Jeden [Lauf] verfolgen" });
    expect((await importFile(projectPath, file("de.csv"))).report).toMatchObject({ written: 1, fit: [], ok: true });
    const title = JSON.parse(await read(projectPath)).layouts[0].screens[2].elements[0];
    expect(title).toMatchObject({ content: "Jeden Lauf verfolgen", fragments: [{ start: 6, end: 10, color: yellow }] });
    expect((await importFile(projectPath, file("de.csv"))).report).toMatchObject({ written: 0, unchanged: 1 });

    await fillCsv(file("de.csv"), { "hero/title": "Jeden [Lauf] und jeden Tag verfolgen" });
    expect((await importFile(projectPath, file("de.csv"))).report.fit).toEqual([
      expect.objectContaining({ kind: "length-risk", message: expect.stringContaining("34 characters against a hint of 20 (source 15)") }),
    ]);
  });

  it("imports a file without the markup column, written before it existed, exactly as one with it", async () => {
    const results = [];
    for (const keepMarker of [true, false]) {
      const { projectPath, file } = await fixture();
      const raw = JSON.parse(await read(projectPath));
      raw.layouts[0].screens[0].elements[0].fragments = [{ start: 12, end: 15, color: "#FFD60A" }];
      await writeFile(projectPath, JSON.stringify(raw));
      await exportFile(projectPath, file("de.csv"));
      const records = parseCsv(await read(file("de.csv")));
      expect(records[0]![4]).toBe("markup");
      await writeFile(file("de.csv"), formatCsv(keepMarker ? records : records.map((record) => record.filter((_, column) => column !== 4))));
      await fillCsv(file("de.csv"), { "hero/title": "Jeden [Lauf] verfolgen", "more/badge-label": "[Top] bewertet" });
      const { report } = await importFile(projectPath, file("de.csv"));
      const screens = JSON.parse(await read(projectPath)).layouts[0].screens;
      results.push({ report, title: screens[2].elements[0], badge: screens[3].elements[1].children[0] });
    }
    expect(results[0]).toMatchObject({
      report: { written: 2, skipped: 0, ok: true },
      title: { content: "Jeden Lauf verfolgen", fragments: [{ start: 6, end: 10, color: "#FFD60A" }] },
      badge: { content: "[Top] bewertet" },
    });
    expect(results[1]).toEqual(results[0]);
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
      "Skipped hero/title [de]: base text or highlights changed since export (use --force to write anyway)",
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
    await expect(importFile(projectPath, await write("empty-locale.csv", "screen,element,source,\r\n")))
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

  it("matches measured fit issues to exact screen and layer IDs containing slashes", async () => {
    const { projectPath, file } = await fixture();
    const raw = JSON.parse(await read(projectPath));
    const screens = raw.layouts[0].screens;
    screens[2].id = "a/b";
    screens[2].elements[0].id = "c";
    screens[3].id = "a";
    screens[3].elements[1].children[0].id = "b/c";
    await writeFile(projectPath, JSON.stringify(raw));
    await exportFile(projectPath, file("de.csv"));
    await fillCsv(file("de.csv"), { "hero/title": "Jeden Lauf", "more/badge-label": "Top bewertet" });
    const measure = async () => checkReport([
      { screenId: "a/b", elementId: "c", locale: "de" },
      { screenId: "a", elementId: "b/c", locale: "de" },
    ]);
    const { report } = await importFile(projectPath, file("de.csv"), { render: "true" }, measure);
    expect(report.fit).toEqual([
      expect.objectContaining({ screen: "hero", element: "title", targetScreen: "a/b", targetElement: "c" }),
      expect.objectContaining({ screen: "more", element: "badge-label", targetScreen: "a", targetElement: "b/c" }),
    ]);
    expect(report.otherOverflows).toBe(0);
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
