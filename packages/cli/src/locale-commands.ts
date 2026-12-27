// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import {
  cloneLocaleSet,
  removeLocaleSet,
  setLocaleDirection,
  getLayout,
  layoutLocales,
  type LayoutDirection,
  type Project,
} from "@screenshot-studio/core/model";
import type { ProjectLockOptions } from "@screenshot-studio/core/storage";
import { rejectExtraArguments, rejectFlagsOutsideSubcommand } from "./command-flags.js";
import { parseLayoutDirection } from "./direction.js";
import { loadProjectFile, updateProjectFile } from "./project-io.js";
import { resolveMutationLayout } from "./layout-commands.js";

export type LocaleAction =
  | { kind: "list" }
  | { kind: "add"; source: string; target: string; direction?: LayoutDirection }
  | { kind: "direction"; locale: string; direction: LayoutDirection; preserveGeometry: boolean }
  | { kind: "rm"; locale: string };

export function resolveLocaleAction(
  args: string[],
  flags: Record<string, string>,
): LocaleAction {
  const [subcommand, locale] = args;
  rejectFlagsOutsideSubcommand("locale", subcommand, flags, {
    from: ["add"],
    direction: ["add"],
    to: ["direction"],
    "preserve-geometry": ["direction"],
  });
  rejectExtraArguments(args, subcommand === "list" ? 1 : 2);
  switch (subcommand) {
    case "list":
      return { kind: "list" };
    case "add": {
      if (!locale) throw new Error("Usage: screenshots locale add <target> --from <source> [--direction ltr|rtl]");
      if (!flags.from) throw new Error("locale add requires --from <source>");
      return {
        kind: "add",
        source: flags.from,
        target: locale,
        ...(flags.direction
          ? { direction: parseLayoutDirection(flags.direction, "--direction") }
          : {}),
      };
    }
    case "direction":
      if (!locale) throw new Error("Usage: screenshots locale direction <locale> --to <ltr|rtl> [--preserve-geometry]");
      if (!flags.to) throw new Error("locale direction requires --to <ltr|rtl>");
      return {
        kind: "direction",
        locale,
        direction: parseLayoutDirection(flags.to, "--to"),
        preserveGeometry: flags["preserve-geometry"] === "true",
      };
    case "rm":
      if (!locale) throw new Error("Usage: screenshots locale rm <locale>");
      return { kind: "rm", locale };
    default:
      throw new Error([
        "Usage: screenshots locale <list|add|direction|rm>",
        "  add <locale> --from <source> [--direction ltr|rtl]",
        "  direction <locale> --to <ltr|rtl> [--preserve-geometry]",
        "  Direction changes swap left/right text alignment and mirror the design by default.",
        "  Use --preserve-geometry to correct text direction without moving layers or reflecting artwork.",
        "  rm <locale>",
      ].join("\n"));
  }
}

export function formatLocaleList(project: Project, layoutId: string): string {
  const layout = getLayout(project, layoutId);
  return layoutLocales(layout).map((locale) => {
    const screens = layout.screens.filter((screen) => screen.locale === locale);
    const direction = screens[0]!.direction;
    return `${locale} ${direction} ${screens.length} ${screens.length === 1 ? "screen" : "screens"}`;
  }).join("\n");
}

export async function runLocaleCommand(
  projectPath: string,
  args: string[],
  flags: Record<string, string>,
  lockOptions: ProjectLockOptions = {},
): Promise<string> {
  const action = resolveLocaleAction(args, flags);
  if (action.kind === "list") {
    const project = await loadProjectFile(projectPath);
    const layout = resolveMutationLayout(project, flags.layout);
    return formatLocaleList(project, layout.id);
  }

  const updated = await updateProjectFile(projectPath, (project) => {
    const layout = resolveMutationLayout(project, flags.layout);
    const nextProject = action.kind === "add"
      ? cloneLocaleSet(project, layout.id, action.source, action.target, action.direction)
      : action.kind === "direction"
        ? setLocaleDirection(project, layout.id, action.locale, action.direction, { preserveGeometry: action.preserveGeometry })
        : removeLocaleSet(project, layout.id, action.locale);

    return { project: nextProject, value: layout.id };
  }, lockOptions);
  return formatLocaleList(updated.project, updated.value);
}
