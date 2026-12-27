// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { FONT_WEIGHT_MAX, FONT_WEIGHT_MIN } from "@screenshot-studio/core/model";
import { runAssetCommand } from "./asset-commands.js";
import { runCopyCommand } from "./copy-commands.js";
import { runFontCommand, type FontCommandDependencies } from "./font-commands.js";
import { resolveProjectOutput, resolveReadableFile, type FileAccessPolicy } from "./mcp-file-access.js";
import { cliFlags, jsonResult, layoutArg, READ_ONLY, type McpToolContext, type ToolExtra } from "./mcp-tool-support.js";
import { runTranslateCommand, type TranslateCommandDependencies } from "./translate-commands.js";

/**
 * Tools that read or write a file beside the project document: asset and font import, and the copy
 * and translation exchange files. Each resolves its path through the MCP file policy (project folder
 * plus the client's roots for reads, project-relative paths for writes) and then calls the CLI runner
 * of the same command, which adds its own validation, lock, and safe publication.
 */

export interface McpFileToolOptions {
  /** The read and write fences for one call. */
  fileAccess(args: { project?: string }, extra: ToolExtra): Promise<FileAccessPolicy>;
  /** Renderer access for `import_translation` with `render`, through the same check as `check_project`. */
  translateDependencies(args: { project?: string }, extra: ToolExtra): TranslateCommandDependencies;
  font?: FontCommandDependencies;
}

const EDIT: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const IDEMPOTENT_EDIT: ToolAnnotations = { ...EDIT, idempotentHint: true };

const readablePath = (what: string) => z.string().min(1)
  .describe(`${what}: absolute, or relative to the project folder. It must be inside the project folder or a root the client shared (MCP roots).`);
const outputPath = (example: string) => z.string().min(1)
  .describe(`Project-relative file to write, with forward slashes, such as ${example}. Must end in .csv or .json.`);
const weight = z.number().int().min(FONT_WEIGHT_MIN).max(FONT_WEIGHT_MAX).optional().describe("Font weight; defaults to 400.");
const localeCode = z.string().min(1).regex(/^[^,]+$/u, "One locale code, without commas");
const force = z.boolean().optional();

/** The one tool here that never writes, so it is also on a read-only server. */
export function registerMcpFileReadTools(context: McpToolContext): void {
  const { register } = context;
  const projectPath = (args: { project?: string }) => context.projectPath(args);

  register("translation_status", {
    title: "Translation status",
    description: "Count translated, untranslated, unmatched, and locked text layers per target locale, like `translate status --json`.",
    annotations: READ_ONLY,
  }, {
    locales: z.array(localeCode).min(1).optional().describe("Target locales; defaults to every non-base locale."),
    layout: layoutArg,
  }, async (args) => {
    const { output } = await runTranslateCommand(projectPath(args), ["status"], cliFlags({
      locale: args.locales?.join(","), layout: args.layout, json: true,
    }));
    return jsonResult(JSON.parse(output));
  });
}

/** Tools that write; not registered on a read-only server. */
export function registerMcpFileEditTools(context: McpToolContext, options: McpFileToolOptions): void {
  const { register } = context;
  const projectPath = (args: { project?: string }) => context.projectPath(args);

  register("import_asset", {
    title: "Import image asset",
    description: "Copy a PNG, JPEG, WebP, or SVG image (25 MB at most) into the project's assets/imported/ folder, like `asset import`, and report its project-relative path, ready for an element's or background's assetUrl. An SVG is rasterized to PNG. Hidden, credential-like, and store key paths are refused.",
    annotations: EDIT,
  }, {
    source: readablePath("Image file"),
    width: z.number().int().min(1).optional().describe("SVG only: width in pixels to rasterize at."),
  }, async (args, extra) => {
    const file = await resolveReadableFile(await options.fileAccess(args, extra), args.source, "Image source");
    return runAssetCommand(projectPath(args), ["import", file], cliFlags({ width: args.width }));
  });

  register("add_font_file", {
    title: "Add font file",
    description: "Register a TTF, OTF, WOFF, or WOFF2 font file as a project font under assets/fonts/, like `font add <file> --family`. Returns the project's fonts.",
    annotations: EDIT,
  }, {
    file: readablePath("Font file"),
    family: z.string().min(1).describe("Family name text elements use, such as Inter."),
    weight,
  }, async (args, extra) => {
    const file = await resolveReadableFile(await options.fileAccess(args, extra), args.file, "Font file");
    return runFontCommand(projectPath(args), ["add", file], cliFlags({ family: args.family, weight: args.weight }), options.font);
  });

  register("add_google_font", {
    title: "Add Google font",
    description: "Download one weight of a Google Fonts family into assets/fonts/ and register it, like `font add --google`. The only tool that uses the network; exports then use the local copy.",
    annotations: { ...EDIT, openWorldHint: true },
  }, {
    family: z.string().min(1).describe("Google Fonts family, such as Inter or Noto Sans JP."),
    weight,
  }, async (args) => (
    runFontCommand(projectPath(args), ["add"], cliFlags({ google: args.family, weight: args.weight }), options.font)
  ));

  register("apply_font", {
    title: "Apply font to locale",
    description: "Set every text layer of a locale that still uses a built-in font to a registered family, at the closest registered weights, like `font apply --locale`.",
    annotations: IDEMPOTENT_EDIT,
  }, {
    family: z.string().min(1).describe("A registered family (inspect_project lists fonts)."),
    locale: z.string().min(1),
  }, async (args) => (
    runFontCommand(projectPath(args), ["apply", args.family], cliFlags({ locale: args.locale }), options.font)
  ));

  register("export_copy", {
    title: "Export copy",
    description: "Write a layout's text as a copy table (one row per base-locale text layer, one column per locale) to a project-relative CSV or JSON file, like `copy export`. Rows whose base-locale layer has highlights carry them as bracket markup, as in \"Track every [run]\", and are marked markup: true; rows marked false are plain text, with literal brackets. Edit it and pass it to import_copy.",
    annotations: EDIT,
  }, {
    out: outputPath("copy/copy.csv"),
    locales: z.array(localeCode).min(1).optional().describe("Locale columns; defaults to every locale."),
    force: force.describe("Replace an existing file."),
    layout: layoutArg,
  }, async (args, extra) => {
    const out = await resolveProjectOutput(await options.fileAccess(args, extra), args.out, "Copy file");
    const output = await runCopyCommand(projectPath(args), ["export"], cliFlags({
      out, locale: args.locales?.join(","), force: args.force, layout: args.layout, json: true,
    }));
    return jsonResult({ ...JSON.parse(output) as Record<string, unknown>, path: args.out });
  });

  register("import_copy", {
    title: "Import copy",
    description: "Write a copy table back into the project, like `copy import`: rows whose base text or highlights changed since export are skipped unless forced, and locked layers always are. In markup rows, the brackets set the highlights and a cell without them removes the highlights. Returns written, skipped, unchanged, and warnings.",
    annotations: IDEMPOTENT_EDIT,
  }, {
    file: readablePath("Copy table (.csv or .json)"),
    force: force.describe("Also write rows whose base text or highlights changed since export."),
    layout: layoutArg,
  }, async (args, extra) => {
    const file = await resolveReadableFile(await options.fileAccess(args, extra), args.file, "Copy file");
    const output = await runCopyCommand(projectPath(args), ["import", file], cliFlags({ force: args.force, layout: args.layout, json: true }));
    return jsonResult(JSON.parse(output));
  });

  register("export_translation", {
    title: "Export translation job",
    description: "Write the text layers one locale still has to translate, with each box's fit context, to a project-relative CSV or JSON file, like `translate export`. Rows whose base-locale layer has highlights carry them as bracket markup, as in \"Track every [run]\", and are marked markup: true; rows marked false are plain text, with literal brackets. Fill the translation column, keeping the brackets around the translated words, and pass it to import_translation.",
    annotations: EDIT,
  }, {
    locale: localeCode.describe("Target locale, which must already exist (add_locale)."),
    out: outputPath("translations/de.json"),
    all: z.boolean().optional().describe("Include layers that are already translated, prefilled."),
    force: force.describe("Replace an existing file."),
    layout: layoutArg,
  }, async (args, extra) => {
    const out = await resolveProjectOutput(await options.fileAccess(args, extra), args.out, "Translation file");
    const { output } = await runTranslateCommand(projectPath(args), ["export"], cliFlags({
      locale: args.locale, out, all: args.all, force: args.force, layout: args.layout, json: true,
    }));
    return jsonResult({ ...JSON.parse(output) as Record<string, unknown>, path: args.out });
  });

  register("import_translation", {
    title: "Import translation job",
    description: "Write a filled translation file through the copy path, like `translate import --json`, and report fit: a line count above a box's capacity is an error, length and padding are warnings. `render` measures overflow in the render host. The call is an error when `ok` is false, though the text is written unless `dryRun`.",
    annotations: IDEMPOTENT_EDIT,
  }, {
    file: readablePath("Translation file (.csv or .json)"),
    dryRun: z.boolean().optional().describe("Report without writing."),
    render: z.boolean().optional().describe("Measure text overflow in the render host after writing (needs the Chromium headless shell)."),
    strict: z.boolean().optional().describe("Count fit warnings and skipped rows as failures."),
    force: force.describe("Also write rows whose base text or highlights changed since export."),
    layout: layoutArg,
  }, async (args, extra) => {
    const file = await resolveReadableFile(await options.fileAccess(args, extra), args.file, "Translation file");
    const { output, exitCode } = await runTranslateCommand(projectPath(args), ["import", file], cliFlags({
      "dry-run": args.dryRun, render: args.render, strict: args.strict, force: args.force, layout: args.layout, json: true,
    }), options.translateDependencies(args, extra));
    const result = jsonResult(JSON.parse(output));
    return exitCode === 0 ? result : { ...result, isError: true };
  });
}
