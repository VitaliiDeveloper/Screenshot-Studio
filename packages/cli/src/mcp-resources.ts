// SPDX-License-Identifier: Apache-2.0
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { loadProjectSnapshot } from "./project-io.js";
import { runSchemaCommand } from "./schema-command.js";

/**
 * Read-only resources: the project schema and the current project document. A client can attach them
 * as context without a tool call; they change nothing and are also served in `--read-only` mode.
 */

export const PROJECT_SCHEMA_URI = "screenshot-studio://schema/app-store-screenshots.schema.json";
export const PROJECT_DOCUMENT_URI = "screenshot-studio://project/app-store-screenshots.json";

export function registerMcpResources(
  server: McpServer,
  options: {
    /** The project the document resource shows: the pinned one, or the server folder's. */
    projectPath: () => string;
    /** Turns a load or parse failure into the same readable message the tools return. */
    errorMessage: (error: unknown) => string;
  },
): void {
  server.registerResource("project-schema", PROJECT_SCHEMA_URI, {
    title: "Project schema",
    description: "JSON Schema of app-store-screenshots.json, generated from the strict schema. check_project stays the authoritative validation; get_project_schema adds the rules a JSON Schema cannot express.",
    mimeType: "application/schema+json",
  }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "application/schema+json", text: runSchemaCommand([], {}) }],
  }));

  server.registerResource("project-document", PROJECT_DOCUMENT_URI, {
    title: "Project document",
    description: "The current app-store-screenshots.json, validated, as the pinned project (or the server folder's project) holds it now. Read-only: change it with the edit tools. `_meta` carries its path and revision.",
    mimeType: "application/json",
  }, async (uri) => {
    let projectPath: string;
    let snapshot: Awaited<ReturnType<typeof loadProjectSnapshot>>;
    try {
      projectPath = options.projectPath();
      snapshot = await loadProjectSnapshot(projectPath);
    } catch (error) {
      throw new Error(options.errorMessage(error), { cause: error });
    }
    return {
      contents: [{
        uri: uri.href,
        mimeType: "application/json",
        text: `${JSON.stringify(snapshot.project, null, 2)}\n`,
        _meta: { projectPath, revision: snapshot.revision },
      }],
    };
  });
}
