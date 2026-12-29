// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterEach, describe, expect, it } from "vitest";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { makeTempRoot, removeTempRoots } from "../packages/core/src/test-support/index.js";
import {
  commandCheckedPaths,
  documentedInvocations,
  invocationProblem,
  linkProblems,
  markdownAnchors,
  parseCommandFlagSpecs,
  relativeLinkTargets,
} from "./check-community.mjs";

const fence = "```";

const flagSource = `
export const LAUNCH_FLAG_SPEC: CommandFlagSpec = { value: ["port"], boolean: ["no-open", "app"] };

export const COMMAND_FLAG_SPECS = {
  init: { value: ["dir", "name"], boolean: [] },
  export: {
    value: ["project", "out", "locale"],
    boolean: [],
  },
  "store-key": { value: ["store", "credentials"], boolean: [] },
  a: { value: [], boolean: [] }, b: { value: [], boolean: [] },
  c: { value: [], boolean: [] },
  d: { value: [], boolean: [] },
  e: { value: [], boolean: [] },
  f: { value: [], boolean: [] },
  g: { value: [], boolean: [] },
  h: { value: [], boolean: [] },
} as const satisfies Record<string, CommandFlagSpec>;
`;

afterEach(removeTempRoots);

describe("parseCommandFlagSpecs", () => {
  it("reads single-line, multi-line, and quoted command entries", () => {
    const specs = parseCommandFlagSpecs(flagSource);
    expect([...specs.commands.get("export")!]).toEqual(["project", "out", "locale"]);
    expect([...specs.commands.get("store-key")!]).toEqual(["store", "credentials"]);
    expect([...specs.launch]).toEqual(["port", "no-open", "app"]);
  });

  it("fails loudly when the table cannot be found or looks truncated", () => {
    expect(() => parseCommandFlagSpecs("export const OTHER = {};")).toThrow(/COMMAND_FLAG_SPECS/);
    expect(() => parseCommandFlagSpecs(flagSource.replace(/^ {2}[a-h]:.*$/gm, ""))).toThrow(/Parsed only/);
  });

  it("parses the real CLI table, including commands added in later waves", async () => {
    const source = await readFile(join(import.meta.dirname, "../packages/cli/src/command-flags.ts"), "utf8");
    const specs = parseCommandFlagSpecs(source);
    expect(specs.commands.get("capture")).toContain("serial");
    expect(specs.commands.get("element")).toContain("screen-area");
    expect(specs.commands.get("mcp")).toContain("read-only");
    expect(specs.commands.get("publishing")).toContain("microsoft-store-id");
  });
});

describe("documentedInvocations", () => {
  it("collects fenced commands, continuations, chains, and inline spans, and skips comments", () => {
    const markdown = [
      "Run `screenshots check --render` first, not `screenshot`.",
      `${fence}bash`,
      "screenshots export   # write --nonsense PNGs",
      "cd app && ss-studio . --app",
      "screenshots upload --store apple \\",
      "  --key-id KEY",
      "npx @screenshot-studio/cli export --out ./x",
      "echo screenshots export --never",
      fence,
    ].join("\n");
    expect(documentedInvocations(markdown)).toEqual([
      "screenshots check --render",
      "screenshots export",
      "screenshots . --app",
      "screenshots upload --store apple    --key-id KEY",
      "screenshots export --out ./x",
    ]);
  });

  it("with the command names, also collects inline spans written relative to screenshots", () => {
    const commands = parseCommandFlagSpecs(flagSource).commands;
    const markdown = [
      "| Set a font | `export --out ./x` then `init [--dir <d>]` |",
      "Plain `export` and `npm install --global x` are not invocations.",
      `${fence}bash`,
      "export NODE_OPTIONS=--inspect",
      "export --out ./fenced",
      fence,
    ].join("\n");
    expect(documentedInvocations(markdown)).toEqual([]);
    expect(documentedInvocations(markdown, commands)).toEqual([
      "screenshots export --out ./x",
      "screenshots init [--dir <d>]",
    ]);
  });
});

describe("invocationProblem", () => {
  const specs = parseCommandFlagSpecs(flagSource);

  it("accepts known flags, placeholders, global flags, and arguments after --", () => {
    for (const invocation of [
      "screenshots export --out ./x --locale de",
      "screenshots store-key save --store <apple|google> --credentials <path>",
      "screenshots export [--locale <code>] --help",
      "screenshots <command> --help",
      "screenshots --version",
      "screenshots --port 4800 --no-open",
      "screenshots . --app",
      'screenshots init --dir x -- "--not-a-flag"',
      "screenshots export > out.txt --ignored",
    ]) {
      expect(invocationProblem(invocation, specs), invocation).toBeUndefined();
    }
  });

  it("names unknown commands and flags the parser would reject", () => {
    expect(invocationProblem("screenshots publish --json", specs)).toBe('unknown command "publish"');
    expect(invocationProblem("screenshots export --size 1x1", specs)).toBe('unknown option --size for "export"');
    expect(invocationProblem("screenshots . --dir x", specs)).toBe("unknown option --dir for the editor launch");
    expect(invocationProblem('screenshots init --name "A --b"', specs)).toBeUndefined();
  });

  it("checks each flag of a [--a|--b] alternative, also with a Markdown-escaped bar", () => {
    expect(invocationProblem("screenshots export [--out|--locale]", specs)).toBeUndefined();
    expect(invocationProblem(String.raw`screenshots export [--out\|--locale]`, specs)).toBeUndefined();
    expect(invocationProblem(String.raw`screenshots export [--out\|--size]`, specs)).toBe('unknown option --size for "export"');
  });
});

describe("commandCheckedPaths", () => {
  it("checks every docs page and the agent guide bundled with the CLI", async () => {
    const root = join(import.meta.dirname, "..");
    const paths = await commandCheckedPaths(root);
    const docs = (await readdir(join(root, "docs"))).filter((name) => name.endsWith(".md"));
    expect(docs.length).toBeGreaterThan(10);
    for (const name of docs) expect(paths).toContain(`docs/${name}`);
    expect(paths).toContain("packages/cli/src/project-agent-guide.md");
    expect(paths).toContain("packages/cli/README.md");
    expect(new Set(paths).size).toBe(paths.length);
  });
});

describe("markdown links", () => {
  it("builds GitHub heading anchors, numbering duplicates and ignoring fenced headings", () => {
    const anchors = markdownAnchors(
      ["# Saved store keys", "## In CI", "## In CI", "### `--json` and [links](x.md)", fence, "# Not a heading", fence, '<a id="manual"></a>'].join("\n"),
    );
    expect([...anchors]).toEqual(["saved-store-keys", "in-ci", "in-ci-1", "--json-and-links", "manual"]);
  });

  it("lists relative link and image targets outside code", () => {
    const markdown = [
      "[CLI](packages/cli/README.md#saved-store-keys) and [site](https://example.com) and `[x](no.md)`",
      '<img src="docs/a.png" alt="a"> ![b](docs/b.png) [top](#top)',
      '<source media="(max-width: 640px)" srcset="docs/mobile.webp">',
      fence,
      "[ignored](missing.md)",
      fence,
    ].join("\n");
    expect(relativeLinkTargets(markdown)).toEqual([
      "packages/cli/README.md#saved-store-keys",
      "docs/b.png",
      "#top",
      "docs/a.png",
      "docs/mobile.webp",
    ]);
  });

  it("reports missing files and missing heading anchors relative to the page", async () => {
    const root = await makeTempRoot("check-community-");
    await mkdir(join(root, "docs"));
    await writeFile(join(root, "docs", "guide.md"), "# Guide\n\n## Set up\n");
    const page = "# Guide\n[ok](guide.md#set-up) [self](#guide) [gone](missing.md) [bad](guide.md#nope) [up](../docs/guide.md)";
    await writeFile(join(root, "docs", "page.md"), page);
    expect(await linkProblems(root, "docs/page.md", page)).toEqual([
      "docs/page.md links a missing file: missing.md",
      "docs/page.md links a missing heading: guide.md#nope",
    ]);
  });
});
