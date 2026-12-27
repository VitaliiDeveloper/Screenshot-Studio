// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { renderDocument } from "@screenshot-studio/cli/render-host";

/**
 * Headless render host (docs/architecture.md §3). The document and the page script it loads are the
 * shared render host from `@screenshot-studio/cli`, so editor export, agent renders, and the CLI
 * all paint through identical browser code.
 */
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return renderDocument(request);
}
