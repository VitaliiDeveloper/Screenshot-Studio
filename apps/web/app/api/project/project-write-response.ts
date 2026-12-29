// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { ProjectValidationError } from "@screenshot-studio/core/model";
import { ProjectPathError, ProjectRevisionConflictError } from "@screenshot-studio/core/storage";
import { jsonError } from "@web/lib/api-error-response.server.js";
import { projectLockErrorResponse } from "@web/lib/session/project-session.server.js";

/** Responses shared by the routes that replace the project document: save and migrate. */

export function quotedRevision(revision: string): string {
  return `"${revision}"`;
}

export function revisionConflictResponse(expectedRevision: string, actualRevision: string): Response {
  return Response.json({
    error: "Project changed on disk; reload it before saving again",
    expectedRevision,
    actualRevision,
  }, {
    status: 412,
    headers: { etag: actualRevision },
  });
}

export function projectWriteErrorResponse(error: unknown): Response {
  if (error instanceof ProjectRevisionConflictError) {
    return revisionConflictResponse(
      quotedRevision(error.expected),
      quotedRevision(error.actual),
    );
  }
  if (error instanceof ProjectValidationError) return jsonError(422, error.message);
  const status = error instanceof ProjectPathError ? 400 : 500;
  const message = error instanceof Error ? error.message : String(error);
  return projectLockErrorResponse(error) ?? jsonError(status, message);
}
