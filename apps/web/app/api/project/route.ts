// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { parseProject, ProjectValidationError } from "@screenshot-studio/core/model";
import {
  readIdentifiedProjectSnapshot,
  readMigratableProjectSnapshot,
  withProjectMutation,
  writeProjectConditionalAtomic,
} from "@screenshot-studio/core/storage";
import { reconcileCaptureImport } from "@screenshot-studio/cli/capture-import-recovery";
import { withAgentRunFence } from "@web/lib/agents/agent-run-guard.server.js";
import { isStrongQuotedETag } from "@web/lib/http-etag.js";
import {
  withManagedProjectMutationGuard,
  withManagedProjectReadGuard,
} from "@web/lib/managed-projects/managed-project-mutation-guard.server.js";
import { withActiveProjectSession } from "@web/lib/session/project-session.server.js";
import { jsonError } from "@web/lib/api-error-response.server.js";
import { projectWriteErrorResponse, quotedRevision, revisionConflictResponse } from "./project-write-response.js";

/**
 * The editor's only persistence channel: the browser reads/writes the same on-disk
 * app-store-screenshots.json the CLI and /render use. PUT validates with the same strict core model,
 * then compares and writes inside the shared mutation coordinator so stale editor state cannot win.
 * Dev-only, local, self-hosted; arbitrary local file read is acceptable here (same as /render).
 */
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return withActiveProjectSession(req, async (session) => {
    return withManagedProjectReadGuard(session, async () => {
      try {
        const snapshot = await readMigratableProjectSnapshot(session.projectPath);
        const headers = {
          etag: quotedRevision(snapshot.revision),
          "x-project-id": session.projectId,
        };
        // The migrated document stays on the server: the editor asks first, then POSTs /api/project/migrate.
        if (snapshot.migration) {
          const { fromVersion, toVersion } = snapshot.migration;
          return Response.json({
            error: `This project uses schema version ${fromVersion}. Update it to version ${toVersion} to open it.`,
            code: "project-migration-required",
            migration: snapshot.migration,
          }, { status: 422, headers: { ...headers, "cache-control": "no-store" } });
        }
        // The open editor polls with its revision to notice writes made outside it.
        if (req.headers.get("if-none-match") === headers.etag) {
          return new Response(null, { status: 304, headers });
        }
        return Response.json(snapshot.project, { headers });
      } catch (err) {
        const status = err instanceof ProjectValidationError ? 422 : 404;
        return jsonError(status, (err as Error).message);
      }
    });
  });
}

export async function PUT(req: Request): Promise<Response> {
  const expectedRevision = req.headers.get("if-match");
  if (expectedRevision === null) {
    return jsonError(428, "If-Match is required to save the project");
  }
  if (!isStrongQuotedETag(expectedRevision)) {
    return jsonError(400, "If-Match must be one strong quoted ETag");
  }

  function identityError(projectId: string): Response | undefined {
    const expectedProjectId = req.headers.get("x-project-id")?.trim();
    if (!expectedProjectId) return jsonError(428, "X-Project-Id is required to save the project");
    if (expectedProjectId !== projectId) return jsonError(409, "Active project changed; reload it before saving again");
  }

  return withActiveProjectSession(req, async (session) => {
    const { projectId, projectPath } = session;
    const mismatch = identityError(projectId);
    if (mismatch) return mismatch;
    return withAgentRunFence(projectPath, async () => {
      let project;
      try {
        project = parseProject(await req.json());
      } catch (err) {
        return jsonError(400, (err as Error).message);
      }

      try {
        return await withManagedProjectMutationGuard(session, () => withProjectMutation(projectPath, async () => {
          await reconcileCaptureImport(projectPath);
          const current = await readIdentifiedProjectSnapshot(projectPath, {
            expectedRevision: expectedRevision.slice(1, -1),
          });
          const persisted = await writeProjectConditionalAtomic(projectPath, project, current);
          return Response.json(persisted.project, {
            headers: { etag: quotedRevision(persisted.revision) },
          });
        }));
      } catch (error) {
        return projectWriteErrorResponse(error);
      }
    });
  }, {
    onInvalidSnapshot(projectId, revision) {
      const mismatch = identityError(projectId);
      if (mismatch) return mismatch;
      const actualRevision = quotedRevision(revision);
      if (expectedRevision !== actualRevision) return revisionConflictResponse(expectedRevision, actualRevision);
    },
  });
}
