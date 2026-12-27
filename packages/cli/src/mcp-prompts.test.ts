// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { ErrorCode, type TextContent } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it } from "vitest";
import { CRITIQUE, MAKE_IT_SELL, TRANSLATE, WRITE_STORE_COPY } from "@screenshot-studio/core/agent-prompts";
import { call, cleanupMcpTests, connect } from "./mcp-test-support.js";

afterEach(cleanupMcpTests);

describe("prompts", () => {
  it("lists the panel's starters on a writable server and only the critic on a read-only one", async () => {
    const { prompts } = await (await connect()).listPrompts();
    expect(prompts.map(({ name, title }) => [name, title])).toEqual([
      ["make_it_sell", "Make it sell"],
      ["write_store_copy", "Write store copy"],
      ["translate", "Translate"],
      ["critique", "Critique my set"],
    ]);
    expect(prompts.find((prompt) => prompt.name === "translate")?.arguments)
      .toEqual([{ name: "locale", description: "Target locale, such as de or pt-BR.", required: true }]);
    expect(prompts.filter((prompt) => prompt.name !== "translate").map((prompt) => prompt.arguments)).toEqual([undefined, undefined, undefined]);

    const readOnly = await (await connect({ readOnly: true })).listPrompts();
    expect(readOnly.prompts.map((prompt) => prompt.name)).toEqual(["critique"]);
  });

  it("opens each prompt with the guide get_guide serves for it, then the panel's request", async () => {
    const client = await connect();
    const cases = [
      ["make_it_sell", {}, "art-direction", MAKE_IT_SELL.request],
      ["write_store_copy", {}, "art-direction", WRITE_STORE_COPY.request],
      ["translate", { locale: " pt-BR " }, "translation", TRANSLATE.request("pt-BR")],
      ["critique", {}, "critic", CRITIQUE.request],
    ] as const;
    for (const [name, args, guide, request] of cases) {
      const { messages } = await client.getPrompt({ name, arguments: args });
      expect(messages.map((message) => message.role), name).toEqual(["user"]);
      const { text } = messages[0]!.content as TextContent;
      expect(text.startsWith(`First call get_guide with guide "${guide}" and follow it.\n\n${request}`), text).toBe(true);
      expect((await call(client, "get_guide", { guide })).isError, guide).toBeFalsy();
    }

    const { messages } = await client.getPrompt({ name: "critique" });
    expect((messages[0]!.content as TextContent).text).toMatch(/Stay read-only\. You may export and check the set, but call no tool that edits the project\.$/);
  });

  it("does not offer an export the read-only server lacks", async () => {
    const client = await connect({ readOnly: true });
    expect((await client.listTools()).tools.map((tool) => tool.name)).not.toContain("export_screenshots");
    const text = ((await client.getPrompt({ name: "critique" })).messages[0]!.content as TextContent).text;
    expect(text).toContain("Stay read-only. This server has no export tool, so you cannot look at the set: say so first");
    expect(text).not.toMatch(/may export|export_screenshots/);
  });

  it("refuses a translate request without one usable locale", async () => {
    const client = await connect();
    const invalid: Record<string, string>[] = [{}, { locale: "" }, { locale: "   " }, { locale: "de\nfr" }, { locale: "x".repeat(65) }];
    for (const args of invalid) {
      await expect(client.getPrompt({ name: "translate", arguments: args }), JSON.stringify(args))
        .rejects.toMatchObject({ code: ErrorCode.InvalidParams, message: expect.stringContaining("Invalid arguments for prompt translate") });
    }
  });
});
