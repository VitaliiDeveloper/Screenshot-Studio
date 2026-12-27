// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { handleCaptureImportPreviewPost } from "@web/app/api/capture-import/handler.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  return handleCaptureImportPreviewPost(request);
}
