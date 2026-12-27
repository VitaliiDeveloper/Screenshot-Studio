// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { handleProjectLibraryAssetGet } from "./handler.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  return handleProjectLibraryAssetGet(request);
}
