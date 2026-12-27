// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { handleInstanceOpenPost } from "@web/app/api/instance/open/handler.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  return handleInstanceOpenPost(request);
}
