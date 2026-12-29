// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { handleProjectCreatePost } from "./handler.js";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  return handleProjectCreatePost(request);
}
