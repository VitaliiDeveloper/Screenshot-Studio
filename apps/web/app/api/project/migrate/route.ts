// SPDX-License-Identifier: Apache-2.0
import { ProjectValidationError } from "@screenshot-studio/core/model";
import { migrateProjectFile } from "@screenshot-studio/cli/project-migration-service";
import { withAgentRunFence } from "@web/lib/agents/agent-run-guard.server.js";
import { isStrongQuotedETag } from "@web/lib/http-etag.js";
import { withManagedProjectMutationGuard } from "@web/lib/managed-projects/managed-project-mutation-guard.server.js";
import { withActiveProjectSession } from "@web/lib/session/project-session.server.js";
import { jsonError } from "@web/lib/api-error-response.server.js";
import { projectWriteErrorResponse, quotedRevision } from "@web/app/api/project/project-write-response.js";

/**
 * Persists a schema migration the person confirmed in the editor. It runs the same locked transaction
 * as `screenshots migrate` and is fenced like a save: `If-Match` names the revision whose migration
 * the dialog showed, so a file that changed meanwhile answers 412 without being written.
 */
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  const expectedRevision = req.headers.get("if-match");
  if (expectedRevision === null) {
    return jsonError(428, "If-Match is required to update the project");
  }
  if (!isStrongQuotedETag(expectedRevision)) {
    return jsonError(400, "If-Match must be one strong quoted ETag");
  }

  return withActiveProjectSession(req, async (session) => {
    const { projectId, projectPath } = session;
    const expectedProjectId = req.headers.get("x-project-id")?.trim();
    if (!expectedProjectId) {
      return jsonError(428, "X-Project-Id is required to update the project");
    }
    if (expectedProjectId !== projectId) {
      return jsonError(409, "Active project changed; reload it before updating it");
    }
    return withAgentRunFence(projectPath, async () => {
      try {
        const result = await withManagedProjectMutationGuard(session, () => migrateProjectFile(projectPath, {
          expectedRevision: expectedRevision.slice(1, -1),
        }));
        return Response.json({
          migrated: result.written,
          fromVersion: result.plan?.fromVersion ?? null,
          toVersion: result.plan?.toVersion ?? null,
        }, { headers: { etag: quotedRevision(result.revision) } });
      } catch (error) {
        if (error instanceof ProjectValidationError) return jsonError(422, error.message);
        return projectWriteErrorResponse(error);
      }
    });
  });
}
