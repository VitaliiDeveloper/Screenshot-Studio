// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import renderPageScript from "@screenshot-studio/cli/render-page-bundle";

/** The shared render page bundle that `/render` loads; built by `render-page-loader.mjs`. */
export const dynamic = "force-static";

export function GET(): Response {
  return new Response(renderPageScript, {
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
