// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { SCREEN_DEVICES_BY_PLATFORM } from "@screenshot-studio/core/model";
import { GEOMETRY_FIELDS, runElementCommand } from "./element-commands.js";
import { runLayoutCommand } from "./layout-commands.js";
import { runLocaleCommand } from "./locale-commands.js";
import { cliFlags, elementArg, layoutArg, screenArg, type McpToolContext } from "./mcp-tool-support.js";
import { runProjectCommand } from "./project-commands.js";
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
  .describe("Apply to the same element on every export size of the screen's slot.");
const source = z.enum(["project", "built-in", "pack"]).optional()
  .describe("Where the id comes from: a project file (default), a built-in, or a pack.");

const sizeArg = z.string().min(1).describe("Export size ID from store-specs.json, such as 6.9 for iPhone or desktop-1920 for Web desktop.");
const layoutRef = z.string().min(1).describe("Layout id or name, as inspect_project lists it.");
const layoutMode = z.enum(["isolated", "connected"]);

function sourceFlags(value: "project" | "built-in" | "pack" | undefined): Record<string, string> {
  return value === "built-in" ? { "built-in": "true" } : value === "pack" ? { pack: "true" } : {};
}

export function registerMcpEditTools(context: McpToolContext): void {
  const { register, storeSpecsPath } = context;
  const projectPath = (args: { project?: string }) => context.projectPath(args);

  register("rename_project", {
    title: "Rename project",
    description: "Change the project display name. The folder and file names stay the same.",
    annotations: IDEMPOTENT_EDIT,
  }, { name: z.string().trim().min(1) }, async (args) => (
    runProjectCommand(projectPath(args), ["rename", args.name])
  ));

  register("set_element_text", {
    title: "Set element text",
    description: "Replace the content of a text element, like `element text`. With markup, brackets set the colour highlights: \"Track your [sleep]\" highlights \"sleep\". Prefer this to writing fragment offsets with update_element.",
    annotations: IDEMPOTENT_EDIT,
  }, {
    screen: screenArg,
    element: elementArg,
    text: z.string().describe("New content; may be empty."),
    markup: z.boolean().optional()
      .describe("Read text as bracket markup: [word] is a highlight; \\[, \\] and \\\\ are literal characters. Without markup the layer's highlights follow the edit."),
    colors: z.array(z.string()).optional()
      .describe("Highlight colours in order, as hex such as #FFD60A; the last one repeats. Default: the layer's own highlight colours in order, then those of the layers it pairs with in the base locale and on the primary size. Needs markup."),
    allSizes,
    layout: layoutArg,
  }, async (args) => (
    runElementCommand(projectPath(args), ["text", args.screen, args.element, args.text], cliFlags({
      layout: args.layout, "all-sizes": args.allSizes, markup: args.markup, color: args.colors?.join(","),
    }))
  ));

  register("update_element", {
    title: "Update element",
    description: `Merge a patch into one element. Use get_element to inspect it. Set an optional field to null to remove it. With allSizes, only ${GEOMETRY_FIELDS.join(", ")} are allowed.`,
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
    description: "Append a screen for a platform, device, and locale at the device's lead size (or `size`), like `screen add`.",
    annotations: EDIT,
  }, {
    platform: z.enum(PLATFORMS),
    device: z.enum(DEVICES).describe("Must belong to the platform, such as desktop for web, iphone for apple or phone for android."),
    locale: z.string().min(1),
    id: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
    direction: direction.optional(),
    size: z.string().min(1).optional().describe("Export size ID from store-specs.json. Defaults to the device's lead size."),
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

  register("rename_screen", {
    title: "Rename screen",
    description: "Change one screen's display name by id. Its id and references stay the same.",
    annotations: IDEMPOTENT_EDIT,
  }, { screen: screenArg, name: z.string().trim().min(1), layout: layoutArg }, async (args) => (
    runScreenCommand(projectPath(args), storeSpecsPath, ["rename", args.screen, args.name], cliFlags({ layout: args.layout }))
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
    description: "Change all screens in a locale. Switching direction swaps left/right text alignment and mirrors the design by default. Use preserveGeometry to correct direction in place.",
    annotations: IDEMPOTENT_EDIT,
  }, {
    locale: z.string().min(1), direction, layout: layoutArg,
    preserveGeometry: z.boolean().optional().describe("Keep positions, rotations, gradients and shadows when changing text direction."),
  }, async (args) => (
    runLocaleCommand(projectPath(args), ["direction", args.locale], cliFlags({
      to: args.direction, layout: args.layout, "preserve-geometry": args.preserveGeometry,
    }))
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

  register("add_bezel", {
    title: "Add device bezel",
    description: "Add a device bezel group, like `element bezel`: a bezel image with a screenshot clipped to its screen area. Both are project images (import_asset brings one in). The screen area is detected from the bezel's transparent screen unless given; placement defaults to centered.",
    annotations: EDIT,
  }, {
    screen: screenArg,
    bezel: z.string().min(1).describe("Project-relative bezel image with a transparent screen, such as assets/bezel.png."),
    screenshot: z.string().min(1).describe("Project-relative image shown on the device screen."),
    screenArea: z.object({
      x: z.number().int().min(0),
      y: z.number().int().min(0),
      width: z.number().int().min(1),
      height: z.number().int().min(1),
    }).strict().optional().describe("Screen rectangle in bezel pixels, when detection fails."),
    screenRadius: z.number().min(0).optional().describe("Screen corner radius in bezel pixels."),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().positive().optional().describe("Group width on the artboard; height follows the bezel's aspect."),
    layout: layoutArg,
  }, async (args) => {
    const area = args.screenArea;
    return runElementCommand(projectPath(args), ["bezel", args.screen, args.bezel], cliFlags({
      screenshot: args.screenshot,
      "screen-area": area && `${area.x},${area.y},${area.width},${area.height}`,
      "screen-radius": args.screenRadius,
      x: args.x,
      y: args.y,
      width: args.width,
      layout: args.layout,
    }));
  });

  register("add_screen_size", {
    title: "Add screen size",
    description: "Add an export size variant to a primary screen, like `screen add-size --size`. store-specs.json lists the size ids per platform and device; the lead size is the primary screen itself.",
    annotations: EDIT,
  }, { screen: screenArg, size: sizeArg, layout: layoutArg }, async (args) => (
    runScreenCommand(projectPath(args), storeSpecsPath, ["add-size", args.screen], cliFlags({ size: args.size, layout: args.layout }))
  ));

  register("remove_screen_size", {
    title: "Remove screen size",
    description: "Remove an export size variant from a screen's family, like `screen rm-size --size`. When the family's sizes are independent and other screens carry the size too, cascade removes it from all of them.",
    annotations: REMOVAL,
  }, {
    screen: screenArg,
    size: sizeArg,
    cascade: z.boolean().optional().describe("Remove the size from every screen of the family that has it."),
    layout: layoutArg,
  }, async (args) => (
    runScreenCommand(projectPath(args), storeSpecsPath, ["rm-size", args.screen], cliFlags({
      size: args.size, cascade: args.cascade, layout: args.layout,
    }))
  ));

  register("sync_screen_sizes", {
    title: "Sync screen sizes",
    description: "Set whether a screen family's exact sizes are synchronized (every slot carries the same sizes) or independent, like `screen sync-sizes --mode`.",
    annotations: IDEMPOTENT_EDIT,
  }, {
    screen: screenArg,
    mode: z.enum(["synchronized", "independent"]),
    layout: layoutArg,
  }, async (args) => (
    runScreenCommand(projectPath(args), storeSpecsPath, ["sync-sizes", args.screen], cliFlags({ mode: args.mode, layout: args.layout }))
  ));

  register("fill_screen_sizes", {
    title: "Fill screen sizes",
    description: "Fill a primary screen's blank exact-size variants from its layers, like `screen fill-sizes`. Variants that already have layers are kept.",
    annotations: IDEMPOTENT_EDIT,
  }, { screen: screenArg, layout: layoutArg }, async (args) => (
    runScreenCommand(projectPath(args), storeSpecsPath, ["fill-sizes", args.screen], cliFlags({ layout: args.layout }))
  ));

  register("add_layout", {
    title: "Add layout",
    description: "Add a layout with one screen shaped like the preferred layout's first primary screen, like `layout add --mode`. Returns the layouts.",
    annotations: EDIT,
  }, {
    name: z.string().min(1),
    mode: layoutMode,
  }, async (args) => runLayoutCommand(projectPath(args), ["add", args.name], cliFlags({ mode: args.mode })));

  register("duplicate_layout", {
    title: "Duplicate layout",
    description: "Copy a layout with all of its screens, placed right after it, like `layout duplicate [--name]`. Returns the layouts.",
    annotations: EDIT,
  }, {
    layout: layoutRef,
    name: z.string().min(1).optional().describe("Name of the copy."),
  }, async (args) => runLayoutCommand(projectPath(args), ["duplicate", args.layout], cliFlags({ name: args.name })));

  register("rename_layout", {
    title: "Rename layout",
    description: "Rename a layout, like `layout rename`. Returns the layouts.",
    annotations: IDEMPOTENT_EDIT,
  }, { layout: layoutRef, name: z.string().min(1) }, async (args) => (
    runLayoutCommand(projectPath(args), ["rename", args.layout, args.name], {})
  ));

  register("set_layout_mode", {
    title: "Set layout mode",
    description: "Switch a layout between isolated screens and a connected canvas, like `layout mode --mode`. Returns the layouts.",
    annotations: IDEMPOTENT_EDIT,
  }, { layout: layoutRef, mode: layoutMode }, async (args) => (
    runLayoutCommand(projectPath(args), ["mode", args.layout], cliFlags({ mode: args.mode }))
  ));

  register("prefer_layout", {
    title: "Prefer layout",
    description: "Make a layout the preferred export layout, which reads and exports default to, like `layout prefer`. Returns the layouts.",
    annotations: IDEMPOTENT_EDIT,
  }, { layout: layoutRef }, async (args) => runLayoutCommand(projectPath(args), ["prefer", args.layout], {}));

  register("remove_layout", {
    title: "Remove layout",
    description: "Remove a layout and all of its screens, like `layout rm`. The last layout cannot be removed. Returns the layouts.",
    annotations: REMOVAL,
  }, { layout: layoutRef }, async (args) => runLayoutCommand(projectPath(args), ["rm", args.layout], {}));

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
