// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { Project } from "@screenshot-studio/core/model";
import {
  getProjectPersistenceIdentity,
  getProjectRevision,
} from "@web/lib/clients/save-project.js";
import { isStrongQuotedETag } from "@web/lib/http-etag.js";
import { hasPendingProjectSave, withDrainedProjectSaves } from "./debounced-save.js";
import { editorStore } from "./editor-store.js";

/** How often a visible Workspace asks whether another writer changed the project file. */
export const EXTERNAL_CHANGE_POLL_MS = 2000;
/** Both the post-comparison check and background retries share the editor's save queue. */
export const EXTERNAL_CHANGE_TIMEOUT_MS = 5_000;

export type ExternalProjectChange = "unchanged" | "changed" | "conflict";

type ProjectProbeFetch = (init: RequestInit) => Promise<Response>;

const fetchProjectProbe: ProjectProbeFetch = (init) => fetch("/api/project", init);

/**
 * True only when the server read a valid project for the same identity at another revision. A
 * half-written or invalid file (422), another project, or a network failure all mean "not now".
 */
export async function projectChangedOnDisk(
  fetchProject: ProjectProbeFetch = fetchProjectProbe,
): Promise<boolean> {
  const identity = getProjectPersistenceIdentity();
  if (!identity) return false;
  const response = await fetchProject({
    cache: "no-store",
    signal: AbortSignal.timeout(EXTERNAL_CHANGE_TIMEOUT_MS),
    headers: { "if-none-match": identity.revision },
  });
  await response.body?.cancel();
  return response.status === 200
    && response.headers.get("x-project-id") === identity.projectId
    && response.headers.get("etag") !== identity.revision;
}

/**
 * Asked once after a run whose verdict never read the file. Unlike the poll, a missing file, an
 * invalid one and one that needs migration count too. A server error or no answer settles nothing,
 * so the editor keeps its copy and undo history.
 */
export async function projectFileDiverged(
  fetchProject: ProjectProbeFetch = fetchProjectProbe,
  signal?: AbortSignal,
): Promise<boolean> {
  const identity = getProjectPersistenceIdentity();
  if (!identity || hasPendingProjectSave()) return false;
  try {
    const response = await fetchProject({
      cache: "no-store",
      signal,
      headers: { "if-none-match": identity.revision, "x-project-id": identity.projectId },
    });
    await response.body?.cancel();
    const current = getProjectPersistenceIdentity();
    const responseProjectId = response.headers.get("x-project-id");
    if (current?.projectId !== identity.projectId || current.revision !== identity.revision) return false;
    if (responseProjectId !== identity.projectId || hasPendingProjectSave()) return false;
    if (response.status === 200) {
      const revision = response.headers.get("etag");
      return revision !== null && isStrongQuotedETag(revision) && revision !== identity.revision;
    }
    return response.status === 404 || response.status === 422;
  } catch {
    return false;
  }
}

/**
 * Probe behind every dispatched save, so the editor's own write never reads as external. A buffered
 * or running save is left to finish; if it was rejected, the change is a conflict the user resolves.
 */
export async function checkExternalProjectChange(
  probe: () => Promise<boolean> = projectChangedOnDisk,
): Promise<ExternalProjectChange> {
  if (hasPendingProjectSave()) return "unchanged";
  const changed = await withDrainedProjectSaves(() => probe().catch(() => false));
  const { saveStatus } = editorStore.getState();
  if (!changed || hasPendingProjectSave() || saveStatus === "saving") return "unchanged";
  return saveStatus === "error" ? "conflict" : "changed";
}

/** Apply "Load latest version" only over the copy the user chose to discard, not an edit made meanwhile. */
export function shouldApplyConflictReload(seen: Project | null): boolean {
  return editorStore.getState().project === seen;
}

/** Apply a reloaded disk project only over the exact, unedited editor copy that was found stale. */
export function shouldApplyExternalReload(seen: Project | null, revision: string): boolean {
  return seen !== null
    && editorStore.getState().project === seen
    && revision !== getProjectRevision();
}
