// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { handleRecentProjectOpen } from "@web/app/api/recent-projects/handler.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  return handleRecentProjectOpen(request);
}
