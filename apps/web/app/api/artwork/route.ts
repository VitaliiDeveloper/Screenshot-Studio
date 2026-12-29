// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { ProjectRevisionConflictError, readProjectSnapshot } from "@screenshot-studio/core/storage";
import { jsonError } from "@web/lib/api-error-response.server.js";
import { rejectForeignApiRequest } from "@web/lib/api-request-guard.server.js";
import {
  projectRevisionConflictResponse,
  withProjectMutationRequest,
  withProjectReadRequest,
} from "@web/lib/session/project-request-fence.server.js";
import { generateArtwork } from "./handler.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request): Promise<Response> {
  return rejectForeignApiRequest(req) ?? withProjectReadRequest(req, () => Response.json({
    available: Boolean(process.env.SCREENSHOT_STUDIO_OPENAI_API_KEY?.trim()),
  }, { headers: { "cache-control": "no-store" } }));
}

export async function POST(req: Request): Promise<Response> {
  const denied = rejectForeignApiRequest(req);
  if (denied) return denied;
  // Check project and agent state before billing. A remote preview must not hold the project lock.
  const admission = await withProjectMutationRequest(req, async ({ projectPath }, expected) => {
    const { revision } = await readProjectSnapshot(projectPath);
    if (revision !== expected) return projectRevisionConflictResponse(new ProjectRevisionConflictError(expected, revision))!;
    return new Response(null, { status: 204 });
  });
  if (!admission.ok) return admission;
  const key = process.env.SCREENSHOT_STUDIO_OPENAI_API_KEY?.trim();
  if (!key) return jsonError(503, "Artwork generation is not configured for this editor.");
  return generateArtwork(req, key);
}
