// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { isAbsolute, resolve } from "node:path";
import { runAppStoreUploadCommand } from "./app-store-upload-command.js";
import { ASSET_USAGE, runAssetCommand } from "./asset-commands.js";
import { ensureRenderBrowsers, resolveBrowserChoice, runSetupCommand, type BrowserSetupDependencies } from "./browser-setup.js";
import { runCheckCommand } from "./check-command.js";
import {
  LAUNCH_FLAG_SPEC,
  isCliCommand,
  parseCliCommandFlags,
  parseCommandFlags,
  rejectUnexpectedPositionals,
  type CliCommand,
} from "./command-flags.js";
import { CAPTURE_USAGE, runCaptureCommand } from "./capture-command.js";
import { COPY_USAGE, runCopyCommand } from "./copy-commands.js";
import { resolveImportOptions, runDevCommand, runImportCommand } from "./dev-command.js";
import { defaultCaptureContext } from "./device-capture.js";
import { resolveElementAction, runElementCommand } from "./element-commands.js";
import { runExportCommand } from "./export-command.js";
import { resolveFontAction, runFontCommand } from "./font-commands.js";
import { initProjectFolder } from "./init.js";
import { MCP_USAGE, runMcpCommand } from "./mcp-command.js";
import { MIGRATE_USAGE, runMigrateCommand } from "./migrate-command.js";
import { defaultLaunchDependencies, runLaunchCommand, type LaunchDependencies } from "./launch-command.js";
import { resolveLayoutAction, runLayoutCommand } from "./layout-commands.js";
import { resolveLocaleAction, runLocaleCommand } from "./locale-commands.js";
import { runMicrosoftStoreUploadCommand } from "./microsoft-store-upload-command.js";
import { PROJECT_USAGE, runProjectCommand } from "./project-commands.js";
import { resolveProjectPath } from "./project-io.js";
import { PUBLISHING_USAGE, runPublishingCommand } from "./publishing-commands.js";
import { terminalSavedStoreKeys } from "./saved-store-keys.js";
import { runSchemaCommand } from "./schema-command.js";
import { SHEET_USAGE, runSheetCommand } from "./sheet-command.js";
import { resolveScreenAction, runScreenCommand } from "./screen-commands.js";
import { resolveTemplateAction, runTemplateCommand } from "./template-commands.js";
import { resolveThemeAction, runThemeCommand } from "./theme-commands.js";
import { readOwnVersion } from "./update-check.js";
import { readableProjectError } from "@screenshot-studio/core/model";
import { editorRenderInbox, renderThroughEditor, type EditorRenderCommand } from "./render-through-editor.js";
import { STORE_KEY_USAGE, runStoreKeyCommand } from "./store-key-command.js";
import { TRANSLATE_USAGE, createTextMeasure, runTranslateCommand } from "./translate-commands.js";
import { UPLOAD_USAGE, runUploadCommand } from "./upload-command.js";

const HELP_FLAGS: ReadonlySet<string> = new Set(["--help", "-h"]);
const VERSION_FLAGS: ReadonlySet<string> = new Set(["--version", "-v"]);

/** `--help` and `--version` print and exit; they need no project, browser, or network. */
export function isInfoFlag(command: string | undefined): boolean {
  return command !== undefined && (HELP_FLAGS.has(command) || VERSION_FLAGS.has(command));
}

export function positionalArgs(argv: string[]): string[] {
  const args: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) i++;
    } else {
      args.push(arg);
    }
  }
  return args;
}

async function runInitCommand(flags: Record<string, string>, storeSpecsPath: string): Promise<void> {
  const cwd = flags.dir ? resolve(flags.dir) : process.cwd();
  await initProjectFolder(cwd, flags.name, storeSpecsPath);
  console.log(`Initialized project in ${cwd}`);
}

async function runScreenManagementCommand(
  args: string[],
  flags: Record<string, string>,
  defaultStoreSpecsPath: string,
): Promise<void> {
  const projectPath = resolveProjectPath(flags);
  const storeSpecsPath = flags["store-specs"] ? resolve(flags["store-specs"]) : defaultStoreSpecsPath;
  const output = await runScreenCommand(projectPath, storeSpecsPath, args, flags);
  if (output) console.log(output);
}

async function runFontManagementCommand(args: string[], flags: Record<string, string>): Promise<void> {
  const output = await runFontCommand(resolveProjectPath(flags), args, flags);
  if (output) console.log(output);
}

async function runEditorRender(command: EditorRenderCommand, flags: Record<string, string>, inbox: string): Promise<void> {
  const { output, exitCode } = await renderThroughEditor(command, flags, inbox);
  if (output) console.log(output);
  if (exitCode !== 0) process.exitCode = exitCode;
}

const USAGE = [
  "Usage: screenshots [./project-folder] [--port <port>] [--no-open] [--app]",
  "       screenshots <init|project|export|check|screen|dev|import|capture|font|theme|locale|asset|layout|setup|template|element|copy|translate|publishing|schema|migrate|mcp|sheet|upload|store-key> [flags]",
  "       screenshots -h, --help | -v, --version",
  "ss-studio is another name for screenshots.",
].join("\n");

const GENERAL_HELP = [
  USAGE,
  "",
  "Create a project: screenshots init --dir ./screenshot-studio",
  "Find ids: screenshots screen list (position, id, platform/device, locale, name)",
  "Inspect layers: screenshots element list [--screen <id>] [--locale <locale>]",
  'Edit text: screenshots element text <screen-id> <element-id> "New text"',
  'Edit properties: screenshots element set <screen-id> <element-id> --json \'{"opacity":0.8}\'',
  'Rename: screenshots project rename "New name" or screenshots screen rename <id> "New name"',
  "More options: screenshots <command> --help",
  "Install Chromium for rendering: screenshots setup",
  "Optional agent skill: npx skills add VitaliiDeveloper/Screenshot-Studio --skill screenshot-studio -g",
  "Connect an MCP client: screenshots mcp --help",
].join("\n");

function isPathArgument(arg: string): boolean {
  return /^\.\.?(?:[\\/]|$)/.test(arg) || isAbsolute(arg);
}

function commandFirstExample(argv: string[]): string {
  const at = argv.findIndex((arg) => isCliCommand(arg));
  if (at === -1) return "";
  const rest = argv.filter((_, index) => index !== at).map((arg) => (/\s/.test(arg) ? JSON.stringify(arg) : arg));
  return ` Put the command first: ${["screenshots", argv[at], ...rest].join(" ")}`;
}

function launchArgs(argv: string[]): { flags: Record<string, string>; target?: string } {
  let parsed;
  try {
    parsed = parseCommandFlags(argv, LAUNCH_FLAG_SPEC);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const hint = message.startsWith("Unknown option") ? commandFirstExample(argv) : "";
    throw new Error(`${message}${hint ? `.${hint}` : ""}\n${USAGE}`, { cause: error });
  }
  const [target, extra] = parsed.args;
  if (target !== undefined && !isPathArgument(target)) {
    if (isCliCommand(target)) {
      throw new Error(`${target} is a command, so it comes first: screenshots ${target} [flags]\n${USAGE}`);
    }
    throw unknownCommand(target);
  }
  if (extra !== undefined) throw new Error(`Open one project folder at a time, not ${extra}\n${USAGE}`);
  return { flags: parsed.flags, target };
}

function unknownCommand(command: string): Error {
  return new Error(`Unknown command: ${command}. To open a folder, write ./${command}\n${USAGE}`);
}

/** The usage line a resolver throws for an empty call, so help repeats it instead of keeping a copy. */
function thrownUsage(resolve: () => unknown): string {
  try {
    resolve();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Usage:")) return error.message;
  }
  return USAGE;
}

const COMMAND_USAGE: Partial<Record<CliCommand, () => string>> = {
  project: () => PROJECT_USAGE,
  check: () => [
    "Usage: screenshots check [--layout <id>] [--render] [--strict] [--json] [--project <path>] [--store-specs <path>]",
    "  --render measures text overflow. Blockers cause exit 1. --strict also fails on warnings.",
  ].join("\n"),
  export: () => [
    "Usage: screenshots export --screen <id> [--size <target-id>]",
    "       screenshots export [--platform <platform>] [--device <device>] [--locale <locale>] [--profile <store-bundle|web-share|fastlane>]",
    "  Both forms accept --project <path>, --layout <id>, --out <folder>, --store-specs <path> and --browser <browser>.",
    "  Example: screenshots export --screen hero",
  ].join("\n"),
  screen: () => thrownUsage(() => resolveScreenAction([], {})),
  import: () => thrownUsage(() => resolveImportOptions([], {})),
  capture: () => CAPTURE_USAGE,
  font: () => thrownUsage(() => resolveFontAction([], {})),
  theme: () => thrownUsage(() => resolveThemeAction([])),
  locale: () => thrownUsage(() => resolveLocaleAction([], {})),
  asset: () => ASSET_USAGE,
  layout: () => thrownUsage(() => resolveLayoutAction([], {})),
  template: () => thrownUsage(() => resolveTemplateAction([], {})),
  element: () => thrownUsage(() => resolveElementAction([], {})),
  copy: () => COPY_USAGE,
  translate: () => TRANSLATE_USAGE,
  publishing: () => PUBLISHING_USAGE,
  upload: () => UPLOAD_USAGE,
  "store-key": () => STORE_KEY_USAGE,
  mcp: () => MCP_USAGE,
  migrate: () => MIGRATE_USAGE,
  sheet: () => SHEET_USAGE,
};

/** `-h` counts only alone, because after a subcommand it can be text, such as `element text`'s content. */
function asksForHelp(argv: string[]): boolean {
  const end = argv.indexOf("--");
  return (end === -1 ? argv : argv.slice(0, end)).includes("--help") || (argv.length === 1 && argv[0] === "-h");
}

export async function dispatchCommand(
  command: string | undefined,
  argv: string[],
  defaults: { storeSpecsPath: string; browserSetup?: BrowserSetupDependencies; launch?: LaunchDependencies },
): Promise<void> {
  try {
    await runCommand(command, argv, defaults);
  } catch (error) {
    // A mutation can fail the strict schema deep in core; report it like a failed project load.
    throw readableProjectError(error);
  }
}

async function runCommand(
  command: string | undefined,
  argv: string[],
  defaults: { storeSpecsPath: string; browserSetup?: BrowserSetupDependencies; launch?: LaunchDependencies },
): Promise<void> {
  if (command !== undefined && HELP_FLAGS.has(command)) {
    console.log(GENERAL_HELP);
    return;
  }
  if (command !== undefined && VERSION_FLAGS.has(command)) {
    console.log(await readOwnVersion());
    return;
  }
  if (command === undefined || command.startsWith("--") || isPathArgument(command)) {
    const { flags, target } = launchArgs(command === undefined ? argv : [command, ...argv]);
    await runLaunchCommand(flags, defaults.launch ?? defaultLaunchDependencies(
      defaults.storeSpecsPath,
      async () => { await ensureRenderBrowsers("optional", defaults.browserSetup); },
    ), target);
    return;
  }
  if (!isCliCommand(command)) throw unknownCommand(command);
  // schema prints its own help.
  if (command !== "schema" && asksForHelp(argv)) {
    console.log(COMMAND_USAGE[command]?.() ?? GENERAL_HELP);
    return;
  }

  const { flags, args } = parseCliCommandFlags(command, argv);
  rejectUnexpectedPositionals(command, args);
  // Before the browser checks below: a sandboxed run neither renders nor needs a local Chromium.
  const inbox = editorRenderInbox();
  if (inbox && (command === "export" || (command === "check" && flags.render))) {
    await runEditorRender(command, flags, inbox);
    return;
  }
  switch (command) {
    case "init":
      await runInitCommand(flags, defaults.storeSpecsPath);
      break;
    case "project":
      console.log(await runProjectCommand(resolveProjectPath(flags), args));
      break;
    case "export": {
      const browser = await ensureRenderBrowsers("required", defaults.browserSetup, resolveBrowserChoice(flags.browser), {
        offerSystemBrowser: true,
      });
      const { exitCode } = await runExportCommand({ ...flags, browser }, defaults.storeSpecsPath, {}, { skipFailedScreens: true });
      if (exitCode !== 0) process.exitCode = exitCode;
      break;
    }
    case "check": {
      if (flags.render) await ensureRenderBrowsers("required", defaults.browserSetup);
      const result = await runCheckCommand(flags, defaults.storeSpecsPath);
      console.log(result.output);
      // exitCode, not exit(): a large --json report piped to CI must flush before the process ends.
      if (result.exitCode !== 0) process.exitCode = result.exitCode;
      break;
    }
    case "screen":
      await runScreenManagementCommand(args, flags, defaults.storeSpecsPath);
      break;
    case "dev":
      await ensureRenderBrowsers("optional", defaults.browserSetup);
      await runDevCommand(flags, defaults.storeSpecsPath);
      break;
    case "import":
      await runImportCommand(args, flags, defaults.storeSpecsPath);
      break;
    case "capture": {
      const { output, warnings } = await runCaptureCommand(args, flags, defaults.storeSpecsPath, defaultCaptureContext());
      for (const warning of warnings) console.warn(warning);
      console.log(output);
      break;
    }
    case "font":
      await runFontManagementCommand(args, flags);
      break;
    case "theme":
      console.log(await runThemeCommand(resolveProjectPath(flags), args, flags));
      break;
    case "locale":
      console.log(await runLocaleCommand(resolveProjectPath(flags), args, flags));
      break;
    case "asset":
      console.log(await runAssetCommand(resolveProjectPath(flags), args, flags));
      break;
    case "sheet":
      console.log(await runSheetCommand(resolveProjectPath(flags), args, flags));
      break;
    case "layout":
      console.log(await runLayoutCommand(resolveProjectPath(flags), args, flags));
      break;
    case "setup":
      await runSetupCommand(defaults.browserSetup);
      break;
    case "template": {
      const storeSpecsPath = flags["store-specs"] ? resolve(flags["store-specs"]) : defaults.storeSpecsPath;
      console.log(await runTemplateCommand(resolveProjectPath(flags), storeSpecsPath, args, flags));
      break;
    }
    case "element": {
      const output = await runElementCommand(resolveProjectPath(flags), args, flags);
      if (output) console.log(output);
      break;
    }
    case "copy":
      console.log(await runCopyCommand(resolveProjectPath(flags), args, flags));
      break;
    case "translate": {
      const projectPath = resolveProjectPath(flags);
      // Inside an editor run the editor measures; in a terminal the CLI's own render host does.
      const { prepare, measure } = createTextMeasure({
        projectPath,
        storeSpecsPath: defaults.storeSpecsPath,
        inbox,
        prepareRender: async () => { await ensureRenderBrowsers("required", defaults.browserSetup); },
      });
      const result = await runTranslateCommand(projectPath, args, flags, { measure, prepareMeasure: prepare });
      console.log(result.output);
      if (result.exitCode !== 0) process.exitCode = result.exitCode;
      break;
    }
    case "upload": {
      const prepareRender = async () => { await ensureRenderBrowsers("required", defaults.browserSetup, resolveBrowserChoice(undefined)); };
      const savedKeys = terminalSavedStoreKeys();
      if (flags.store === "apple") {
        const result = await runAppStoreUploadCommand(flags, defaults.storeSpecsPath, { prepareRender, savedKeys });
        console.log(result.output);
        if (result.exitCode !== 0) process.exitCode = result.exitCode;
      } else if (flags.store === "microsoft") {
        console.log(await runMicrosoftStoreUploadCommand(flags, defaults.storeSpecsPath, { prepareRender, savedKeys }));
      } else {
        console.log(await runUploadCommand(flags, defaults.storeSpecsPath, { prepareRender, savedKeys }));
      }
      break;
    }
    case "store-key":
      console.log(await runStoreKeyCommand(args, flags, terminalSavedStoreKeys()));
      break;
    case "publishing":
      console.log(await runPublishingCommand(resolveProjectPath(flags), args, flags));
      break;
    case "schema":
      console.log(runSchemaCommand(args, flags));
      break;
    case "migrate":
      console.log(await runMigrateCommand(resolveProjectPath(flags), args, flags));
      break;
    case "mcp":
      await runMcpCommand(flags, defaults.storeSpecsPath);
      break;
  }
}
