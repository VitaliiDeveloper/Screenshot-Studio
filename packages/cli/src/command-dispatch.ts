// SPDX-License-Identifier: Apache-2.0
import { isAbsolute, resolve } from "node:path";
import { runAppStoreUploadCommand } from "./app-store-upload-command.js";
import { runAssetCommand } from "./asset-commands.js";
import { ensureRenderBrowsers, resolveBrowserChoice, runSetupCommand, type BrowserSetupDependencies } from "./browser-setup.js";
import { runCheckCommand } from "./check-command.js";
import { COMMAND_FLAG_SPECS, LAUNCH_FLAG_SPEC, asksForHelp, commandUsage, isCliCommand, parseCommandFlags } from "./command-flags.js";
import { runCopyCommand } from "./copy-commands.js";
import { runDevCommand, runImportCommand } from "./dev-command.js";
import { runElementCommand } from "./element-commands.js";
import { runExportCommand } from "./export-command.js";
import { runFontCommand } from "./font-commands.js";
import { initProjectFolder } from "./init.js";
import { defaultLaunchDependencies, runLaunchCommand, type LaunchDependencies } from "./launch-command.js";
import { runLayoutCommand } from "./layout-commands.js";
import { runLocaleCommand } from "./locale-commands.js";
import { resolveProjectPath } from "./project-io.js";
import { runPublishingCommand } from "./publishing-commands.js";
import { terminalSavedStoreKeys } from "./saved-store-keys.js";
import { runSchemaCommand } from "./schema-command.js";
import { runScreenCommand } from "./screen-commands.js";
import { runTemplateCommand } from "./template-commands.js";
import { runThemeCommand } from "./theme-commands.js";
import { readOwnVersion } from "./update-check.js";
import { editorRenderInbox, renderThroughEditor, type EditorRenderCommand } from "./render-through-editor.js";
import { runStoreKeyCommand } from "./store-key-command.js";
import { runUploadCommand } from "./upload-command.js";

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
  "       screenshots <init|export|check|screen|dev|import|font|theme|locale|asset|layout|setup|template|element|copy|publishing|schema|upload|store-key> [flags]",
  "       screenshots -h, --help | -v, --version",
  "ss-studio is another name for screenshots.",
].join("\n");

function isPathArgument(arg: string): boolean {
  return /^\.\.?(?:[\\/]|$)/.test(arg) || isAbsolute(arg);
}

function launchArgs(argv: string[]): { flags: Record<string, string>; target?: string } {
  let parsed;
  try {
    parsed = parseCommandFlags(argv, LAUNCH_FLAG_SPEC);
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`, { cause: error });
  }
  const [target, extra] = parsed.args;
  if (target !== undefined && !isPathArgument(target)) throw unknownCommand(target);
  if (extra !== undefined) throw new Error(`Open one project folder at a time, not ${extra}\n${USAGE}`);
  return { flags: parsed.flags, target };
}

function unknownCommand(command: string): Error {
  return new Error(`Unknown command: ${command}. To open a folder, write ./${command}\n${USAGE}`);
}

export async function dispatchCommand(
  command: string | undefined,
  argv: string[],
  defaults: { storeSpecsPath: string; browserSetup?: BrowserSetupDependencies; launch?: LaunchDependencies },
): Promise<void> {
  if (command !== undefined && HELP_FLAGS.has(command)) {
    console.log(USAGE);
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
  // `schema` prints its own help.
  if (command !== "schema" && asksForHelp(argv)) {
    console.log(commandUsage(command));
    return;
  }

  const { flags, args } = parseCommandFlags(argv, COMMAND_FLAG_SPECS[command]);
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
    case "export": {
      const browser = await ensureRenderBrowsers("required", defaults.browserSetup, resolveBrowserChoice(flags.browser), {
        offerSystemBrowser: true,
      });
      await runExportCommand({ ...flags, browser }, defaults.storeSpecsPath);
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
    case "upload": {
      const prepareRender = async () => { await ensureRenderBrowsers("required", defaults.browserSetup, resolveBrowserChoice(undefined)); };
      const savedKeys = terminalSavedStoreKeys();
      if (flags.store === "apple") {
        const result = await runAppStoreUploadCommand(flags, defaults.storeSpecsPath, { prepareRender, savedKeys });
        console.log(result.output);
        if (result.exitCode !== 0) process.exitCode = result.exitCode;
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
  }
}
