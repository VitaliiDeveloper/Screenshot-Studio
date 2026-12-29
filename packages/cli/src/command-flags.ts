// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0

export interface CommandFlagSpec {
  value: readonly string[];
  boolean: readonly string[];
}

export interface ParsedCommandFlags {
  args: string[];
  flags: Record<string, string>;
}

/** Flags of `screenshots` with no command, which starts or reopens the editor. */
export const LAUNCH_FLAG_SPEC: CommandFlagSpec = { value: ["port"], boolean: ["no-open", "app"] };

export const COMMAND_FLAG_SPECS = {
  init: { value: ["dir", "name"], boolean: [] },
  project: { value: ["project"], boolean: [] },
  export: {
    value: ["project", "store-specs", "out", "screen", "size", "platform", "device", "locale", "layout", "profile", "browser"],
    boolean: [],
  },
  check: { value: ["project", "store-specs", "layout"], boolean: ["json", "strict", "render"] },
  screen: {
    value: ["project", "store-specs", "platform", "device", "locale", "id", "name", "direction", "size", "to", "layout", "from", "background", "mode"],
    boolean: ["cascade", "json"],
  },
  dev: { value: ["project", "store-specs", "port"], boolean: [] },
  import: { value: ["project", "store-specs", "layout"], boolean: ["refresh"] },
  capture: {
    value: ["project", "store-specs", "layout", "locale", "name", "device", "udid", "serial", "delay", "save-raw"],
    boolean: ["refresh", "json"],
  },
  font: { value: ["project", "weight", "google", "family", "locale"], boolean: [] },
  theme: { value: ["project", "layout"], boolean: ["built-in", "pack"] },
  locale: { value: ["project", "from", "direction", "to", "layout"], boolean: ["preserve-geometry"] },
  asset: { value: ["project", "threshold", "background", "tolerance", "width"], boolean: [] },
  layout: { value: ["project", "name", "mode"], boolean: [] },
  setup: { value: [], boolean: [] },
  template: { value: ["project", "store-specs", "locale", "layout", "out"], boolean: ["built-in", "pack", "force", "json"] },
  element: {
    value: [
      "project", "layout", "screen", "locale", "json", "type", "color",
      "screenshot", "screen-area", "screen-radius", "x", "y", "width",
    ],
    boolean: ["all-sizes", "markup"],
  },
  copy: { value: ["project", "layout", "locale", "out"], boolean: ["force", "json"] },
  translate: { value: ["project", "layout", "locale", "out"], boolean: ["all", "dry-run", "render", "strict", "force", "json"] },
  upload: { value: ["project", "store-specs", "store", "layout", "service-account", "version", "key-id", "issuer-id", "key-path", "credentials"], boolean: ["dry-run", "json", "changes-not-sent-for-review"] },
  "store-key": { value: ["store", "service-account", "key-id", "issuer-id", "key-path", "credentials"], boolean: [] },
  publishing: { value: ["project", "google-package", "apple-app-id", "microsoft-store-id"], boolean: ["json"] },
  schema: { value: [], boolean: ["help"] },
  migrate: { value: ["project"], boolean: ["dry-run"] },
  mcp: { value: ["project", "store-specs"], boolean: ["read-only"] },
  sheet: { value: ["project", "name"], boolean: [] },
} as const satisfies Record<string, CommandFlagSpec>;

export type CliCommand = keyof typeof COMMAND_FLAG_SPECS;

export function isCliCommand(command: string | undefined): command is CliCommand {
  return command !== undefined && Object.hasOwn(COMMAND_FLAG_SPECS, command);
}

/** Positional arguments the command takes with any subcommand; resolvers narrow per subcommand. */
const MAX_POSITIONALS: Partial<Record<CliCommand, number>> = {
  init: 0,
  export: 0,
  check: 0,
  dev: 0,
  setup: 0,
  mcp: 0,
  migrate: 0,
  import: 1,
  screen: 2,
};

/** Subcommands with a different positional limit from their command. */
const SUBCOMMAND_POSITIONALS: Partial<Record<CliCommand, Record<string, number>>> = {
  screen: { list: 1, add: 1, "migrate-lead": 1, rename: 3 },
};

export function rejectUnexpectedPositionals(command: CliCommand, args: readonly string[]): void {
  const max = SUBCOMMAND_POSITIONALS[command]?.[args[0] ?? ""] ?? MAX_POSITIONALS[command];
  if (max !== undefined) rejectExtraArguments(args, max);
}

/** Value flags that only some subcommands take, so a dangling one can say which. */
const VALUE_FLAG_SCOPES: Partial<Record<CliCommand, Record<string, readonly string[]>>> = {
  element: {
    json: ["set", "add"],
    screenshot: ["bezel"],
    "screen-area": ["bezel"],
    "screen-radius": ["bezel"],
    x: ["bezel"],
    y: ["bezel"],
    width: ["bezel"],
  },
};

/** Value flags that take a comma-separated list, so a repeated one can show the list form instead. */
const LIST_VALUE_FLAGS: Partial<Record<CliCommand, readonly string[]>> = {
  capture: ["name", "device", "udid", "serial"],
  copy: ["locale"],
  translate: ["locale"],
};

export function parseCliCommandFlags(command: CliCommand, argv: string[]): ParsedCommandFlags {
  return parseCommandFlags(argv, COMMAND_FLAG_SPECS[command], command, VALUE_FLAG_SCOPES[command], LIST_VALUE_FLAGS[command]);
}

function outsideSubcommandError(command: string, flag: string, subcommands: readonly string[]): Error {
  const owners = new Intl.ListFormat("en").format(subcommands.map((name) => `${command} ${name}`));
  return new Error(`--${flag} applies only to ${owners}`);
}

export function parseCommandFlags(
  argv: string[],
  spec: CommandFlagSpec,
  command?: string,
  valueScopes: Record<string, readonly string[]> = {},
  listFlags: readonly string[] = [],
): ParsedCommandFlags {
  const valueOptions = new Set(spec.value);
  const booleanOptions = new Set(spec.boolean);
  const args: string[] = [];
  const flags: Record<string, string> = {};

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--") {
      args.push(...argv.slice(index + 1));
      break;
    }
    if (!arg.startsWith("--")) {
      args.push(arg);
      continue;
    }

    const option = arg.slice(2);
    if (booleanOptions.has(option)) {
      flags[option] = "true";
      continue;
    }
    if (!valueOptions.has(option)) {
      throw new Error(`Unknown option --${option}`);
    }

    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      const owners = valueScopes[option];
      if (command && owners && !owners.includes(args[0] ?? "")) throw outsideSubcommandError(command, option, owners);
      throw new Error(`--${option} requires a value`);
    }
    // A value flag holds one value; keeping only the last of several would drop the others unseen.
    const previous = flags[option];
    if (previous !== undefined) {
      throw new Error(listFlags.includes(option)
        ? `--${option} is given more than once; list every value in one flag: --${option} ${previous},${value}`
        : `--${option} is given more than once ("${previous}" and "${value}"); pass it once`);
    }
    flags[option] = value;
    index += 1;
  }

  return { args, flags };
}

/** Rejects a positional argument past `max`, which the command would otherwise drop without a word. */
export function rejectExtraArguments(args: readonly string[], max: number): void {
  if (args.length > max) throw new Error(`Unexpected argument "${args[max]}"`);
}

/**
 * Rejects a flag given to a subcommand that would silently ignore it, because flags are declared
 * per command. `scopes` maps each subcommand-specific flag to the subcommands that read it.
 */
export function rejectFlagsOutsideSubcommand(
  command: string,
  subcommand: string | undefined,
  flags: Record<string, string>,
  scopes: Record<string, readonly string[]>,
): void {
  for (const [flag, subcommands] of Object.entries(scopes)) {
    if (flags[flag] === undefined || subcommands.includes(subcommand ?? "")) continue;
    throw outsideSubcommandError(command, flag, subcommands);
  }
}
