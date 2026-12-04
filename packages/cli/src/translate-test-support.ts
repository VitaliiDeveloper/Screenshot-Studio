// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CheckIssue, CheckReport } from "./check-command.js";
import { formatCsv, parseCsv } from "./csv.js";
import { runTranslateCommand } from "./translate-commands.js";
import type { TranslateImportReport } from "./translate-import.js";

/** Shared fixtures for the `screenshots translate` tests. */

const roots: string[] = [];

/** Removes every fixture folder; call it in `afterEach`. */
export async function cleanupTranslateTests(): Promise<void> {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
}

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

/** An English base with a partly translated German clone and an Arabic clone whose second screen no longer pairs. */
export async function fixture() {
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

export const read = (path: string) => readFile(path, "utf8");

export async function exportFile(projectPath: string, out: string, flags: Record<string, string> = {}) {
  return runTranslateCommand(projectPath, ["export"], { locale: "de", out, ...flags });
}

export async function importFile(projectPath: string, path: string, flags: Record<string, string> = {}, measure?: () => Promise<CheckReport>) {
  const result = await runTranslateCommand(projectPath, ["import", path], { json: "true", ...flags }, measure ? { measure } : {});
  return { ...result, report: JSON.parse(result.output) as TranslateImportReport };
}

/** Fills translation cells of a translate-export CSV by row key. */
export async function fillCsv(path: string, translations: Record<string, string>) {
  const [header, ...rows] = parseCsv(await read(path));
  for (const row of rows) {
    const value = translations[`${row[0]}/${row[1]}`];
    if (value !== undefined) row[3] = value;
  }
  await writeFile(path, formatCsv([header!, ...rows]));
}

interface RawElement {
  id: string;
  content?: string;
  children?: RawElement[];
}

/** The persisted content of one text layer, read from the raw project JSON. */
export async function textOf(projectPath: string, screenId: string, elementId: string): Promise<string> {
  const project = JSON.parse(await read(projectPath)) as { layouts: { screens: { id: string; elements: RawElement[] }[] }[] };
  const found = project.layouts[0]!.screens.find((s) => s.id === screenId)!;
  const leaves = found.elements.flatMap((element) => element.children ?? [element]);
  return leaves.find((element) => element.id === elementId)!.content!;
}

export function checkReport(issues: Partial<CheckIssue>[], textMeasured = true): CheckReport {
  return {
    layoutId: "default", layoutName: "Default", textMeasured, strict: false, ok: issues.length === 0,
    counts: { blockers: issues.filter((issue) => issue.level === "blocker").length, warnings: 0 },
    issues: issues.map((issue) => ({
      id: "x", kind: "text-overflow", level: "warning", message: "Text overflows its layer box",
      layoutId: "default", screenId: null, size: null, locale: null, elementId: null, ...issue,
    } as CheckIssue)),
  };
}
