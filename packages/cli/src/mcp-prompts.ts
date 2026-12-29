// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { GetPromptResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { CRITIQUE, MAKE_IT_SELL, TRANSLATE, WRITE_STORE_COPY } from "@screenshot-studio/core/agent-prompts";
import type { GuideName } from "./mcp-guide.js";

/**
 * Starter prompts a person picks from the MCP client's menu, with the editor Agent panel's wording.
 * Match a reference is left out: prompt arguments are strings, and no tool shows the model an image.
 */

function startFrom(guide: GuideName, request: string): GetPromptResult {
  return {
    messages: [{
      role: "user",
      content: { type: "text", text: `First call get_guide with guide "${guide}" and follow it.\n\n${request}` },
    }],
  };
}

/** A read-only server offers only the critic, as it registers only the tools that never write. */
export function registerMcpPrompts(server: McpServer, readOnly: boolean): void {
  if (!readOnly) registerEditPrompts(server);

  // A read-only server has no export_screenshots, and the guides forbid judging the look from JSON.
  const scope = readOnly
    ? "This server has no export tool, so you cannot look at the set: say so first, then review only what the read tools show (copy, slide order, check issues), not the look."
    : "You may export and check the set, but call no tool that edits the project.";
  server.registerPrompt("critique", {
    title: CRITIQUE.label,
    description: "A read-only critic review of the screenshot set: findings and fixes, no edits.",
  }, () => startFrom("critic", `${CRITIQUE.request} I asked for this review. Stay read-only. ${scope}`));
}

function registerEditPrompts(server: McpServer): void {
  server.registerPrompt("make_it_sell", {
    title: MAKE_IT_SELL.label,
    description: "Show what the product does with a screenshot set tailored to the store listing or web page.",
  }, () => startFrom("art-direction", MAKE_IT_SELL.request));

  server.registerPrompt("write_store_copy", {
    title: WRITE_STORE_COPY.label,
    description: "Rewrite the headlines and sublines as outcome-first store copy; only the text changes.",
  }, () => startFrom("art-direction", WRITE_STORE_COPY.request));

  server.registerPrompt("translate", {
    title: TRANSLATE.label,
    description: "Translate the screenshot set into another locale, following the translation guide.",
    argsSchema: {
      locale: z.string().trim().min(1).max(64).regex(/^[^\r\n]*$/, "Use one line.")
        .describe("Target locale, such as de or pt-BR."),
    },
  }, ({ locale }) => startFrom("translation", TRANSLATE.request(locale)));
}
