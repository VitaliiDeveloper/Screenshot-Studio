// SPDX-License-Identifier: Apache-2.0
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { SCREEN_DEVICES_BY_PLATFORM } from "@screenshot-studio/core/model";
import { runElementCommand } from "./element-commands.js";
import { runLocaleCommand } from "./locale-commands.js";
import { cliFlags, elementArg, layoutArg, screenArg, type McpToolContext } from "./mcp-tool-support.js";
import { runPublishingCommand } from "./publishing-commands.js";
import { runScreenCommand } from "./screen-commands.js";
import { runTemplateCommand } from "./template-commands.js";
import { runThemeCommand } from "./theme-commands.js";

/**
 * Project edits. Each tool hands its typed arguments to the CLI runner of the same command, which
 * resolves the layout, takes the project mutation lock, and writes only a strict-schema-valid
 * document; nothing here writes the project file itself.
 */

const EDIT: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const IDEMPOTENT_EDIT: ToolAnnotations = { ...EDIT, idempotentHint: true };
const REMOVAL: ToolAnnotations = { ...EDIT, destructiveHint: true, idempotentHint: false };

const PLATFORMS = Object.keys(SCREEN_DEVICES_BY_PLATFORM) as [keyof typeof SCREEN_DEVICES_BY_PLATFORM, ...(keyof typeof SCREEN_DEVICES_BY_PLATFORM)[]];
const DEVICES = [...new Set(Object.values(SCREEN_DEVICES_BY_PLATFORM).flat())] as [string, ...string[]];
const ADDABLE_ELEMENT_TYPES = ["text", "shape", "screenshot", "image", "icon", "device-frame"] as const;

const jsonObject = (description: string) => z.record(z.string(), z.unknown()).describe(description);
const direction = z.enum(["ltr", "rtl"]);
const allSizes = z.boolean().optional()
  .describe("Apply to the same element on every exact store size of the screen's slot.");
const source = z.enum(["project", "built-in", "pack"]).optional()
  .describe("Where the id comes from: a project file (default), a built-in, or a pack.");

function sourceFlags(value: "project" | "built-in" | "pack" | undefined): Record<string, string> {
  return value === "built-in" ? { "built-in": "true" } : value === "pack" ? { pack: "true" } : {};
}

export function registerMcpEditTools(context: McpToolContext): void {
  const { register, storeSpecsPath } = context;
  const projectPath = (args: { project?: string }) => context.projectPath(args);

  register("set_element_text", {
    title: "Set element text",
    description: "Replace the content of a text element, like `element text`.",
    annotations: IDEMPOTENT_EDIT,
  }, { screen: screenArg, element: elementArg, text: z.string().describe("New content; may be empty."), allSizes, layout: layoutArg }, async (args) => (
    runElementCommand(projectPath(args), ["text", args.screen, args.element, args.text], cliFlags({ layout: args.layout, "all-sizes": args.allSizes }))
  ));

  register("update_element", {
    title: "Update element",
    description: "Merge a patch into one element, like `element set --json`. Only the fields its type allows are accepted (get_element shows them); null removes an optional field. With allSizes, only x, y, width, and height.",
    annotations: IDEMPOTENT_EDIT,
  }, {
    screen: screenArg,
    element: elementArg,
    patch: jsonObject("Fields to change, such as {\"color\":\"#FFFFFF\",\"size\":64}."),
    allSizes,
    layout: layoutArg,
  }, async (args) => (
    runElementCommand(projectPath(args), ["set", args.screen, args.element], cliFlags({
      layout: args.layout, "all-sizes": args.allSizes, json: JSON.stringify(args.patch),
    }))
  ));

  register("add_element", {
    title: "Add element",
    description: "Add an element to a screen with the type's defaults and optional initial fields, like `element add`. Image and screenshot paths must be existing images inside the project folder.",
    annotations: EDIT,
  }, {
    screen: screenArg,
    type: z.enum(ADDABLE_ELEMENT_TYPES),
    props: jsonObject("Initial fields, such as {\"content\":\"Track every run\",\"y\":120}.").optional(),
    layout: layoutArg,
  }, async (args) => (
    runElementCommand(projectPath(args), ["add", args.screen], cliFlags({
      layout: args.layout, type: args.type, json: args.props === undefined ? undefined : JSON.stringify(args.props),
    }))
  ));

  register("remove_element", {
    title: "Remove element",
    description: "Remove one element from a screen, like `element rm`.",
    annotations: REMOVAL,
  }, { screen: screenArg, element: elementArg, layout: layoutArg }, async (args) => (
    runElementCommand(projectPath(args), ["rm", args.screen, args.element], cliFlags({ layout: args.layout }))
  ));

  register("add_screen", {
    title: "Add screen",
    description: "Append a screen for a platform, device, and locale at the store's lead size (or `size`), like `screen add`.",
    annotations: EDIT,
  }, {
    platform: z.enum(PLATFORMS),
    device: z.enum(DEVICES).describe("Must belong to the platform, such as iphone for apple or phone for android."),
    locale: z.string().min(1),
    id: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
    direction: direction.optional(),
    size: z.string().min(1).optional().describe("Store size id from store-specs.json; defaults to the lead size."),
    layout: layoutArg,
  }, async (args) => (
    runScreenCommand(projectPath(args), storeSpecsPath, ["add"], cliFlags({
      platform: args.platform, device: args.device, locale: args.locale, id: args.id, name: args.name,
      direction: args.direction, size: args.size, layout: args.layout,
    }))
  ));

  register("remove_screen", {
    title: "Remove screen",
    description: "Remove a screen, like `screen rm`. A primary screen with exact-size variants needs cascade to remove them too.",
    annotations: REMOVAL,
  }, {
    screen: screenArg,
    cascade: z.boolean().optional().describe("Also remove the screen's exact-size variants."),
    layout: layoutArg,
  }, async (args) => (
    runScreenCommand(projectPath(args), storeSpecsPath, ["rm", args.screen], cliFlags({ cascade: args.cascade, layout: args.layout }))
  ));

  register("reorder_screen", {
    title: "Reorder screen",
    description: "Move a screen to a 1-based position, like `screen reorder --to`.",
    annotations: IDEMPOTENT_EDIT,
  }, {
    screen: screenArg,
    position: z.number().int().min(1).describe("1-based position among the layout's screens (inspect_project shows positions)."),
    layout: layoutArg,
  }, async (args) => (
    runScreenCommand(projectPath(args), storeSpecsPath, ["reorder", args.screen], cliFlags({ to: args.position, layout: args.layout }))
  ));

  register("set_screen_background", {
    title: "Set screen background",
    description: "Replace a screen's background, like `screen set --background`; it must match the schema's background (get_screen shows the current one).",
    annotations: IDEMPOTENT_EDIT,
  }, {
    screen: screenArg,
    background: jsonObject("Background object, such as {\"type\":\"solid\",\"color\":\"#101820\"}."),
    layout: layoutArg,
  }, async (args) => (
    runScreenCommand(projectPath(args), storeSpecsPath, ["set", args.screen], cliFlags({
      background: JSON.stringify(args.background), layout: args.layout,
    }))
  ));

  register("copy_screen_to_locale", {
    title: "Copy screen to locale",
    description: "Copy a screen into another locale of the layout, like `screen copy --locale`.",
    annotations: EDIT,
  }, { screen: screenArg, locale: z.string().min(1), layout: layoutArg }, async (args) => (
    runScreenCommand(projectPath(args), storeSpecsPath, ["copy", args.screen], cliFlags({ locale: args.locale, layout: args.layout }))
  ));

  register("add_locale", {
    title: "Add locale",
    description: "Add a locale by copying every screen of an existing one, like `locale add --from`. Translate the copied text afterwards.",
    annotations: EDIT,
  }, {
    locale: z.string().min(1).describe("New locale code, such as de or pt-BR."),
    from: z.string().min(1).describe("Existing locale to copy."),
    direction: direction.optional(),
    layout: layoutArg,
  }, async (args) => (
    runLocaleCommand(projectPath(args), ["add", args.locale], cliFlags({ from: args.from, direction: args.direction, layout: args.layout }))
  ));

  register("set_locale_direction", {
    title: "Set locale direction",
    description: "Set a locale's text direction, like `locale direction --to`.",
    annotations: IDEMPOTENT_EDIT,
  }, { locale: z.string().min(1), direction, layout: layoutArg }, async (args) => (
    runLocaleCommand(projectPath(args), ["direction", args.locale], cliFlags({ to: args.direction, layout: args.layout }))
  ));

  register("remove_locale", {
    title: "Remove locale",
    description: "Remove a locale and all of its screens, like `locale rm`.",
    annotations: REMOVAL,
  }, { locale: z.string().min(1), layout: layoutArg }, async (args) => (
    runLocaleCommand(projectPath(args), ["rm", args.locale], cliFlags({ layout: args.layout }))
  ));

  register("apply_theme", {
    title: "Apply theme",
    description: "Apply a project theme or a design pack to a layout, like `theme set`. list_themes shows the ids and their sources.",
    annotations: IDEMPOTENT_EDIT,
  }, { id: z.string().min(1), source, layout: layoutArg }, async (args) => (
    runThemeCommand(projectPath(args), ["set", args.id], { ...sourceFlags(args.source), ...cliFlags({ layout: args.layout }) })
  ));

  register("add_template", {
    title: "Add template",
    description: "Append screens from a screen template or template pack in one locale, like `template add`. list_templates shows the ids.",
    annotations: EDIT,
  }, { id: z.string().min(1), locale: z.string().min(1), source, layout: layoutArg }, async (args) => (
    runTemplateCommand(projectPath(args), storeSpecsPath, ["add", args.id], {
      ...sourceFlags(args.source), ...cliFlags({ locale: args.locale, layout: args.layout }),
    })
  ));

  register("set_publishing_ids", {
    title: "Set store app identifiers",
    description: "Set the store app identifiers `screenshots upload` targets, like `publishing set`. Identifiers only: credentials never enter the project, and upload stays a human-only command.",
    annotations: IDEMPOTENT_EDIT,
  }, {
    googlePackage: z.string().min(1).optional().describe("Google Play package name, such as com.example.app."),
    appleAppId: z.string().min(1).optional().describe("Numeric App Store Connect Apple ID."),
  }, async (args) => (
    runPublishingCommand(projectPath(args), ["set"], cliFlags({
      "google-package": args.googlePackage, "apple-app-id": args.appleAppId, json: true,
    }))
  ));
}
