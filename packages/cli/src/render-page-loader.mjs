// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { buildRenderPage } from "./render-page-build.mjs";

/**
 * Webpack loader for `render-page-bundle.ts`: replaces the placeholder with the shared render page
 * built by `render-page-build.mjs`, so the editor's Next host serves the same bytes as every other
 * `/render` host. Registered in apps/web/next.config.mjs. Each bundled source becomes a webpack
 * dependency, so `next dev` rebuilds the page when the engine changes.
 *
 * @this {{ async(): (error: unknown, source?: string) => void, addDependency(file: string): void }}
 */
export default function renderPageLoader() {
  const callback = this.async();
  buildRenderPage().then(({ code, inputs }) => {
    for (const input of inputs) this.addDependency(input);
    callback(null, `export default ${JSON.stringify(code)};\n`);
  }, callback);
}
