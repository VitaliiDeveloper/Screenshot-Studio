// SPDX-License-Identifier: Apache-2.0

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
  export: {
    value: ["project", "store-specs", "out", "screen", "size", "platform", "device", "locale", "layout", "profile", "browser"],
    boolean: [],
  },
  check: { value: ["project", "store-specs", "layout"], boolean: ["json", "strict", "render"] },
  screen: {
    value: ["project", "store-specs", "platform", "device", "locale", "id", "name", "direction", "size", "to", "layout", "from", "background"],
    boolean: ["cascade", "json"],
  },
  dev: { value: ["project", "store-specs", "port"], boolean: [] },
  import: { value: ["project", "store-specs", "layout"], boolean: ["refresh"] },
  font: { value: ["project", "weight", "google", "family"], boolean: [] },
  theme: { value: ["project", "layout"], boolean: ["built-in", "pack"] },
  locale: { value: ["project", "from", "direction", "to", "layout"], boolean: [] },
  asset: { value: ["project", "threshold", "background", "tolerance"], boolean: [] },
  layout: { value: ["project", "name", "mode"], boolean: [] },
  setup: { value: [], boolean: [] },
  template: { value: ["project", "store-specs", "locale", "layout", "out"], boolean: ["built-in", "pack", "force", "json"] },
  element: { value: ["project", "layout", "screen", "locale", "json", "type"], boolean: ["all-sizes"] },
  copy: { value: ["project", "layout", "locale", "out"], boolean: ["force", "json"] },
  upload: { value: ["project", "store-specs", "store", "layout", "service-account", "version", "key-id", "issuer-id", "key-path"], boolean: ["dry-run", "json", "changes-not-sent-for-review"] },
  "store-key": { value: ["store", "service-account", "key-id", "issuer-id", "key-path"], boolean: [] },
  publishing: { value: ["project", "google-package", "apple-app-id"], boolean: ["json"] },
  schema: { value: [], boolean: ["help"] },
} as const satisfies Record<string, CommandFlagSpec>;

export type CliCommand = keyof typeof COMMAND_FLAG_SPECS;

export function isCliCommand(command: string | undefined): command is CliCommand {
  return command !== undefined && Object.hasOwn(COMMAND_FLAG_SPECS, command);
}

export function parseCommandFlags(argv: string[], spec: CommandFlagSpec): ParsedCommandFlags {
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
      throw new Error(`--${option} requires a value`);
    }
    flags[option] = value;
    index += 1;
  }

  return { args, flags };
}

export function asksForHelp(argv: string[]): boolean {
  const end = argv.indexOf("--");
  return (end === -1 ? argv : argv.slice(0, end)).includes("--help");
}

const UPLOAD_HELP = [
  "Human-only: agents never run it. It replaces the current screenshots of every slot it touches.",
  "--dry-run prints the plan offline and needs no key.",
  "--store apple needs --key-id, --issuer-id and --key-path, or APP_STORE_CONNECT_KEY_ID,",
  "APP_STORE_CONNECT_ISSUER_ID and APP_STORE_CONNECT_KEY_PATH.",
  "--store google needs --service-account, or GOOGLE_PLAY_SERVICE_ACCOUNT_PATH.",
  "Without any of these it uses the key saved by store-key or the editor, after you confirm the plan in the terminal.",
];

export function commandUsage(command: CliCommand): string {
  const { value, boolean }: CommandFlagSpec = COMMAND_FLAG_SPECS[command];
  const flags = [...value.map((flag) => `--${flag} <value>`), ...boolean.map((flag) => `--${flag}`)];
  return [
    `Usage: screenshots ${command} [arguments] [flags]`,
    ...(flags.length > 0 ? ["Flags:", ...flags.map((flag) => `  ${flag}`)] : []),
    ...(command === "upload" ? UPLOAD_HELP : []),
  ].join("\n");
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
    const owners = new Intl.ListFormat("en").format(subcommands.map((name) => `${command} ${name}`));
    throw new Error(`--${flag} applies only to ${owners}`);
  }
}
