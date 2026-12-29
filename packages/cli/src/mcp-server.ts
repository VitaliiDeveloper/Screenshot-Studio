// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { EXPORT_PROFILES } from "@screenshot-studio/core/export";
import {
  layoutLocales,
  readableProjectError,
  resolveLayoutReference,
  type Project,
} from "@screenshot-studio/core/model";
import { resolveExistingProjectPath } from "@screenshot-studio/core/storage";
import { ensureRenderBrowsers, nonInteractiveBrowserSetup, resolveBrowserChoice, type BrowserChoice } from "./browser-setup.js";
import { collectCheckReport, type CheckCommandDependencies, type CheckIssue, type CheckReport } from "./check-command.js";
import { packagedDataRoot } from "./data-root.js";
import { runElementCommand } from "./element-commands.js";
import { runExportCommand, type ExportCommandDependencies } from "./export-command.js";
import type { FontCommandDependencies } from "./font-commands.js";
import { abortableCheck, abortableExport, throwIfCancelled } from "./mcp-cancellation.js";
import { registerMcpEditTools } from "./mcp-edit-tools.js";
import { clientRootPaths, type FileAccessPolicy } from "./mcp-file-access.js";
import { registerMcpGuideTool } from "./mcp-guide.js";
import { registerMcpFileEditTools, registerMcpFileReadTools, type McpFileToolOptions } from "./mcp-file-tools.js";
import { registerMcpPrompts } from "./mcp-prompts.js";
import { registerMcpResources } from "./mcp-resources.js";
import {
  cliFlags,
  jsonResult,
  layoutArg,
  READ_ONLY,
  screenArg,
  elementArg,
  type McpToolContext,
  type ToolExtra,
} from "./mcp-tool-support.js";
import { loadProjectSnapshot, resolveProjectPath } from "./project-io.js";
import { editorRenderInbox, renderThroughEditor } from "./render-through-editor.js";
import { runSchemaCommand } from "./schema-command.js";
import { runScreenCommand } from "./screen-commands.js";
import { storeKeyFolder } from "./store-key-files.js";
import { runTemplateCommand } from "./template-commands.js";
import { runThemeCommand } from "./theme-commands.js";

/**
 * `screenshots mcp`: a thin Model Context Protocol surface over the CLI's own runners. Every tool
 * calls the same function its CLI command calls, so edits take the same project mutation lock and
 * strict-schema validation, and renders go through the same render host. Upload and store keys are
 * deliberately absent: they are human-only.
 */

export const MCP_SERVER_NAME = "screenshot-studio";

export interface McpRenderDependencies {
  /** Makes sure the render browsers exist without prompting and returns the browser to export with. */
  prepareRender?: (purpose: "export" | "check") => Promise<BrowserChoice>;
  export?: ExportCommandDependencies;
  check?: CheckCommandDependencies;
  renderThroughEditor?: typeof renderThroughEditor;
  /** Font downloads for `add_google_font`; tests replace `fetch`. */
  font?: FontCommandDependencies;
}

export interface McpServerOptions {
  storeSpecsPath: string;
  version: string;
  /** Pins every tool to this project file or folder; without it each tool takes a `project` argument. */
  project?: string;
  /** Registers only the tools that never write: no edits and no export. */
  readOnly?: boolean;
  /** Relative `project` arguments and the default project folder resolve from here. */
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  dependencies?: McpRenderDependencies;
}

function serverInstructions(readOnly: boolean): string {
  return [
    "Screenshot Studio works on existing projects for app stores and the web. Start with inspect_project and confirm the project path.",
    readOnly
      ? "Read-only access. You can inspect and check the project, but cannot edit or export."
      : "Specify layout for multi-layout edits. After edits, run check_project. Use export_screenshots to render PNGs into the project's export/ folder.",
    "Before marketing, copy or restyling work, reviewing the set, or translating, read the matching guide with get_guide.",
    "Use check_project or list_issues for validation. Resources include the project schema and the current project document.",
    "Store upload and store keys are human-only. Never ask for store credentials.",
    "For a new project, ask the user to run screenshots init --dir <folder> in a terminal first.",
    "File access is limited to the project and client roots. Any output file must be project-relative.",
  ].join(" ");
}

const projectArg = z.string().min(1).optional()
  .describe("Project file or folder (searched like `screenshots <folder>`, including its screenshot-studio subfolder). Relative paths resolve from the server's working folder, which is also the default.");

function errorMessage(error: unknown): string {
  const readable = readableProjectError(error);
  return readable instanceof Error ? readable.message : String(readable);
}

function summarizeProject(project: Project, layoutReference: string | undefined, projectPath: string, revision: string) {
  const layout = resolveLayoutReference(project, layoutReference);
  return {
    projectPath,
    revision,
    name: project.meta.name,
    preferredExportLayoutId: project.preferredExportLayoutId,
    layouts: project.layouts.map((candidate) => ({
      id: candidate.id,
      name: candidate.name,
      mode: candidate.mode,
      screenCount: candidate.screens.length,
      locales: layoutLocales(candidate),
    })),
    layout: {
      id: layout.id,
      name: layout.name,
      mode: layout.mode,
      locales: layoutLocales(layout).map((locale) => ({
        locale,
        direction: layout.screens.find((screen) => screen.locale === locale)?.direction ?? "ltr",
      })),
      screens: layout.screens.map((screen, index) => ({
        position: index + 1,
        id: screen.id,
        name: screen.name,
        platform: screen.platform,
        device: screen.device,
        locale: screen.locale,
        storeTargetId: screen.storeTargetId ?? null,
        variantOf: screen.variantOf ?? null,
        artboard: screen.artboard,
        elementCount: screen.elements.length,
      })),
    },
    fonts: project.fonts.map((font) => ({ family: font.family, weight: font.weight })),
    publishing: project.publishing ?? {},
  };
}

function issueMatches(issue: CheckIssue, filters: { level?: string; kind?: string; screen?: string; locale?: string; element?: string }): boolean {
  return (!filters.level || issue.level === filters.level)
    && (!filters.kind || issue.kind === filters.kind)
    && (!filters.screen || issue.screenId === filters.screen)
    && (!filters.locale || issue.locale === filters.locale)
    && (!filters.element || issue.elementId === filters.element);
}

/** Sends a progress notification when the client asked for them, which also keeps its request timeout alive. */
function progressReporter(extra: ToolExtra): (message: string) => void {
  const token = extra._meta?.progressToken;
  if (token === undefined) return () => undefined;
  let progress = 0;
  return (message) => {
    progress += 1;
    void extra.sendNotification({ method: "notifications/progress", params: { progressToken: token, progress, message } })
      .catch(() => undefined);
  };
}

export function createMcpServer(options: McpServerOptions): McpServer {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const deps = options.dependencies ?? {};
  const pinned = options.project === undefined ? undefined : resolve(cwd, options.project);
  const readOnly = options.readOnly === true;
  const server = new McpServer({ name: MCP_SERVER_NAME, version: options.version }, {
    instructions: serverInstructions(readOnly),
  });

  const prepareRender = deps.prepareRender ?? (async (purpose: "export" | "check") => {
    const setup = nonInteractiveBrowserSetup();
    return purpose === "export"
      ? ensureRenderBrowsers("required", setup, resolveBrowserChoice(undefined, env))
      : ensureRenderBrowsers("required", setup);
  });
  const throughEditor = deps.renderThroughEditor ?? renderThroughEditor;

  // One render at a time: each starts its own render host and Chromium, and a client may call in parallel.
  let renderQueue: Promise<unknown> = Promise.resolve();
  function serializeRender<T>(render: () => Promise<T>): Promise<T> {
    const next = renderQueue.then(render, render);
    renderQueue = next.catch(() => undefined);
    return next;
  }

  const context: McpToolContext = {
    server,
    storeSpecsPath: options.storeSpecsPath,
    projectPath(args) {
      const target = pinned ?? (args.project === undefined ? cwd : resolve(cwd, args.project));
      return resolveProjectPath({ project: target });
    },
    register(name, config, shape, run) {
      // Strict, so a misspelled argument, or `project` on a pinned server, fails instead of being ignored.
      const inputSchema = z.object(pinned ? shape : { ...shape, project: projectArg }).strict();
      const call = async (args: unknown, extra: ToolExtra): Promise<CallToolResult> => {
        try {
          const output = await run(args as Parameters<typeof run>[0], extra);
          if (typeof output !== "string") return output;
          return { content: [{ type: "text", text: output || "Done." }] };
        } catch (error) {
          return { isError: true, content: [{ type: "text", text: errorMessage(error) }] };
        }
      };
      server.registerTool(name, { ...config, inputSchema }, call);
    },
  };

  async function clientRoots(extra: ToolExtra): Promise<string[]> {
    if (!server.server.getClientCapabilities()?.roots) return [];
    try {
      const { roots } = await server.server.listRoots(undefined, { signal: extra.signal, timeout: 10_000 });
      return clientRootPaths(roots);
    } catch (error) {
      throw new Error(`Could not list the client's roots: ${errorMessage(error)}`, { cause: error });
    }
  }

  const fileToolOptions: McpFileToolOptions = {
    async fileAccess(args, extra): Promise<FileAccessPolicy> {
      const projectRoot = dirname(await resolveExistingProjectPath(context.projectPath(args)));
      return {
        projectRoot,
        readRoots: await clientRoots(extra),
        storeKeyFolder: storeKeyFolder(packagedDataRoot(env, process.platform, homedir())),
      };
    },
    translateDependencies(args, extra) {
      const inbox = editorRenderInbox(env);
      return {
        // Before the write, so missing browsers leave the project unchanged; the editor owns its own.
        prepareMeasure: async () => {
          if (!inbox) await prepareRender("check");
        },
        measure: async (layoutId) => (await checkReport({ project: args.project, layout: layoutId, render: true }, extra.signal)).report,
      };
    },
    font: deps.font,
  };

  async function checkReport(
    args: { project?: string; layout?: string; strict?: boolean; render?: boolean },
    signal: AbortSignal,
  ): Promise<{ report: CheckReport; notes: string[] }> {
    const inbox = args.render ? editorRenderInbox(env) : undefined;
    if (inbox) {
      // Inside an editor agent run the editor renders its own project, exactly as the CLI routes it.
      const { output } = await throughEditor("check", cliFlags({ render: true, json: true, strict: args.strict, layout: args.layout }), inbox);
      return { report: JSON.parse(output) as CheckReport, notes: [] };
    }
    const flags = cliFlags({ project: context.projectPath(args), layout: args.layout, strict: args.strict, render: args.render });
    if (!args.render) return collectCheckReport(flags, options.storeSpecsPath, deps.check);
    return serializeRender(async () => {
      // A call cancelled while it waited for its turn never starts.
      throwIfCancelled(signal);
      await prepareRender("check");
      return collectCheckReport(flags, options.storeSpecsPath, abortableCheck(deps.check, signal));
    });
  }

  const checkShape = {
    layout: layoutArg,
    strict: z.boolean().optional().describe("Count warnings as failures, like `check --strict`."),
    render: z.boolean().optional().describe("Measure text overflow in the render host (needs the Chromium headless shell). Slower."),
  };

  context.register("inspect_project", {
    title: "Inspect project",
    description: "Summarize the project: layouts, the screens of one layout with their ids, platforms, devices, locales and export sizes, fonts, and store app identifiers. Optionally include the full project document.",
    annotations: READ_ONLY,
  }, {
    layout: layoutArg,
    includeDocument: z.boolean().optional().describe("Also return the whole app-store-screenshots.json document."),
  }, async (args) => {
    const projectPath = context.projectPath(args);
    const { project, revision } = await loadProjectSnapshot(projectPath);
    const summary = summarizeProject(project, args.layout, projectPath, revision);
    return jsonResult(args.includeDocument ? { ...summary, document: project } : summary);
  });

  context.register("check_project", {
    title: "Check project",
    description: "Validate the project like `screenshots check --json`: strict schema, the editor's Issues, fonts, asset files, and export preflight. `ok` is false when a blocker remains (or a warning, with strict).",
    annotations: READ_ONLY,
  }, checkShape, async (args, extra) => {
    const { report, notes } = await checkReport(args, extra.signal);
    return jsonResult(notes.length > 0 ? { ...report, notes } : report);
  });

  context.register("list_issues", {
    title: "List issues",
    description: "List the issues `check_project` finds, filtered by level, kind, screen, locale, or element.",
    annotations: READ_ONLY,
  }, {
    ...checkShape,
    level: z.enum(["blocker", "warning"]).optional(),
    kind: z.string().min(1).optional().describe("Issue kind, such as missing-image or text-overflow."),
    screen: z.string().min(1).optional(),
    locale: z.string().min(1).optional(),
    element: z.string().min(1).optional(),
  }, async (args, extra) => {
    const { report, notes } = await checkReport(args, extra.signal);
    const issues = report.issues.filter((issue) => issueMatches(issue, args));
    return jsonResult({
      layoutId: report.layoutId,
      textMeasured: report.textMeasured,
      counts: report.counts,
      matched: issues.length,
      issues,
      ...(notes.length > 0 ? { notes } : {}),
    });
  });

  context.register("get_screen", {
    title: "Get screen",
    description: "Return one screen as JSON (artboard, background, elements), like `screen show`.",
    annotations: READ_ONLY,
  }, { screen: screenArg, layout: layoutArg }, async (args) => (
    runScreenCommand(context.projectPath(args), options.storeSpecsPath, ["show", args.screen], cliFlags({ layout: args.layout }))
  ));

  context.register("list_elements", {
    title: "List elements",
    description: "List elements as lines of `<screen> <locale> <element> <type> [role] <content or asset>`, like `element list`.",
    annotations: READ_ONLY,
  }, {
    screen: z.string().min(1).optional(),
    locale: z.string().min(1).optional(),
    layout: layoutArg,
  }, async (args) => (
    await runElementCommand(context.projectPath(args), ["list"], cliFlags({ screen: args.screen, locale: args.locale, layout: args.layout }))
    || "No elements."
  ));

  context.register("get_element", {
    title: "Get element",
    description: "Return one element as JSON, like `element get`; its fields are what update_element can patch.",
    annotations: READ_ONLY,
  }, { screen: screenArg, element: elementArg, layout: layoutArg }, async (args) => (
    runElementCommand(context.projectPath(args), ["get", args.screen, args.element], cliFlags({ layout: args.layout }))
  ));

  context.register("list_themes", {
    title: "List themes",
    description: "List built-in design packs, project design packs, and project themes that apply_theme accepts, like `theme list`.",
    annotations: READ_ONLY,
  }, {}, async (args) => runThemeCommand(context.projectPath(args), ["list"], {}));

  context.register("list_templates", {
    title: "List templates",
    description: "List built-in and project screen templates and packs that add_template accepts, as JSON, like `template list --json`.",
    annotations: READ_ONLY,
  }, {}, async (args) => runTemplateCommand(context.projectPath(args), options.storeSpecsPath, ["list"], { json: "true" }));

  context.register("get_project_schema", {
    title: "Get project schema",
    description: "Return the JSON Schema of app-store-screenshots.json, generated from the strict schema, with the cross-field rules it cannot express. check_project stays the authoritative validation.",
    annotations: READ_ONLY,
  }, {}, async () => ({
    content: [
      { type: "text", text: runSchemaCommand([], { help: "true" }) },
      { type: "text", text: runSchemaCommand([], {}) },
    ],
  }));

  registerMcpFileReadTools(context);
  registerMcpGuideTool(context, readOnly);
  registerMcpPrompts(server, readOnly);
  registerMcpResources(server, { projectPath: () => context.projectPath({}), errorMessage });

  if (readOnly) return server;

  context.register("export_screenshots", {
    title: "Export screenshots",
    description: "Render PNGs into the project's export/ folder. Returns output paths, not images. Without `screen` it exports the layout bundle (optionally filtered). With `screen` it exports one PNG. Uses the pinned Chromium (`screenshots setup`) or a configured system browser.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, {
    layout: layoutArg,
    screen: z.string().min(1).optional().describe("Export one screen instead of the bundle."),
    size: z.string().min(1).optional().describe("Export size ID for a single screen. Requires `screen`."),
    platform: z.string().min(1).optional().describe("Bundle filter: apple, android, windows, or web."),
    device: z.string().min(1).optional().describe("Bundle filter, such as iphone or phone."),
    locale: z.string().min(1).optional().describe("Bundle filter."),
    profile: z.enum([...EXPORT_PROFILES, "fastlane"]).optional().describe("Bundle layout: store-bundle (default), web-share, or fastlane."),
  }, async (args, extra) => {
    const report = progressReporter(extra);
    const filters = cliFlags({
      layout: args.layout, screen: args.screen, size: args.size, platform: args.platform,
      device: args.device, locale: args.locale, profile: args.profile,
    });
    const inbox = editorRenderInbox(env);
    const { output, exitCode } = inbox
      ? await throughEditor("export", filters, inbox)
      : await serializeRender(async () => {
        throwIfCancelled(extra.signal);
        const browser = await prepareRender("export");
        const lines: string[] = [];
        const log = (message: string) => {
          lines.push(message);
          report(message);
        };
        const flags = { ...filters, project: context.projectPath(args), browser };
        const pending = new Set<Promise<void>>();
        try {
          const exportDependencies: ExportCommandDependencies = {
            ...abortableExport(deps.export, extra.signal, pending),
            log,
            onProgress: ({ phase, completed, total }) => report(phase === "rendering"
              ? `Rendering screenshots (${completed} of ${total} attempted)`
              : "Packaging screenshots"),
          };
          const result = await runExportCommand(flags, options.storeSpecsPath, exportDependencies, { skipFailedScreens: true });
          return { output: lines.join("\n"), exitCode: result.exitCode };
        } finally {
          // A cancelled render settles after the runner stops awaiting it; the next render waits for it.
          await Promise.all(pending);
        }
      });
    // A bundle with failed screens still publishes the rest, but the call reports failure like the CLI's exit code.
    return { ...(exitCode !== 0 ? { isError: true } : {}), content: [{ type: "text", text: output || "Export finished." }] };
  });

  registerMcpEditTools(context);
  registerMcpFileEditTools(context, fileToolOptions);
  return server;
}
