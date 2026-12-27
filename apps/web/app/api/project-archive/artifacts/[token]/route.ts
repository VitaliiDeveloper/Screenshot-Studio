// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { handleProjectArchiveArtifactGet } from "./handler.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await context.params;
  return handleProjectArchiveArtifactGet(token);
}
