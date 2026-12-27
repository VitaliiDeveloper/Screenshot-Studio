// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import {
  NoActiveProjectError,
  MANAGED_PROJECT_RECOVERY_COOKIE,
  PROJECT_SESSION_COOKIE,
  hasManagedProjectRecoveryCookie,
  managedProjectIdFromRequest,
  projectSessionRegistry,
  projectSessionErrorResponse,
  resolveActiveProjectSession,
  sessionIdFromRequest,
  type ActiveProjectResolverDependencies,
  type ProjectSession,
} from "@web/lib/session/project-session.server.js";
import {
  recentProjectsStore,
  type RecentProjectsStore,
} from "@web/lib/session/recent-projects.server.js";
import { jsonError } from "@web/lib/api-error-response.server.js";

interface ProjectSessionHandlerDependencies extends ActiveProjectResolverDependencies {
  recentProjects?: Pick<RecentProjectsStore, "record">;
}

export function projectSessionCookieValue(sessionId: string, request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${PROJECT_SESSION_COOKIE}=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax${secure}`;
}

function managedProjectRecoveryCookieValue(projectId: string, request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${MANAGED_PROJECT_RECOVERY_COOKIE}=${encodeURIComponent(projectId)}; Path=/; HttpOnly; SameSite=Lax${secure}`;
}

function expiredManagedProjectRecoveryCookie(request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${MANAGED_PROJECT_RECOVERY_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

function expiredProjectSessionCookie(request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${PROJECT_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

export function expiredProjectSessionResponseHeaders(request: Request): Headers {
  const headers = new Headers({ "cache-control": "no-store" });
  headers.append("set-cookie", expiredProjectSessionCookie(request));
  headers.append("set-cookie", expiredManagedProjectRecoveryCookie(request));
  return headers;
}

export function projectSessionResponseHeaders(
  session: ProjectSession,
  request: Request,
): Headers {
  const headers = new Headers({ "cache-control": "no-store" });
  headers.append(
    "set-cookie",
    projectSessionCookieValue(session.descriptor.sessionId, request),
  );
  headers.append(
    "set-cookie",
    session.descriptor.sourceKind === "managed-project"
      ? managedProjectRecoveryCookieValue(session.projectId, request)
      : expiredManagedProjectRecoveryCookie(request),
  );
  return headers;
}

function descriptorResponse(
  session: Awaited<ReturnType<typeof resolveActiveProjectSession>>,
  request: Request,
): Response {
  const headers = projectSessionResponseHeaders(session, request);
  headers.set("x-project-id", session.projectId);
  return Response.json(session.descriptor, {
    headers,
  });
}

export async function handleProjectSessionGet(
  request: Request,
  dependencies: ProjectSessionHandlerDependencies = {},
): Promise<Response> {
  const registry = dependencies.registry ?? projectSessionRegistry;
  const requestedSessionId = sessionIdFromRequest(request);
  const existingSession = requestedSessionId ? registry.peek(requestedSessionId) : undefined;
  const recoveryId = existingSession ? null : managedProjectIdFromRequest(request);
  const recovery = recoveryId ? registry.beginRecovery(recoveryId, requestedSessionId) : undefined;
  try {
    const session = await resolveActiveProjectSession(request, dependencies, recovery?.signal);
    if (session !== existingSession) {
      await (dependencies.recentProjects ?? recentProjectsStore).record(session).catch(() => undefined);
    }
    if (recovery?.signal.aborted || registry.peek(session.descriptor.sessionId) !== session) {
      return jsonError(409, "Active project changed; reload it before continuing");
    }
    return descriptorResponse(session, request);
  } catch (error) {
    if (error instanceof NoActiveProjectError) {
      const headers = new Headers({ "cache-control": "no-store" });
      if (hasManagedProjectRecoveryCookie(request)) {
        headers.append("set-cookie", expiredManagedProjectRecoveryCookie(request));
      }
      return new Response(null, {
        status: 204,
        headers,
      });
    }
    return projectSessionErrorResponse(error);
  } finally {
    recovery?.finish();
  }
}

export async function handleProjectSessionDelete(
  request: Request,
  dependencies: ActiveProjectResolverDependencies = {},
): Promise<Response> {
  const expectedProjectId = request.headers.get("x-project-id")?.trim();
  if (!expectedProjectId) {
    return jsonError(428, "X-Project-Id is required to close the active project");
  }

  const registry = dependencies.registry ?? projectSessionRegistry;
  const sessionId = sessionIdFromRequest(request);
  const session = sessionId ? registry.peek(sessionId) : undefined;
  const activeProjectId = session?.projectId ?? managedProjectIdFromRequest(request);
  if (activeProjectId && activeProjectId !== expectedProjectId) {
    return jsonError(409, "Active project changed; reload it before continuing");
  }
  if (sessionId && session) registry.close(sessionId, expectedProjectId);
  else if (activeProjectId) registry.cancelRecovery(activeProjectId, sessionId);
  const headers = expiredProjectSessionResponseHeaders(request);
  return new Response(null, {
    status: 204,
    headers,
  });
}
