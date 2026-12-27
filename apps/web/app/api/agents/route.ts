// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { rejectNonLoopbackRequest } from "@web/lib/agents/loopback-request.server.js";
import { handleAgentsGet } from "./handler.js";

/**
 * Lists the agent CLIs of the first release with their install, version, sign-in state and policy.
 * Detection only runs the CLIs' own version, help and status commands; credential files are never read.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request): Promise<Response> {
  return rejectNonLoopbackRequest(req) ?? handleAgentsGet();
}
