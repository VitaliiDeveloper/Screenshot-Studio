// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { isLoopbackHost } from "@screenshot-studio/cli/loopback-host";
import { jsonError } from "@web/lib/api-error-response.server.js";

// One loopback rule for every local-only route, including the shared /render host.
export { isLoopbackHost };

export function requestHost(req: Request): string {
  return req.headers.get("host") ?? new URL(req.url).host;
}

export function isLoopbackRequest(req: Request): boolean {
  return isLoopbackHost(requestHost(req));
}

export function rejectNonLoopbackRequest(
  req: Request,
  message = "Agents are only available from localhost",
): Response | undefined {
  return isLoopbackRequest(req) ? undefined : jsonError(403, message);
}
