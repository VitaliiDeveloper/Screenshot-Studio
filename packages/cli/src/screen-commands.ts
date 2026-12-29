// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile } from "node:fs/promises";
import {
  addScreenToProject as addScreenToProjectCore,
  copyScreenToLocale,
  ensureStoreTargetVariant,
  fillEmptyStoreTargetVariants,
  parseScreenPlacement,
  removeScreenFromProject,
  removeStoreTargetVariant,
  reorderScreenInProject,
  screenSetModeFor,
  setOutputFamilyScreenSetMode,
  getLayout,
  parseProject,
  type CreateScreenInput,
  type LayoutDirection,
  type Project as ProjectModel,
  type Screen,
  type ScreenSetMode,
} from "@screenshot-studio/core/model";
import {
  findStoreSize,
  findStoreTarget,
  leadStoreSizeId,
  migrateLeadTarget,
  parseStoreSpecs,
  type StoreFamily,
  type StoreSpecs,
} from "@screenshot-studio/core/export";
import type { ProjectLockOptions } from "@screenshot-studio/core/storage";
import { assertProjectMediaFile, parseJsonObject, requireScreen } from "./element-commands.js";
import { rejectFlagsOutsideSubcommand } from "./command-flags.js";
import { loadProjectFile, updateProjectFile } from "./project-io.js";
import { parseLayoutDirection } from "./direction.js";
import { resolveMutationLayout } from "./layout-commands.js";

export interface AddScreenOptions {
  id?: string;
  name?: string;
  platform: Screen["platform"];
  device: Screen["device"];
  locale: string;
  direction?: LayoutDirection;
  sizeId?: string;
}

export type ScreenAction =
  | { kind: "list" }
  | { kind: "show"; id: string }
  | { kind: "rename"; id: string; name: string }
  | { kind: "set"; id: string; background: Record<string, unknown> }
  | { kind: "add"; options: AddScreenOptions }
  | { kind: "rm"; id: string; cascadeVariants?: boolean }
  | { kind: "reorder"; id: string; to: number }
  | { kind: "fill-sizes"; id: string }
  | { kind: "copy"; id: string; locale: string }
  | { kind: "add-size"; id: string; sizeId: string }
  | { kind: "rm-size"; id: string; sizeId: string; cascade: boolean }
  | { kind: "sync-sizes"; id: string; mode: ScreenSetMode }
  | { kind: "migrate-lead"; platform: string; device: string; from: string };

function requireFlag(flags: Record<string, string>, key: string, subcommand = "add"): string {
  const value = flags[key];
  if (!value) throw new Error(`screen ${subcommand} requires --${key}`);
  return value;
}

export function resolveScreenAction(args: string[], flags: Record<string, string>): ScreenAction {
  const [subcommand, id] = args;
  if (subcommand === "set" && flags.name !== undefined) {
    throw new Error('--name applies only to screen add. To rename a screen, use screenshots screen rename <id> "New name".');
  }
  rejectFlagsOutsideSubcommand("screen", subcommand, flags, {
    json: ["show"],
    platform: ["add", "migrate-lead"],
    device: ["add", "migrate-lead"],
    locale: ["add", "copy"],
    id: ["add"],
    name: ["add"],
    direction: ["add"],
    size: ["add", "add-size", "rm-size"],
    mode: ["sync-sizes"],
    background: ["set"],
    cascade: ["rm", "rm-size"],
    to: ["reorder"],
    from: ["migrate-lead"],
  });
  switch (subcommand) {
    case "list":
      return { kind: "list" };
    case "show":
      // Output is always JSON; --json is accepted so the explicit form also works.
      if (!id) throw new Error("Usage: screenshots screen show <id> [--json]");
      return { kind: "show", id };
    case "rename": {
      const name = args[2]?.trim();
      if (!id || !name) throw new Error('Usage: screenshots screen rename <id> "New name" [--layout <id-or-name>]');
      return { kind: "rename", id, name };
    }
    case "set":
      if (!id) throw new Error("Usage: screenshots screen set <id> --background '<json>'");
      return { kind: "set", id, background: parseJsonObject(flags.background, "background") };
    case "add": {
      const platform = requireFlag(flags, "platform");
      const device = requireFlag(flags, "device");
      const placement = parseScreenPlacement(platform, device);
      if (!placement) {
        throw new Error(`Unsupported platform/device pair: ${platform}/${device}`);
      }
      return {
        kind: "add",
        options: {
          id: flags.id,
          name: flags.name,
          platform: placement.platform,
          device: placement.device,
          locale: requireFlag(flags, "locale"),
          ...(flags.direction
            ? { direction: parseLayoutDirection(flags.direction, "--direction") }
            : {}),
          sizeId: flags.size,
        },
      };
    }
    case "rm":
      if (!id) throw new Error("Usage: screenshots screen rm <id>");
      return {
        kind: "rm",
        id,
        ...(flags.cascade === "true" ? { cascadeVariants: true } : {}),
      };
    case "reorder": {
      if (!id) throw new Error("Usage: screenshots screen reorder <id> --to <position>");
      const to = Number(flags.to);
      if (!Number.isInteger(to)) throw new Error("screen reorder requires --to <position>");
      return { kind: "reorder", id, to };
    }
    case "fill-sizes":
      if (!id) throw new Error("Usage: screenshots screen fill-sizes <id>");
      return { kind: "fill-sizes", id };
    case "copy":
      if (!id) throw new Error("Usage: screenshots screen copy <id> --locale <locale>");
      return { kind: "copy", id, locale: requireFlag(flags, "locale", subcommand) };
    case "add-size":
      if (!id) throw new Error("Usage: screenshots screen add-size <id> --size <target-id>");
      return { kind: "add-size", id, sizeId: requireFlag(flags, "size", subcommand) };
    case "rm-size":
      if (!id) throw new Error("Usage: screenshots screen rm-size <id> --size <target-id> [--cascade]");
      return { kind: "rm-size", id, sizeId: requireFlag(flags, "size", subcommand), cascade: flags.cascade === "true" };
    case "sync-sizes":
      if (!id) throw new Error("Usage: screenshots screen sync-sizes <id> --mode <synchronized|independent>");
      if (flags.mode !== "synchronized" && flags.mode !== "independent") {
        throw new Error("screen sync-sizes requires --mode synchronized or independent");
      }
      return { kind: "sync-sizes", id, mode: flags.mode };
    case "migrate-lead": {
      const platform = requireFlag(flags, "platform", subcommand);
      const device = requireFlag(flags, "device", subcommand);
      if (!parseScreenPlacement(platform, device)) {
        throw new Error(`Unsupported platform/device pair: ${platform}/${device}`);
      }
      return { kind: "migrate-lead", platform, device, from: requireFlag(flags, "from", subcommand) };
    }
    default:
      throw new Error([
        "Usage: screenshots screen <list|show|rename|set|add|copy|rm|reorder|add-size|rm-size|sync-sizes|fill-sizes|migrate-lead>",
        "  list   (position, id, platform/device, locale, name)",
        "  show <id> [--json]",
        '  rename <id> "New name" [--layout <id-or-name>]',
        "  set <id> --background '<json>'",
        "  Use the id from the second column of screen list. Edit individual layers with screenshots element.",
      ].join("\n"));
  }
}

export function formatScreenList(project: ProjectModel, layoutId: string): string {
  return getLayout(project, layoutId).screens
    .map(
      (screen, index) => {
        const target = screen.storeTargetId
          ? ` target=${screen.storeTargetId}${screen.variantOf ? ` variant-of=${screen.variantOf}` : ""}`
          : "";
        return `${index + 1} ${screen.id} ${screen.platform}/${screen.device} ${screen.locale} ${screen.name}${target}`;
      },
    )
    .join("\n");
}

/** One line per screen a size or removal command added, removed, or left standalone. */
function describeScreenChanges(before: readonly Screen[], after: readonly Screen[]): string[] {
  const label = (screen: Screen) => `${screen.id} (${screen.storeTargetId ?? "primary"}) ${screen.name}`;
  const previous = new Map(before.map((screen) => [screen.id, screen]));
  const current = new Set(after.map(({ id }) => id));
  return [
    ...before.filter(({ id }) => !current.has(id)).map((screen) => `Removed ${label(screen)}`),
    ...after.filter(({ id }) => !previous.has(id)).map((screen) => `Added ${label(screen)}`),
    ...after.filter((screen) => previous.get(screen.id)?.variantOf && !screen.variantOf)
      .map((screen) => `Kept ${label(screen)} as a standalone size; remove it with screen rm ${screen.id}`),
    ...after.filter((screen) => previous.has(screen.id) && screen.variantOf && previous.get(screen.id)!.variantOf !== screen.variantOf)
      .map((screen) => `Paired ${label(screen)} with ${screen.variantOf}`),
  ];
}

/** Resolve lead (or explicit) store size into artboard dims, then append via core. */
export function addScreenToProject(
  project: ProjectModel,
  layoutId: string,
  specs: StoreSpecs,
  options: AddScreenOptions,
): ProjectModel {
  const placement = parseScreenPlacement(options.platform, options.device);
  if (!placement) {
    throw new Error(`Unsupported platform/device pair: ${options.platform}/${options.device}`);
  }
  const leadSizeId = leadStoreSizeId(specs, placement.platform, placement.device);
  const target = findStoreSize(
    specs,
    placement.platform,
    placement.device,
    options.sizeId ?? leadSizeId,
  );
  if (options.sizeId !== undefined && target.id !== leadSizeId) {
    throw new Error(
      `Cannot create a root screen at non-lead store size "${options.sizeId}"; create a store target variant instead`,
    );
  }
  const input: CreateScreenInput = {
    ...placement,
    id: options.id,
    name: options.name,
    locale: options.locale,
    direction: options.direction,
    artboard: { width: target.width, height: target.height },
  };
  return addScreenToProjectCore(project, layoutId, input);
}

export { removeScreenFromProject, reorderScreenInProject };

export async function runScreenCommand(
  projectPath: string,
  storeSpecsPath: string,
  args: string[],
  flags: Record<string, string>,
  lockOptions: ProjectLockOptions = {},
): Promise<string> {
  const action = resolveScreenAction(args, flags);
  if (action.kind === "list") {
    const project = await loadProjectFile(projectPath);
    const layout = resolveMutationLayout(project, flags.layout);
    return formatScreenList(project, layout.id);
  }
  if (action.kind === "show") {
    const project = await loadProjectFile(projectPath);
    const screen = requireScreen(resolveMutationLayout(project, flags.layout), action.id);
    return JSON.stringify(screen, null, 2);
  }
  if (action.kind === "set" || action.kind === "rename") {
    if (action.kind === "set" && action.background.type === "image" && typeof action.background.assetUrl === "string") {
      await assertProjectMediaFile(projectPath, action.background.assetUrl);
    }
    await updateProjectFile(projectPath, (project) => {
      const layout = resolveMutationLayout(project, flags.layout);
      const target = requireScreen(layout, action.id);
      if (action.kind === "rename" && target.name === action.name) return { project, value: undefined };
      const patch = action.kind === "rename" ? { name: action.name } : { background: action.background };
      const layouts = project.layouts.map((candidate) => candidate.id !== layout.id ? candidate : {
        ...candidate,
        screens: candidate.screens.map((screen) => screen === target ? { ...screen, ...patch } : screen),
      });
      // Not replaceLayout: parseProject applies defaults and reports violations by field path.
      return { project: parseProject({ ...project, layouts }), value: undefined };
    }, lockOptions);
    return action.kind === "rename" ? `Renamed screen ${action.id} to "${action.name}"` : `Updated background of ${action.id}`;
  }
  if (action.kind === "fill-sizes") {
    const { value } = await updateProjectFile(projectPath, (project) => {
      const layout = resolveMutationLayout(project, flags.layout);
      const { project: nextProject, filled, kept } = fillEmptyStoreTargetVariants(project, layout.id, action.id);
      const screens = new Map(layout.screens.map((screen) => [screen.id, screen]));
      const label = (id: string) => `${id} (${screens.get(id)!.storeTargetId})`;
      return {
        project: nextProject,
        value: [
          ...filled.map((id) => `Filled ${label(id)} from ${screens.get(id)!.variantOf}`),
          ...kept.map((id) => `Skipped ${label(id)}: it already has layers`),
        ],
      };
    }, lockOptions);
    return value.length > 0 ? value.join("\n") : `${action.id} has no other exact sizes`;
  }
  if (action.kind === "copy") {
    const { value } = await updateProjectFile(projectPath, (project) => {
      const layout = resolveMutationLayout(project, flags.layout);
      const next = copyScreenToLocale(project, layout.id, action.id, action.locale).project;
      return { project: next, value: describeScreenChanges(layout.screens, getLayout(next, layout.id).screens) };
    }, lockOptions);
    return value.join("\n");
  }
  if (action.kind === "add-size" || action.kind === "rm-size" || action.kind === "sync-sizes") {
    const { value } = await updateProjectFile(projectPath, async (project) => {
      const layout = resolveMutationLayout(project, flags.layout);
      const screen = requireScreen(layout, action.id);
      const specs = parseStoreSpecs(JSON.parse(await readFile(storeSpecsPath, "utf8")));
      const family = layout.screens.filter((candidate) => candidate.platform === screen.platform
        && candidate.device === screen.device && candidate.locale === screen.locale);
      const synchronized = screenSetModeFor(layout, screen) === "synchronized";
      let next: ProjectModel;
      if (action.kind === "add-size") {
        if (screen.storeTargetId && !screen.variantOf) {
          throw new Error(`"${screen.id}" is a standalone exact size with no primary screen; pass the id of a primary screen`);
        }
        const target = findStoreTarget(specs, screen.platform, screen.device, action.sizeId);
        if (target.id === leadStoreSizeId(specs, screen.platform, screen.device)) {
          throw new Error(`"${target.id}" is the lead size, which the primary screen already exports`);
        }
        if (target.kind === "promotion" && synchronized) {
          throw new Error(`"${target.id}" is one image per listing, but Sync sizes would add it to every slot; run screen sync-sizes ${action.id} --mode independent first`);
        }
        next = ensureStoreTargetVariant(project, layout.id, action.id, target).project;
      } else if (action.kind === "rm-size") {
        const rootId = screen.variantOf ?? screen.id;
        next = removeStoreTargetVariant(project, layout.id, rootId, action.sizeId);
        const others = family.filter((candidate) =>
          candidate.storeTargetId === action.sizeId && candidate.variantOf !== rootId && candidate.id !== rootId);
        if (!synchronized && !action.cascade && others.length > 0) {
          throw new Error(`Size "${action.sizeId}" is also on ${others.length} other screen(s): ${others.map(({ id }) => id).join(", ")}. Pass --cascade to remove it from all of them, or remove one with screen rm <id>`);
        }
      } else {
        // Read from the catalog directly: a size it does not know is not a promotion, and must not stop the change.
        const promotions = (specs.platforms[screen.platform].families as Record<string, StoreFamily>)[screen.device]?.targets
          .filter(({ kind }) => kind === "promotion").map(({ id }) => id) ?? [];
        const promotion = family.find(({ storeTargetId }) => storeTargetId && promotions.includes(storeTargetId));
        if (promotion && action.mode === "synchronized") {
          throw new Error(`"${promotion.storeTargetId}" is one image per listing, but Sync sizes would add it to every slot; remove it with screen rm-size ${promotion.variantOf ?? promotion.id} --size ${promotion.storeTargetId} first`);
        }
        next = setOutputFamilyScreenSetMode(project, layout.id, action.id, action.mode);
      }
      const changes = describeScreenChanges(layout.screens, getLayout(next, layout.id).screens);
      return {
        project: next,
        value: action.kind !== "sync-sizes" ? changes : next === project
          ? [`The sizes of ${action.id}'s family are already ${action.mode}`]
          : [`Set the sizes of ${action.id}'s family to ${action.mode}`, ...changes],
      };
    }, lockOptions);
    return value.length > 0 ? value.join("\n") : `${action.id} already has that size`;
  }
  if (action.kind === "migrate-lead") {
    const specs = parseStoreSpecs(JSON.parse(await readFile(storeSpecsPath, "utf8")));
    const { value: migrated } = await updateProjectFile(projectPath, (project) => {
      const result = migrateLeadTarget(project, specs, action.platform, action.device, action.from);
      return { project: result.project, value: result.migrated };
    }, lockOptions);
    if (migrated.length === 0) {
      return `No ${action.platform}/${action.device} primary screens need migration from "${action.from}"`;
    }
    return migrated.map(({ layoutId, locale, screens }) =>
      `Migrated ${screens} ${action.platform}/${action.device} ${locale} primary screen(s) in layout ${layoutId}`
    ).join("\n");
  }

  const updated = await updateProjectFile(projectPath, async (project) => {
    const layout = resolveMutationLayout(project, flags.layout);
    let nextProject: ProjectModel;
    if (action.kind === "add") {
      const specs = parseStoreSpecs(JSON.parse(await readFile(storeSpecsPath, "utf8")));
      nextProject = addScreenToProject(project, layout.id, specs, action.options);
    } else if (action.kind === "rm") {
      nextProject = removeScreenFromProject(project, layout.id, action.id, {
        cascadeVariants: action.cascadeVariants,
      });
    } else {
      nextProject = reorderScreenInProject(project, layout.id, action.id, action.to);
    }

    const changes = action.kind === "rm"
      ? describeScreenChanges(layout.screens, getLayout(nextProject, layout.id).screens)
      : [];
    return { project: nextProject, value: { layoutId: layout.id, changes } };
  }, lockOptions);
  const { layoutId, changes } = updated.value;
  return [formatScreenList(updated.project, layoutId), ...changes].join("\n");
}
