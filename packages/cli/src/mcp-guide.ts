// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { READ_ONLY, type McpToolContext } from "./mcp-tool-support.js";

/** The agent skill's task guides, served to clients that have the MCP server but not the skill. */

const GUIDES = ["art-direction", "critic", "translation"] as const;
export type GuideName = (typeof GUIDES)[number];

// Resolved from the CLI package, not from the store specs: `--store-specs` may point anywhere.
const packageRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const packagedSkill = join(packageRoot, "runtime", "skills", "screenshot-studio");
const skillRoot = existsSync(packagedSkill) ? packagedSkill : resolve(packageRoot, "../../skills/screenshot-studio");

const READ_ONLY_PREAMBLE = `Use this CLI guide for reference only. This server cannot edit, import, or export.
Use inspect_project, get_screen, list_elements, check_project, list_issues, and translation_status to review the project.
Read linked guides with get_guide. If you cannot open the exported PNGs, say so and review only copy, slide order, and check issues.`;

const PREAMBLE = `This guide is written for the \`screenshots\` CLI. Over MCP, prefer these tools to shell commands.
- export: export_screenshots. check (--render): check_project (render: true), list_issues.
- screen list, layout list, locale list, font list, publishing show: inspect_project. screen show: get_screen.
- project rename, layout rename, screen rename: rename_project, rename_layout, rename_screen.
- locale direction: set_locale_direction. Use preserveGeometry to switch direction without moving layers.
- screen add / rm / reorder: add_screen, remove_screen, reorder_screen. screen set --background: set_screen_background.
- element list / get: list_elements, get_element. element add / rm: add_element, remove_element.
- element text (--markup, --color): set_element_text (markup, colors). element set, element media: update_element.
- template list, template add: list_templates, add_template. theme list, theme set: list_themes, apply_theme.
- layout mode: set_layout_mode. locale add: add_locale. asset import: import_asset. font add: add_font_file, add_google_font.
- translate status / export / import: translation_status, export_translation, import_translation.
A project's AGENTS.md may not be loaded: get_project_schema gives the schema rules.
Where the guide links another guide file, call get_guide for it.
export_screenshots returns file paths, not images. If you cannot open those PNGs, say that you could not look at the result; do not judge the look from JSON.`;

export function registerMcpGuideTool(context: McpToolContext, readOnly: boolean): void {
  context.register("get_guide", {
    title: "Get guide",
    description: "Return a Screenshot Studio task guide. art-direction: product marketing for app stores and the web, headline copy, slide order, a livelier look, or restyling from a reference image. critic: a read-only review of the set, only when the user agrees. translation: localizing the copy.",
    annotations: READ_ONLY,
  }, { guide: z.enum(GUIDES) }, async (args) => ({
    content: [
      { type: "text", text: readOnly ? READ_ONLY_PREAMBLE : PREAMBLE },
      { type: "text", text: await readFile(join(skillRoot, "references", `${args.guide}.md`), "utf8") },
    ],
  }));
}
