// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { ProjectMigrationPlan } from "@screenshot-studio/core/model";
import { readJsonBody, responseError, responseErrorMessage } from "@web/lib/json-response";

/** What `GET /api/project` says about a project saved with an older schema version. */
export interface ProjectMigrationNotice {
  projectId: string;
  /** The quoted ETag of the file the plan was made for; the update is refused if the file moved on. */
  revision: string;
  plan: ProjectMigrationPlan;
  message: string;
}

/** Thrown by the Workspace resource load so Workspace asks before anything is written. */
export class ProjectMigrationRequired extends Error {
  constructor(readonly notice: ProjectMigrationNotice) {
    super(notice.message);
    this.name = "ProjectMigrationRequired";
  }
}

function isMigrationPlan(value: unknown): value is ProjectMigrationPlan {
  if (typeof value !== "object" || value === null) return false;
  const plan = value as Record<string, unknown>;
  return typeof plan.fromVersion === "number"
    && typeof plan.toVersion === "number"
    && Array.isArray(plan.steps)
    && plan.steps.every((step: unknown) => typeof step === "object" && step !== null
      && typeof (step as Record<string, unknown>).from === "number"
      && typeof (step as Record<string, unknown>).to === "number"
      && typeof (step as Record<string, unknown>).description === "string");
}

/** The migration notice in a project response, or null for any other response. Leaves the body unread. */
export async function readProjectMigrationNotice(response: Response): Promise<ProjectMigrationNotice | null> {
  if (response.status !== 422) return null;
  const body = await readJsonBody(response.clone());
  const revision = response.headers.get("etag");
  const projectId = response.headers.get("x-project-id")?.trim();
  if (body.code !== "project-migration-required" || !isMigrationPlan(body.migration) || !revision || !projectId) {
    return null;
  }
  return {
    projectId,
    revision,
    plan: body.migration,
    message: responseErrorMessage(body, "This project needs an update before it opens."),
  };
}

/**
 * Persists the update the person confirmed. `changed` means the file changed after the notice was
 * read, so nothing was written and the caller loads the project again to show the current state.
 */
export async function migrateActiveProject(
  notice: Pick<ProjectMigrationNotice, "projectId" | "revision">,
  fetchImpl: typeof fetch = fetch,
): Promise<"migrated" | "changed"> {
  const response = await fetchImpl("/api/project/migrate", {
    method: "POST",
    headers: { "if-match": notice.revision, "x-project-id": notice.projectId },
  });
  if (response.status === 412) return "changed";
  if (!response.ok) throw await responseError(response, `Failed to update the project (${response.status})`);
  return "migrated";
}
