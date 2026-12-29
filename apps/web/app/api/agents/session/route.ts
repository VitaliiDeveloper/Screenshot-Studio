// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { rejectNonLoopbackRequest } from "@web/lib/agents/loopback-request.server.js";
import { withManagedProjectReadGuard } from "@web/lib/managed-projects/managed-project-mutation-guard.server.js";
import { projectIdentityResponse, withProjectReadRequest } from "@web/lib/session/project-request-fence.server.js";
import { managedProjectIdFromRequest, projectSessionRegistry, sessionIdFromRequest } from "@web/lib/session/project-session.server.js";
import { handleAgentSessionDelete, handleAgentSessionPost } from "./handler.js";

/**
 * Runs the selected agent CLI in the active project's folder and streams its events (SSE).
 * The project comes from the server-side session, never from the request body; write locking and
 * schema validation of the result belong to the agent-safety layer (VTL-32).
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  return rejectNonLoopbackRequest(req)
    ?? withProjectReadRequest(req, (session) => handleAgentSessionPost(session.projectPath, req, {
      renderHost: {
        origin: new URL(req.url).origin,
        guard: (operation) => withManagedProjectReadGuard(session, operation),
      },
    }));
}

export async function DELETE(req: Request): Promise<Response> {
  const rejected = rejectNonLoopbackRequest(req);
  if (rejected) return rejected;
  // POST holds the lifecycle lock during admission. Stop only signals an existing in-memory run.
  const sessionId = sessionIdFromRequest(req);
  const recoveryId = managedProjectIdFromRequest(req);
  const session = (sessionId && projectSessionRegistry.peek(sessionId))
    || (recoveryId && projectSessionRegistry.peekManaged(recoveryId));
  if (session) return projectIdentityResponse(req, session) ?? handleAgentSessionDelete(session.projectPath);
  return withProjectReadRequest(req, ({ projectPath }) => handleAgentSessionDelete(projectPath));
}
