// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { handleProjectDeleteOperationPost } from "@web/app/api/project-delete/handler.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  return handleProjectDeleteOperationPost(request);
}
