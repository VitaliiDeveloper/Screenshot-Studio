// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { COMMAND_FLAG_SPECS, parseCommandFlags } from "./command-flags.js";
import { runCopyCommand } from "./copy-commands.js";
import { parseCsv, formatCsv } from "./csv.js";
import { runElementCommand } from "./element-commands.js";

afterEach(removeTempRoots);

const common = { rotation: 0, opacity: 1, locked: false, visible: true };
const text = (id: string, content: string, extra = {}) => ({
  id, type: "text", ...common, x: 40, y: 60, width: 500, height: 120, content,
  fontFamily: "Screenshot Studio Sans", size: 48, weight: 400, lineHeight: 1.2, letterSpacing: 0,
  align: "left", color: "#FFFFFF", ...extra,
});

function screen(id: string, locale: string, copy: [string, string], rtl = false) {
  const prefix = locale === "en" ? "" : `${locale}-`;
  return {
    id, name: id.split("-")[0], platform: "apple", device: "iphone", locale, direction: rtl ? "rtl" : "ltr",
    artboard: { width: 660, height: 1434 }, background: { type: "solid", color: "#111111" },
    elements: [
      text(`${prefix}title`, copy[0], rtl ? { x: 120, align: "right" } : {}),
      {
        id: `${prefix}badge`, type: "group", ...common, x: 10, y: 10, width: 200, height: 60,
        children: [text(`${prefix}badge-label`, copy[1], rtl ? { x: 8, align: "right" } : {})],
      },
      { id: `${prefix}mockup`, type: "device-frame", ...common, x: 0, y: 300, width: 300, height: 600, deviceType: "iphone", fit: "cover" },
    ],
  };
}

type TestScreen = ReturnType<typeof screen>;

function variantOf(root: TestScreen, id: string, locale: string, copy: [string, string]): TestScreen {
  return { ...screen(id, locale, copy), name: root.name, variantOf: root.id, storeTargetId: "6.9" } as TestScreen;
}

async function fixture(extraScreens: TestScreen[] = []) {
  const dir = await makeTempRoot("copy-command-");
  const projectPath = join(dir, "app-store-screenshots.json");
  await writeFile(projectPath, JSON.stringify({
    meta: { name: "Copy", schemaVersion: 1 }, fonts: [], preferredExportLayoutId: "default",
    layouts: [{
      id: "default", name: "Default", mode: "isolated",
      screens: [
        screen("hero", "en", ["Track every run", "4.9 stars"]),
        screen("more", "en", ["Share it", "Top rated"]),
        screen("hero-de", "de", ["Verfolge jeden Lauf", "4,9 Sterne"]),
        screen("more-de", "de", ["Teile es", "Bestbewertet"]),
        screen("hero-ar", "ar", ["تتبع كل جري", "٤٫٩ نجوم"], true),
        screen("more-ar", "ar", ["شاركه", "الأعلى تقييمًا"], true),
        ...extraScreens,
      ],
    }],
  }));
  return { dir, projectPath, copyPath: (name: string) => join(dir, name) };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test-only raw JSON edits
async function editProject(projectPath: string, edit: (project: any) => void) {
  const project = JSON.parse(await readFile(projectPath, "utf8"));
  edit(project);
  await writeFile(projectPath, JSON.stringify(project));
}

const read = (path: string) => readFile(path, "utf8");

async function exportCsv(projectPath: string, file: string, flags: Record<string, string> = {}) {
  await runCopyCommand(projectPath, ["export"], { out: file, ...flags });
  return parseCsv(await read(file));
}

describe("copy export", () => {
  it("lists every base-locale text layer, group children included, with each locale's current copy", async () => {
    const { projectPath, copyPath } = await fixture();
    const records = await exportCsv(projectPath, copyPath("copy.csv"));
    expect(records).toEqual([
      ["screen", "element", "source", "de", "ar", "markup"],
      ["hero", "title", "Track every run", "Verfolge jeden Lauf", "تتبع كل جري", "false"],
      ["hero", "badge-label", "4.9 stars", "4,9 Sterne", "٤٫٩ نجوم", "false"],
      ["more", "title", "Share it", "Teile es", "شاركه", "false"],
      ["more", "badge-label", "Top rated", "Bestbewertet", "الأعلى تقييمًا", "false"],
    ]);
  });

  it("narrows to the requested locales and reports JSON", async () => {
    const { projectPath, copyPath } = await fixture();
    const out = JSON.parse(await runCopyCommand(projectPath, ["export"], { out: copyPath("copy.json"), locale: "ar", json: "true" }));
    expect(out).toMatchObject({ layout: "default", base: "en", locales: ["ar"], rows: 4 });
    const table = JSON.parse(await read(copyPath("copy.json")));
    expect(table.rows[0]).toEqual({ screen: "hero", element: "title", source: "Track every run", markup: false, text: { ar: "تتبع كل جري" } });
  });

  it.each([
    [{ out: "copy.txt" }, /must end in .csv or .json/],
    [{ out: "copy.csv", locale: "en" }, /base locale/],
    [{ out: "copy.csv", locale: "fr" }, /Unknown locale "fr"/],
    [{}, /requires --out/],
  ] as Array<[Record<string, string>, RegExp]>)("rejects %j", async (flags, message) => {
    const { projectPath, dir } = await fixture();
    await expect(runCopyCommand(projectPath, ["export"], flags.out ? { ...flags, out: join(dir, flags.out) } : flags))
      .rejects.toThrow(message);
  });
});

describe("copy import", () => {
  it("matches the same changes made with element set, leaving RTL geometry alone", async () => {
    const via = await fixture();
    const direct = await fixture();
    const records = await exportCsv(via.projectPath, via.copyPath("copy.csv"));
    records[1]![3] = "Laufe weiter";
    records[2]![4] = "٥ نجوم";
    records[3]![4] = "";
    await writeFile(via.copyPath("copy.csv"), formatCsv(records));
    const arBefore = JSON.parse(await read(via.projectPath)).layouts[0].screens[4];

    await expect(runCopyCommand(via.projectPath, ["import", via.copyPath("copy.csv")], {}))
      .resolves.toBe("Written 2, skipped 0, unchanged 5");
    await runElementCommand(direct.projectPath, ["set", "hero-de", "de-title"], { json: JSON.stringify({ content: "Laufe weiter" }) });
    await runElementCommand(direct.projectPath, ["set", "hero-ar", "ar-badge-label"], { json: JSON.stringify({ content: "٥ نجوم" }) });

    const imported = JSON.parse(await read(via.projectPath));
    expect(imported).toEqual(JSON.parse(await read(direct.projectPath)));
    const arAfter = imported.layouts[0].screens[4];
    const withoutCopy = (value: unknown) => JSON.parse(JSON.stringify(value, (key, item) => key === "content" ? undefined : item));
    expect(withoutCopy(arAfter)).toEqual(withoutCopy(arBefore));
    expect(arAfter.elements[1].children[0]).toMatchObject({ content: "٥ نجوم", x: 8, align: "right" });
  });

  it("round-trips copy with commas, quotes, and newlines through CSV", async () => {
    const { projectPath, copyPath } = await fixture();
    const awkward = 'Hello, "world"\nsecond line,';
    await runElementCommand(projectPath, ["text", "hero", "title", awkward], {});
    const records = await exportCsv(projectPath, copyPath("copy.csv"));
    expect(records[1]![2]).toBe(awkward);
    records[1]![3] = 'Hallo, "Welt"\r\nzweite Zeile,';
    await writeFile(copyPath("copy.csv"), formatCsv(records));
    await runCopyCommand(projectPath, ["import", copyPath("copy.csv")], {});
    expect((JSON.parse(await read(projectPath))).layouts[0].screens[2].elements[0].content).toBe('Hallo, "Welt"\r\nzweite Zeile,');
  });

  it("carries an imported layer's highlights over the edit and keeps unchanged layers", async () => {
    const { projectPath, copyPath } = await fixture();
    const kept = [{ start: 0, end: 5, color: "#FFD60A" }];
    await editProject(projectPath, (project) => {
      project.layouts[0].screens[2].elements[0].fragments = [
        { start: 0, end: 8, color: "#FFD60A" },
        { start: 15, end: 19, color: "#FF5A5F" },
      ];
      project.layouts[0].screens[3].elements[0].fragments = kept;
    });
    const records = await exportCsv(projectPath, copyPath("copy.csv"));
    records[1]![3] = "Folge jedem Lauf";
    await writeFile(copyPath("copy.csv"), formatCsv(records));
    await runCopyCommand(projectPath, ["import", copyPath("copy.csv")], {});
    const screens = JSON.parse(await read(projectPath)).layouts[0].screens;
    expect(screens[2].elements[0]).toMatchObject({
      content: "Folge jedem Lauf",
      fragments: [{ start: 12, end: 16, color: "#FF5A5F" }],
    });
    expect(screens[3].elements[0].fragments).toEqual(kept);
  });

  it("skips rows whose base text or highlights changed since export, and --force writes them", async () => {
    const { projectPath, copyPath } = await fixture();
    const records = await exportCsv(projectPath, copyPath("copy.csv"));
    records[1]![3] = "Neu";
    records[3]![3] = "Auch neu";
    await writeFile(copyPath("copy.csv"), formatCsv(records));
    await runElementCommand(projectPath, ["text", "hero", "title", "Run further"], {});

    const skipped = await runCopyCommand(projectPath, ["import", copyPath("copy.csv")], {});
    expect(skipped).toBe([
      "Skipped hero/title [de]: base text or highlights changed since export (use --force to write anyway)",
      "Written 1, skipped 1, unchanged 6",
    ].join("\n"));
    let project = JSON.parse(await read(projectPath));
    expect(project.layouts[0].screens[2].elements[0].content).toBe("Verfolge jeden Lauf");
    expect(project.layouts[0].screens[3].elements[0].content).toBe("Auch neu");

    const forced = JSON.parse(await runCopyCommand(projectPath, ["import", copyPath("copy.csv")], { force: "true", json: "true" }));
    expect(forced).toEqual({ written: 1, skipped: 0, unchanged: 7, warnings: [] });
    project = JSON.parse(await read(projectPath));
    expect(project.layouts[0].screens[2].elements[0].content).toBe("Neu");
  });

  it("errors on an unknown row key and writes nothing", async () => {
    const { projectPath, copyPath } = await fixture();
    const records = await exportCsv(projectPath, copyPath("copy.csv"));
    records[1]![3] = "Valid edit";
    records.push(["hero", "no-such-layer", "x", "y", "", ""], ["hero-de", "title", "x", "y", "", ""]);
    await writeFile(copyPath("copy.csv"), formatCsv(records));
    const before = await read(projectPath);
    await expect(runCopyCommand(projectPath, ["import", copyPath("copy.csv")], {}))
      .rejects.toThrow("Unknown base-locale text layers (nothing written): hero/no-such-layer, hero-de/title");
    expect(await read(projectPath)).toBe(before);
  });

  it("rejects duplicate locale columns in JSON and CSV without writing", async () => {
    const { projectPath, copyPath } = await fixture();
    const before = await read(projectPath);
    await writeFile(copyPath("repeat.json"), JSON.stringify({
      locales: ["de", "de"],
      rows: [{ screen: "hero", element: "title", source: "Track every run", text: { de: "Neu" } }],
    }));
    await expect(runCopyCommand(projectPath, ["import", copyPath("repeat.json")], {})).rejects.toThrow(/repeats a locale/);
    await writeFile(copyPath("repeat.csv"), "screen,element,source,de,de\r\nhero,title,Track every run,Neu,Neu\r\n");
    await expect(runCopyCommand(projectPath, ["import", copyPath("repeat.csv")], {})).rejects.toThrow(/repeats a column/);
    expect(await read(projectPath)).toBe(before);
  });

  it("distinguishes screen and element IDs containing slashes while rejecting repeated rows", async () => {
    const { projectPath, copyPath } = await fixture();
    await editProject(projectPath, (project) => {
      const screens = project.layouts[0].screens;
      screens[0].id = "a/b";
      screens[0].elements[0].id = "c";
      screens[1].id = "a";
      screens[1].elements[0].id = "b/c";
    });
    const records = await exportCsv(projectPath, copyPath("copy.csv"), { locale: "de" });
    records[1]![3] = "Neu 1";
    records[3]![3] = "Neu 2";
    await writeFile(copyPath("copy.csv"), formatCsv(records));
    await expect(runCopyCommand(projectPath, ["import", copyPath("copy.csv")], {}))
      .resolves.toBe("Written 2, skipped 0, unchanged 2");
    const screens = JSON.parse(await read(projectPath)).layouts[0].screens;
    expect(screens[2].elements[0].content).toBe("Neu 1");
    expect(screens[3].elements[0].content).toBe("Neu 2");
    await writeFile(copyPath("copy.csv"), formatCsv([...records, records[1]!]));
    const before = await read(projectPath);
    await expect(runCopyCommand(projectPath, ["import", copyPath("copy.csv")], {})).rejects.toThrow(/repeats row a\/b\/c/);
    expect(await read(projectPath)).toBe(before);
  });

  it("rejects unknown or base locale columns and malformed rows", async () => {
    const { projectPath, copyPath } = await fixture();
    const run = async (content: string, name = "bad.csv") => {
      await writeFile(copyPath(name), content);
      return runCopyCommand(projectPath, ["import", copyPath(name)], {});
    };
    await expect(run("screen,element,source,fr\r\nhero,title,Track every run,Cours\r\n")).rejects.toThrow('Unknown locale column "fr"');
    await expect(run("screen,element,source,en\r\n")).rejects.toThrow("base locale");
    await expect(run("screen,element,de\r\n")).rejects.toThrow(/header must start with/);
    await expect(run("screen,element,source,de\r\nhero,title\r\n")).rejects.toThrow(/row 2 has 2 columns; expected 4/);
  });

  it("skips a locale whose layer structure diverged instead of guessing", async () => {
    const { projectPath, copyPath } = await fixture();
    const project = JSON.parse(await read(projectPath));
    project.layouts[0].screens[2].elements.shift();
    await writeFile(projectPath, JSON.stringify(project));
    const records = await exportCsv(projectPath, copyPath("copy.csv"));
    expect(records[1]![3]).toBe("");
    records[1]![3] = "Laufe";
    await writeFile(copyPath("copy.csv"), formatCsv(records));
    await expect(runCopyCommand(projectPath, ["import", copyPath("copy.csv")], {})).resolves.toBe([
      "Skipped hero/title [de]: no matching text layer in de (screen or layer structure differs)",
      "Written 0, skipped 1, unchanged 6",
    ].join("\n"));
  });

  it("round-trips the JSON format and keeps the file untouched when nothing changes", async () => {
    const { projectPath, copyPath } = await fixture();
    await runCopyCommand(projectPath, ["export"], { out: copyPath("copy.json") });
    const table = JSON.parse(await read(copyPath("copy.json")));
    table.rows[0].text.ar = "اجرِ أكثر";
    await writeFile(copyPath("copy.json"), JSON.stringify(table));
    const report = JSON.parse(await runCopyCommand(projectPath, ["import", copyPath("copy.json")], { json: "true" }));
    expect(report).toEqual({ written: 1, skipped: 0, unchanged: 7, warnings: [] });
    const written = await read(projectPath);
    await runCopyCommand(projectPath, ["import", copyPath("copy.json")], {});
    expect(await read(projectPath)).toBe(written);
  });

  it("shows usage for unknown subcommands and misplaced flags", async () => {
    const { projectPath } = await fixture();
    await expect(runCopyCommand(projectPath, ["wat"], {})).rejects.toThrow(/Usage: screenshots copy/);
    await expect(runCopyCommand(projectPath, ["import"], {})).rejects.toThrow(/Usage: screenshots copy/);
    await expect(runCopyCommand(projectPath, ["import", "x.csv"], { out: "y.csv" })).rejects.toThrow(/apply only to copy export/);
  });

  it("skips a target locale whose screens were reordered after export", async () => {
    const { projectPath, copyPath } = await fixture();
    const records = await exportCsv(projectPath, copyPath("copy.csv"));
    records[1]![3] = "Neu";
    records[3]![3] = "Auch neu";
    await writeFile(copyPath("copy.csv"), formatCsv(records));
    await editProject(projectPath, (project) => project.layouts[0].screens.splice(2, 2, project.layouts[0].screens[3], project.layouts[0].screens[2]));
    const before = await read(projectPath);
    const output = await runCopyCommand(projectPath, ["import", copyPath("copy.csv")], {});
    expect(output).toContain("Skipped hero/title [de]: no matching text layer in de");
    expect(output).toContain("Skipped more/title [de]: no matching text layer in de");
    expect(output.endsWith("Written 0, skipped 4, unchanged 4")).toBe(true);
    expect(await read(projectPath)).toBe(before);
  });

  it("does not pair a target locale after a base screen was inserted", async () => {
    const { projectPath, copyPath } = await fixture();
    const records = await exportCsv(projectPath, copyPath("copy.csv"));
    records[1]![3] = "Neu";
    await writeFile(copyPath("copy.csv"), formatCsv(records));
    await editProject(projectPath, (project) => project.layouts[0].screens.splice(1, 0, screen("mid", "en", ["Middle", "Mid badge"])));
    const before = await read(projectPath);
    const output = await runCopyCommand(projectPath, ["import", copyPath("copy.csv")], {});
    expect(output).toContain("Skipped hero/title [de]");
    expect(await read(projectPath)).toBe(before);
    const after = await exportCsv(projectPath, copyPath("after.csv"));
    expect(after.slice(1).map((record) => record.slice(3, 5))).toEqual(Array(6).fill(["", ""]));
  });

  it("pairs exact-size variants through their root, not their row position", async () => {
    const hero = screen("hero", "en", ["Track every run", "4.9 stars"]);
    const more = screen("more", "en", ["Share it", "Top rated"]);
    const { projectPath, copyPath } = await fixture([
      variantOf(hero, "hero-69", "en", ["Track every run", "4.9 stars"]),
      variantOf(more, "more-69", "en", ["Share it", "Top rated"]),
      variantOf(more, "more-69-de", "de", ["Teile es 6.9", "Bestbewertet 6.9"]),
      variantOf(hero, "hero-69-de", "de", ["Lauf 6.9", "Sterne 6.9"]),
    ]);
    await editProject(projectPath, (project) => {
      const screens = project.layouts[0].screens;
      screens.find((candidate: { id: string }) => candidate.id === "more-69-de").variantOf = "more-de";
      screens.find((candidate: { id: string }) => candidate.id === "hero-69-de").variantOf = "hero-de";
    });
    const records = await exportCsv(projectPath, copyPath("copy.csv"), { locale: "de" });
    const byKey = new Map(records.slice(1).map((record) => [`${record[0]}/${record[1]}`, record[3]]));
    expect(byKey.get("hero-69/title")).toBe("Lauf 6.9");
    expect(byKey.get("more-69/badge-label")).toBe("Bestbewertet 6.9");
  });

  it("skips locked layers and layers inside locked groups", async () => {
    const { projectPath, copyPath } = await fixture();
    const records = await exportCsv(projectPath, copyPath("copy.csv"), { locale: "de" });
    records[1]![3] = "Neu 1";
    records[3]![3] = "Neu 2";
    records[4]![3] = "Neu 3";
    await writeFile(copyPath("copy.csv"), formatCsv(records));
    await editProject(projectPath, (project) => {
      const screens = project.layouts[0].screens;
      screens[2].elements[0].locked = true;
      screens[3].elements[1].locked = true;
    });
    const output = await runCopyCommand(projectPath, ["import", copyPath("copy.csv")], {});
    expect(output).toBe([
      "Skipped hero/title [de]: layer is locked",
      "Skipped more/badge-label [de]: group is locked",
      "Written 1, skipped 2, unchanged 1",
    ].join("\n"));
  });

  it("refuses --out over the project document, its assets, or an existing file", async () => {
    const { dir, projectPath, copyPath } = await fixture();
    await mkdir(join(dir, "assets"));
    const before = await read(projectPath);
    await expect(runCopyCommand(projectPath, ["export"], { out: projectPath, force: "true" })).rejects.toThrow(/must not target the project document/);
    await expect(runCopyCommand(projectPath, ["export"], { out: join(dir, "assets", "copy.csv") })).rejects.toThrow(/project assets/);
    await expect(runCopyCommand(projectPath, ["export"], { out: join(dir, "other", "assets-less.csv"), locale: "ar" })).resolves.toContain("Exported 4");
    expect(await read(projectPath)).toBe(before);

    await runCopyCommand(projectPath, ["export"], { out: copyPath("copy.csv") });
    await expect(runCopyCommand(projectPath, ["export"], { out: copyPath("copy.csv") })).rejects.toThrow(/already exists; pass --force/);
    await expect(runCopyCommand(projectPath, ["export"], { out: copyPath("copy.csv"), force: "true" })).resolves.toContain("Exported");
  });

  it("writes a byte-order mark, skips all-empty records, and rejects an empty column name", async () => {
    const { projectPath, copyPath } = await fixture();
    await runCopyCommand(projectPath, ["export"], { out: copyPath("copy.csv") });
    expect((await read(copyPath("copy.csv"))).startsWith("\uFEFFscreen,element,source,de,ar")).toBe(true);
    await writeFile(copyPath("blank.csv"), "screen,element,source,de\r\nhero,title,Track every run,\r\n,,,\r\n");
    await expect(runCopyCommand(projectPath, ["import", copyPath("blank.csv")], {})).resolves.toBe("Written 0, skipped 0, unchanged 0");
    await writeFile(copyPath("empty-head.csv"), "screen,element,source,\r\n");
    await expect(runCopyCommand(projectPath, ["import", copyPath("empty-head.csv")], {})).rejects.toThrow(/empty column name/);
  });

  it("accepts its flags through the shared parser", () => {
    expect(parseCommandFlags(["import", "c.csv", "--force", "--json", "--layout", "default"], COMMAND_FLAG_SPECS.copy))
      .toEqual({ args: ["import", "c.csv"], flags: { force: "true", json: "true", layout: "default" } });
  });
});

describe("copy highlight markup", () => {
  const red = "#FF5A5F";
  const blue = "#0A84FF";
  const green = "#30D158";

  /** English "[Track] every [run]" in red and blue; German highlights "Lauf" in green; two layers hold literal brackets. */
  async function highlighted() {
    const setup = await fixture();
    await editProject(setup.projectPath, (project) => {
      const [hero, , heroDe, moreDe, heroAr] = project.layouts[0].screens;
      hero.elements[0].fragments = [{ start: 0, end: 5, color: red }, { start: 12, end: 15, color: blue }];
      heroDe.elements[0].fragments = [{ start: 15, end: 19, color: green }];
      heroAr.elements[0].content = "[جديد] تتبع";
      moreDe.elements[0].content = "[NEU] Teile es";
    });
    return setup;
  }

  const titles = async (projectPath: string) => {
    const screens = JSON.parse(await read(projectPath)).layouts[0].screens;
    return { de: screens[2].elements[0], ar: screens[4].elements[0], moreDe: screens[3].elements[0] };
  };

  async function importCells(projectPath: string, file: string, cells: Record<string, string>, flags: Record<string, string> = {}) {
    const records = parseCsv(await read(file));
    for (const [key, value] of Object.entries(cells)) {
      const [row, column] = key.split(":").map(Number) as [number, number];
      records[row]![column] = value;
    }
    await writeFile(file, formatCsv(records));
    return JSON.parse(await runCopyCommand(projectPath, ["import", file], { json: "true", ...flags }));
  }

  it("writes markup only in rows whose base layer has highlights, escaping literal brackets there", async () => {
    const { projectPath, copyPath } = await highlighted();
    const records = await exportCsv(projectPath, copyPath("copy.csv"));
    expect(records[0]).toEqual(["screen", "element", "source", "de", "ar", "markup"]);
    expect(records[1]).toEqual(["hero", "title", "[Track] every [run]", "Verfolge jeden [Lauf]", "\\[جديد\\] تتبع", "true"]);
    expect(records[3]).toEqual(["more", "title", "Share it", "[NEU] Teile es", "شاركه", "false"]);

    expect(await importCells(projectPath, copyPath("copy.csv"), {})).toEqual({ written: 0, skipped: 0, unchanged: 8, warnings: [] });
  });

  it("keeps a moved highlight on its word, in the target's own colours and then the base layer's", async () => {
    const { projectPath, copyPath } = await highlighted();
    await exportCsv(projectPath, copyPath("copy.csv"));
    const report = await importCells(projectPath, copyPath("copy.csv"), {
      "1:3": "[Lauf] und [Tempo] verfolgen",
      "1:4": "[جري] تتبع",
      "3:3": "[NEU] Teile es jetzt",
    });
    expect(report).toEqual({ written: 3, skipped: 0, unchanged: 5, warnings: [] });
    const { de, ar, moreDe } = await titles(projectPath);
    expect(de).toMatchObject({ content: "Lauf und Tempo verfolgen", fragments: [{ start: 0, end: 4, color: green }, { start: 9, end: 14, color: blue }] });
    expect(ar).toMatchObject({ content: "جري تتبع", fragments: [{ start: 0, end: 3, color: red }] });
    expect(moreDe.content).toBe("[NEU] Teile es jetzt");
    expect(moreDe).not.toHaveProperty("fragments");
  });

  it("skips a cell with broken markup, and a cell without brackets removes the highlights", async () => {
    const { projectPath, copyPath } = await highlighted();
    await exportCsv(projectPath, copyPath("copy.csv"));
    const report = await importCells(projectPath, copyPath("copy.csv"), {
      "1:3": "Verfolge [jeden Lauf",
      "1:4": "تتبع كل جري",
    });
    expect(report).toMatchObject({ written: 1, skipped: 1 });
    expect(report.warnings).toEqual([
      'Skipped hero/title [de]: invalid highlight markup: "[" at character 10 is never closed; write \\[ for a literal bracket',
    ]);
    const { de, ar } = await titles(projectPath);
    expect(de).toMatchObject({ content: "Verfolge jeden Lauf", fragments: [{ start: 15, end: 19, color: green }] });
    expect(ar.content).toBe("تتبع كل جري");
    expect(ar).not.toHaveProperty("fragments");
  });

  it("imports a file without the markup column, written before it existed, exactly as one with it", async () => {
    const outcomes = [];
    for (const keepMarker of [true, false]) {
      const { projectPath, copyPath } = await highlighted();
      const records = await exportCsv(projectPath, copyPath("copy.csv"));
      await writeFile(copyPath("copy.csv"), formatCsv(keepMarker ? records : records.map((record) => record.slice(0, 5))));
      const report = await importCells(projectPath, copyPath("copy.csv"), { "1:3": "[Lauf] verfolgen", "3:3": "[NEU] Teile es jetzt" });
      outcomes.push({ report, ...(await titles(projectPath)) });
    }
    expect(outcomes[0]).toMatchObject({
      report: { written: 2, skipped: 0, warnings: [] },
      de: { content: "Lauf verfolgen", fragments: [{ start: 0, end: 4, color: green }] },
      moreDe: { content: "[NEU] Teile es jetzt" },
    });
    expect(outcomes[1]).toEqual(outcomes[0]);
  });

  it("skips a row whose base layer only moved a highlight since export", async () => {
    const { projectPath, copyPath } = await highlighted();
    await exportCsv(projectPath, copyPath("copy.csv"));
    await editProject(projectPath, (project) => {
      project.layouts[0].screens[0].elements[0].fragments = [{ start: 6, end: 11, color: red }];
    });
    const report = await importCells(projectPath, copyPath("copy.csv"), { "1:3": "Verfolge [jeden] Lauf" });
    expect(report.warnings).toContain("Skipped hero/title [de]: base text or highlights changed since export (use --force to write anyway)");
    expect((await titles(projectPath)).de).toMatchObject({ content: "Verfolge jeden Lauf", fragments: [{ start: 15, end: 19, color: green }] });
  });

  it("treats a file exported under the other row rule as stale", async () => {
    const plain = await fixture();
    await exportCsv(plain.projectPath, plain.copyPath("copy.csv"));
    await editProject(plain.projectPath, (project) => {
      project.layouts[0].screens[0].elements[0].fragments = [{ start: 12, end: 15, color: red }];
    });
    expect((await importCells(plain.projectPath, plain.copyPath("copy.csv"), { "1:3": "Jeden [Lauf] verfolgen" })).warnings)
      .toEqual(["Skipped hero/title [de]: base text or highlights changed since export (use --force to write anyway)"]);

    const { projectPath, copyPath } = await highlighted();
    await exportCsv(projectPath, copyPath("copy.csv"));
    await editProject(projectPath, (project) => {
      delete project.layouts[0].screens[0].elements[0].fragments;
    });
    // The Arabic cell was escaped as markup, so it no longer equals its plain target either.
    expect((await importCells(projectPath, copyPath("copy.csv"), { "1:3": "Jeden [Lauf] verfolgen" })).warnings).toEqual([
      "Skipped hero/title [de]: base text or highlights changed since export (use --force to write anyway)",
      "Skipped hero/title [ar]: base text or highlights changed since export (use --force to write anyway)",
    ]);
    expect((await titles(projectPath)).de.content).toBe("Verfolge jeden Lauf");
  });
});
