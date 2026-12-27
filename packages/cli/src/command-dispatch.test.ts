// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import type { BrowserSetupDependencies } from "./browser-setup.js";
import { dispatchCommand } from "./command-dispatch.js";
import type { LaunchDependencies } from "./launch-command.js";
import { loadProjectFile } from "./project-io.js";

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
const UNKNOWN_COMMAND_MESSAGE = `Unknown command: wat. To open a folder, write ./wat\n${USAGE}`;

function launchDeps(cwd = "/work"): LaunchDependencies {
  return {
    env: {},
    cwd,
    interactive: false,
    probe: vi.fn(async () => "studio" as const),
    ensureBrowsers: vi.fn(async () => {}),
    startServer: vi.fn(),
    confirm: vi.fn(async () => false),
    createProject: vi.fn(async () => {}),
    openProject: vi.fn(async (baseUrl: string) => `${baseUrl}/editor/recent_1`),
    serve: vi.fn(async () => {}),
    open: vi.fn(),
    openApp: vi.fn(async () => {}),
    log: vi.fn(),
    warn: vi.fn(),
  };
}

describe("command dispatch", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await removeTempRoots();
  });

  it("rejects unknown commands without owning terminal output or process exit", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("process.exit called");
    }) as never);

    await expect(dispatchCommand("wat", [], { storeSpecsPath: "/store-specs.json" }))
      .rejects.toThrow(UNKNOWN_COMMAND_MESSAGE);
    expect(consoleError).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it.each(["--help", "-h"])("prints the usage for %s without launching", async (flag) => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const launch = launchDeps();

    await dispatchCommand(flag, [], { storeSpecsPath: "/store-specs.json", launch });

    expect(log).toHaveBeenCalledExactlyOnceWith(GENERAL_HELP);
    expect(launch.probe).not.toHaveBeenCalled();
  });

  it.each(["--version", "-v"])("prints the package version for %s without launching", async (flag) => {
    const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as {
      version: string;
    };
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const launch = launchDeps();

    await dispatchCommand(flag, [], { storeSpecsPath: "/store-specs.json", launch });

    expect(log).toHaveBeenCalledExactlyOnceWith(version);
    expect(launch.probe).not.toHaveBeenCalled();
  });

  it("launches the editor when no command is given", async () => {
    const launch = launchDeps();
    await dispatchCommand(undefined, [], { storeSpecsPath: "/store-specs.json", launch });
    expect(launch.probe).toHaveBeenCalledWith(4747);
  });

  it("reads launcher flags given in place of a command", async () => {
    const launch = launchDeps();
    await dispatchCommand("--port", ["4800"], { storeSpecsPath: "/store-specs.json", launch });
    expect(launch.probe).toHaveBeenCalledWith(4800);
  });

  it("opens an app window with --app", async () => {
    const launch = { ...launchDeps(), interactive: true };
    await dispatchCommand("--app", [], { storeSpecsPath: "/store-specs.json", launch });
    expect(launch.openApp).toHaveBeenCalledWith("http://localhost:4747");
    expect(launch.open).not.toHaveBeenCalled();
  });

  it.each([
    [["--port", "4800", "wat"], "Unknown command: wat. To open a folder, write ./wat"],
    [["--wat"], "Unknown option --wat"],
    [[".", "./other"], "Open one project folder at a time, not ./other"],
  ])("rejects %j with the usage instead of launching", async ([command, ...argv], message) => {
    const launch = launchDeps();
    await expect(dispatchCommand(command, argv, { storeSpecsPath: "/store-specs.json", launch }))
      .rejects.toThrow(`${message}\n${USAGE}`);
    expect(launch.probe).not.toHaveBeenCalled();
  });

  it.each([
    [["."], 4747],
    [["--no-open", "."], 4747],
    [["--port", "4800", "."], 4800],
  ])("opens the project in the folder given as %j", async (argv, port) => {
    const dir = await makeTempRoot("launch-dispatch-");
    await writeFile(join(dir, "app-store-screenshots.json"), "{}");
    const launch = launchDeps(dir);
    const [command, ...rest] = argv;

    await dispatchCommand(command, rest, { storeSpecsPath: "/store-specs.json", launch });

    expect(launch.probe).toHaveBeenCalledWith(port);
    expect(launch.openProject).toHaveBeenCalledWith(`http://localhost:${port}`, join(dir, "app-store-screenshots.json"));
  });

  describe("per-command help", () => {
    const options = { storeSpecsPath: "/store-specs.json" };

    it.each([
      ["project", 'screenshots project rename "New name"'],
      ["check", "screenshots check [--layout <id>] [--render] [--strict] [--json]"],
      ["export", "screenshots export --screen <id> [--size <target-id>]"],
      ["locale", "direction <locale> --to <ltr|rtl> [--preserve-geometry]"],
      ["layout", "mode <id-or-name> --mode <isolated|connected>"],
      ["theme", "Usage: screenshots theme <list|set <id> [--built-in|--pack]>"],
      ["screen", 'rename <id> "New name" [--layout <id-or-name>]'],
      ["font", "Usage: screenshots font <add|apply|list|rm>"],
      ["import", "Usage: screenshots import <dir>"],
      ["capture", "Usage: screenshots capture devices [--json]\n       screenshots capture ios --locale <locale> --name <name>"],
      ["element", "Usage: screenshots element <command>\n  list [--screen <id>] [--locale <locale>]"],
      ["copy", "Usage: screenshots copy <command>\n  export [--layout <id>]"],
      ["template", "Usage: screenshots template <list|add <id>"],
      ["publishing", "Usage: screenshots publishing <show|set|clear>"],
      ["asset", "Usage: screenshots asset import <file>"],
    ])("prints the usage of %s for --help and exits cleanly", async (command, expected) => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      await dispatchCommand(command, ["--help"], options);
      expect(log).toHaveBeenCalledOnce();
      expect(String(log.mock.calls[0]![0])).toContain(expected);
    });

    it("lists every element subcommand, bezel included", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      await dispatchCommand("element", ["--help"], options);
      const lines = String(log.mock.calls[0]![0]).split("\n").slice(1).map((line) => line.trim().split(" ")[0]);
      expect(lines).toEqual(["list", "get", "text", "media", "set", "add", "rm", "bezel"]);
      expect(String(log.mock.calls[0]![0])).toContain(
        "  bezel <screen> <bezel-image> --screenshot <path> [--screen-area x,y,width,height]",
      );
    });

    it("lists the same fields for multi-size edits as the validator", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      await dispatchCommand("element", ["set", "--help"], options);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("--all-sizes accepts only x, y, width, height, rotation, opacity"));
    });

    it.each(["init", "dev", "setup"])(
      "prints the general usage for %s, which has no usage line of its own",
      async (command) => {
        const log = vi.spyOn(console, "log").mockImplementation(() => {});
        await dispatchCommand(command, ["--help"], options);
        expect(log).toHaveBeenCalledExactlyOnceWith(GENERAL_HELP);
      },
    );

    it("accepts -h as the only argument, and finds --help after other flags", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      await dispatchCommand("locale", ["-h"], options);
      await dispatchCommand("locale", ["add", "fr", "--from", "en", "--help"], options);
      expect(log).toHaveBeenCalledTimes(2);
      expect(String(log.mock.calls[1]![0])).toContain("Usage: screenshots locale");
    });

    it("keeps a -h that follows other arguments as content", async () => {
      await expect(dispatchCommand("locale", ["add", "-h"], options)).rejects.toThrow("locale add requires --from");
    });

    it.each([
      ["upload", /^Usage: screenshots upload --store apple.*--issuer-id <id>/],
      ["store-key", /^Usage: screenshots store-key save/],
    ])("prints the usage of the human-only %s without running it", async (command, expected) => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      await dispatchCommand(command, ["--store", "apple", "--help"], options);
      expect(log.mock.calls).toEqual([[expect.stringMatching(expected)]]);
    });

    it("leaves schema --help to the schema command", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      await dispatchCommand("schema", ["--help"], options);
      expect(String(log.mock.calls[0]![0])).toContain("Prints the JSON Schema");
    });
  });

  describe("flags before the command", () => {
    const options = { storeSpecsPath: "/store-specs.json" };

    it("says the command comes first and shows the corrected call", async () => {
      await expect(dispatchCommand("--project", ["./app-store-screenshots.json", "check"], options)).rejects.toThrow(
        "Unknown option --project. Put the command first: screenshots check --project ./app-store-screenshots.json",
      );
    });

    it("also covers a known launch flag in front of a command", async () => {
      await expect(dispatchCommand("--port", ["4800", "check"], options)).rejects.toThrow(
        "check is a command, so it comes first: screenshots check [flags]",
      );
    });

    it("keeps the plain message when no command follows", async () => {
      await expect(dispatchCommand("--project", ["./app-store-screenshots.json"], options))
        .rejects.toThrow(/^Unknown option --project\n/);
    });
  });

  describe("flag value errors", () => {
    const options = { storeSpecsPath: "/store-specs.json" };

    it.each([["list"], ["get"], ["rm"], ["text"]])(
      "names the subcommands that take --json for element %s",
      async (subcommand) => {
        await expect(dispatchCommand("element", [subcommand, "--json"], options))
          .rejects.toThrow("--json applies only to element set and element add");
      },
    );

    it.each([["set"], ["add"]])("keeps the missing value message for element %s", async (subcommand) => {
      await expect(dispatchCommand("element", [subcommand, "--json"], options))
        .rejects.toThrow("--json requires a value");
    });

    it.each([
      ["export", ["--locale", "en", "--out", "dist", "--locale", "de"], '--locale is given more than once ("en" and "de"); pass it once'],
      ["element", ["set", "hero", "title", "--json", "{}", "--json", '{"x":1}'], '--json is given more than once ("{}" and "{"x":1}"); pass it once'],
      ["font", ["apply", "Inter", "--locale", "ja", "--locale", "ko"], '--locale is given more than once ("ja" and "ko"); pass it once'],
    ])("refuses a repeated single-value flag on %s instead of keeping the last", async (command, argv, message) => {
      await expect(dispatchCommand(command, argv, options)).rejects.toThrow(message);
    });

    it.each([
      ["capture", ["ios", "--udid", "A", "--udid", "B"], "--udid is given more than once; list every value in one flag: --udid A,B"],
      ["capture", ["android", "--name", "home", "--serial", "a,b", "--serial", "c"], "--serial is given more than once; list every value in one flag: --serial a,b,c"],
      ["translate", ["status", "--locale", "de", "--locale", "fr"], "--locale is given more than once; list every value in one flag: --locale de,fr"],
    ])("shows the comma form for a repeated list flag on %s", async (command, argv, message) => {
      await expect(dispatchCommand(command, argv, options)).rejects.toThrow(message);
    });

    it("refuses a repeated launcher flag", async () => {
      const launch = launchDeps();
      await expect(dispatchCommand("--port", ["4800", "--port", "4900"], { ...options, launch }))
        .rejects.toThrow('--port is given more than once ("4800" and "4900"); pass it once');
      expect(launch.probe).not.toHaveBeenCalled();
    });

    it("still accepts a repeated boolean flag, which cannot lose a value", async () => {
      await expect(dispatchCommand("element", ["list", "--all-sizes", "--all-sizes"], options))
        .rejects.toThrow("--all-sizes applies only to element text and element set");
    });

    it("finds the subcommand when other flags precede --json", async () => {
      await expect(dispatchCommand("element", ["--project", "p.json", "list", "--json"], options))
        .rejects.toThrow("--json applies only to element set and element add");
    });
  });

  describe("extra positional arguments", () => {
    it.each([
      ["check", ["now"]],
      ["export", ["out"]],
      ["init", ["./dir"]],
      ["dev", ["x"]],
      ["setup", ["x"]],
      ["import", ["a", "b"]],
      ["screen", ["rm", "hero", "extra"]],
      ["screen", ["show", "hero", "extra"]],
      ["screen", ["rename", "hero", "Title", "extra"]],
      ["project", ["rename", "Title", "extra"]],
      ["screen", ["list", "extra"]],
      ["screen", ["add", "hero"]],
      ["screen", ["migrate-lead", "hero"]],
    ])("rejects %s %j instead of dropping the argument", async (command, argv) => {
      const extra = argv.at(-1)!;
      await expect(dispatchCommand(command, argv, { storeSpecsPath: "/store-specs.json" }))
        .rejects.toThrow(`Unexpected argument "${extra}"`);
    });
  });

  it("renames a project and one screen by id, preserving every other field", async () => {
    const dir = await makeTempRoot("dispatch-rename-");
    const options = { storeSpecsPath: fileURLToPath(new URL("../../../store-specs.json", import.meta.url)) };
    vi.spyOn(console, "log").mockImplementation(() => {});
    await dispatchCommand("init", ["--dir", dir, "--name", "Demo"], options);
    const projectPath = join(dir, "app-store-screenshots.json");
    const expected = await loadProjectFile(projectPath);
    const screen = expected.layouts[0]!.screens[0]!;
    await dispatchCommand("project", ["rename", "  New project  ", "--project", dir], options);
    await dispatchCommand("screen", ["rename", screen.id, "  New screen  ", "--project", dir], options);
    expected.meta.name = "New project";
    screen.name = "New screen";
    expect(await loadProjectFile(projectPath)).toEqual(expected);

    const before = await readFile(projectPath, "utf8");
    await expect(dispatchCommand("project", ["rename", " ", "--project", dir], options)).rejects.toThrow("project rename");
    await expect(dispatchCommand("screen", ["rename", screen.id, " ", "--project", dir], options)).rejects.toThrow("screen rename");
    await expect(dispatchCommand("screen", ["rename", "missing", "X", "--project", dir], options)).rejects.toThrow("second column");
    expect(await readFile(projectPath, "utf8")).toBe(before);
  });

  describe("font apply", () => {
    it("reads --locale, the command check suggests for missing glyphs", async () => {
      const dir = await makeTempRoot("dispatch-font-apply-");
      const storeSpecsPath = fileURLToPath(new URL("../../../store-specs.json", import.meta.url));
      await dispatchCommand("init", ["--dir", dir, "--name", "Demo"], { storeSpecsPath });
      const projectPath = join(dir, "app-store-screenshots.json");
      await mkdir(join(dir, "assets", "fonts"), { recursive: true });
      await copyFile(
        fileURLToPath(new URL("../../../fixtures/sample/assets/fonts/Pacifico-Regular.ttf", import.meta.url)),
        join(dir, "assets", "fonts", "pacifico-400.ttf"),
      );
      const project = JSON.parse(await readFile(projectPath, "utf8")) as { fonts: unknown[] };
      project.fonts = [{ family: "Pacifico", source: "uploaded", path: "assets/fonts/pacifico-400.ttf", weight: 400 }];
      await writeFile(projectPath, JSON.stringify(project));
      const log = vi.spyOn(console, "log").mockImplementation(() => {});

      await dispatchCommand("font", ["apply", "Pacifico", "--locale", "en", "--project", projectPath], { storeSpecsPath });

      expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/ in locale en/u));
    });
  });

  describe("project validation errors", () => {
    it("formats a schema failure from a mutation instead of printing the raw issue list", async () => {
      const dir = await makeTempRoot("dispatch-invalid-");
      const storeSpecsPath = fileURLToPath(new URL("../../../store-specs.json", import.meta.url));
      await dispatchCommand("init", ["--dir", dir, "--name", "Demo"], { storeSpecsPath });
      const projectPath = join(dir, "app-store-screenshots.json");
      const before = await readFile(projectPath, "utf8");

      const failure = await dispatchCommand("screen", [
        "add", "--project", projectPath, "--platform", "apple", "--device", "iphone", "--locale", "en", "--direction", "rtl",
      ], { storeSpecsPath }).then(() => undefined, (error: unknown) => error);

      expect(failure).toBeInstanceOf(Error);
      const { message } = failure as Error;
      expect(message).toContain('layouts.0.screens.1.direction: all screens in locale "en" must use direction "ltr"');
      expect(message).not.toContain('"code"');
      expect(await readFile(projectPath, "utf8")).toBe(before);
    });
  });

  describe("inside an editor run", () => {
    function insideRun(): { inbox: Promise<string> } {
      const inbox = makeTempRoot("dispatch-inbox-").then((dir) => {
        vi.stubEnv("SCREENSHOT_STUDIO_RENDER_INBOX", dir);
        return dir;
      });
      return { inbox };
    }

    afterEach(() => vi.unstubAllEnvs());

    it.each([
      ["export", ["--project", "./app-store-screenshots.json"]],
      ["check", ["--render", "--project", "./app-store-screenshots.json"]],
    ])("routes %s to the editor before any local browser check", async (command, argv) => {
      await insideRun().inbox;
      const detect = vi.fn(() => { throw new Error("probed the browser install"); });
      await expect(dispatchCommand(command, argv, {
        storeSpecsPath: "/store-specs.json",
        browserSetup: { detect } as unknown as BrowserSetupDependencies,
      })).rejects.toThrow("--project is not available inside an editor run");
      expect(detect).not.toHaveBeenCalled();
    });

    it("keeps a plain check local, because it does not render", async () => {
      await insideRun().inbox;
      await expect(dispatchCommand("check", ["--project", "/does/not/exist.json"], { storeSpecsPath: "/store-specs.json" }))
        .rejects.not.toThrow("editor run");
    });

    it("never routes upload", async () => {
      const inbox = await insideRun().inbox;
      await expect(dispatchCommand("upload", ["--store", "google"], { storeSpecsPath: "/store-specs.json" })).rejects.toThrow();
      expect(await readdir(inbox)).toEqual([]);
    });
  });
});
