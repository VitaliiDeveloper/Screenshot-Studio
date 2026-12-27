// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const sourceDir = dirname(fileURLToPath(import.meta.url));
const workspaceRoot = resolve(sourceDir, "../../..");

/** Browser entry of the one shared render page (`render-page.ts`). */
export const renderPageEntry = resolve(sourceDir, "render-page.ts");

/**
 * Bundle the shared render page into one self-contained browser script. Every host (the editor's
 * Next route through `render-page-loader.mjs`, and packaged builds) uses these exact options, so
 * they all serve the same bytes for the same sources.
 *
 * @returns {Promise<{ code: string, inputs: string[] }>} the script and the absolute source files it was built from
 */
export async function buildRenderPage() {
  const result = await build({
    absWorkingDir: workspaceRoot,
    entryPoints: [renderPageEntry],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2022",
    minify: true,
    // Keeps the bundled third-party license comments (Konva) with the code they cover.
    legalComments: "eof",
    loader: { ".css": "text" },
    define: { "process.env.NODE_ENV": '"production"' },
    metafile: true,
    logLevel: "silent",
  });
  const output = result.outputFiles[0];
  if (!output) throw new Error("render page build produced no output");
  return {
    code: output.text,
    inputs: Object.keys(result.metafile.inputs).map((input) => resolve(workspaceRoot, input)),
  };
}
