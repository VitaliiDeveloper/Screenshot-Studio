// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { writeFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempRoot } from "@screenshot-studio/core/test-support";
import { PROJECT_DOCUMENT_URI, PROJECT_SCHEMA_URI } from "./mcp-resources.js";
import { call, cleanupMcpTests, connect, projectFolder, saved } from "./mcp-test-support.js";

afterEach(cleanupMcpTests);

function textContent(contents: Array<{ uri: string; text?: unknown; blob?: unknown }>): string {
  const [first] = contents;
  if (typeof first?.text !== "string") throw new Error("expected a text resource");
  return first.text;
}

describe("resources", () => {
  it("lists the schema and the project document, also in read-only mode", async () => {
    const { projectPath } = await projectFolder();
    for (const readOnly of [false, true]) {
      const client = await connect({ project: projectPath, readOnly });
      const { resources } = await client.listResources();
      expect(resources.map(({ uri, mimeType }) => [uri, mimeType]).sort()).toEqual([
        [PROJECT_DOCUMENT_URI, "application/json"],
        [PROJECT_SCHEMA_URI, "application/schema+json"],
      ]);
    }
  });

  it("serves the generated JSON Schema", async () => {
    const client = await connect();
    const result = await client.readResource({ uri: PROJECT_SCHEMA_URI });
    expect(JSON.parse(textContent(result.contents))).toMatchObject({ type: "object", additionalProperties: false });
  });

  it("serves the current document with its path and revision, following edits", async () => {
    const { projectPath } = await projectFolder();
    const client = await connect({ project: projectPath });
    const before = await client.readResource({ uri: PROJECT_DOCUMENT_URI });
    expect(JSON.parse(textContent(before.contents))).toEqual(await saved(projectPath));
    expect(before.contents[0]!._meta).toMatchObject({ projectPath, revision: expect.stringMatching(/^[a-f0-9]{64}$/) });

    await call(client, "set_element_text", { screen: "hero", element: "title", text: "Changed" });
    const after = await client.readResource({ uri: PROJECT_DOCUMENT_URI });
    expect(JSON.parse(textContent(after.contents)).layouts[0].screens[0].elements[0].content).toBe("Changed");
    expect(after.contents[0]!._meta?.revision).not.toBe(before.contents[0]!._meta?.revision);
  });

  it("reads the server folder's project when not pinned", async () => {
    const { dir } = await projectFolder();
    const client = await connect({ cwd: dir });
    const result = await client.readResource({ uri: PROJECT_DOCUMENT_URI });
    expect(JSON.parse(textContent(result.contents)).meta).toEqual({ name: "MCP", schemaVersion: 1 });
  });

  it("fails readably for a missing or invalid project", async () => {
    const empty = await makeTempRoot("mcp-resource-empty-");
    await expect((await connect({ cwd: empty })).readResource({ uri: PROJECT_DOCUMENT_URI })).rejects.toThrow(/No app-store-screenshots\.json/);
    const { projectPath } = await projectFolder();
    await writeFile(projectPath, "{ not json");
    await expect((await connect({ project: projectPath })).readResource({ uri: PROJECT_DOCUMENT_URI })).rejects.toThrow();
  });
});
