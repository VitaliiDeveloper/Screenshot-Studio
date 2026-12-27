// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { CallToolResult, ServerNotification, ServerRequest, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

export type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>;
export type ToolOutput = string | CallToolResult;

export interface McpToolContext {
  server: McpServer;
  storeSpecsPath: string;
  /** The project file a call targets, resolved the way `--project` resolves it. */
  projectPath(args: { project?: string }): string;
  register<Shape extends z.ZodRawShape>(
    name: string,
    config: { title: string; description: string; annotations: ToolAnnotations },
    shape: Shape,
    run: (args: z.infer<z.ZodObject<Shape>> & { project?: string }, extra: ToolExtra) => Promise<ToolOutput>,
  ): void;
}

export const layoutArg = z.string().min(1).optional()
  .describe("Layout id or name. Edits need it when the project has more than one layout; reads default to the preferred export layout.");
export const screenArg = z.string().min(1).describe("Screen id, as inspect_project lists it.");
export const elementArg = z.string().min(1).describe("Element id, as list_elements lists it.");

export const READ_ONLY: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };

export function jsonResult(value: unknown): CallToolResult {
  const text = JSON.stringify(value, null, 2);
  return value && typeof value === "object" && !Array.isArray(value)
    ? { content: [{ type: "text", text }], structuredContent: value as Record<string, unknown> }
    : { content: [{ type: "text", text }] };
}

/** Typed arguments become CLI flags; undefined and false ones stay absent, as an omitted flag would. */
export function cliFlags(values: Record<string, string | boolean | number | undefined>): Record<string, string> {
  const flags: Record<string, string> = {};
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined || value === false) continue;
    flags[name] = value === true ? "true" : String(value);
  }
  return flags;
}
