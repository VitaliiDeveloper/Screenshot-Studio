// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { handleStoreSpecsGet } from "./handler.js";

/**
 * Serves parsed store-specs.json to the editor client so the Inspector can list target presets
 * without duplicating the sizes into the client bundle. Same data the CLI/export path reads.
 */
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return handleStoreSpecsGet();
}
