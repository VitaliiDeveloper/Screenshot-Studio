// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0

/**
 * The built shared render page script. A bundler replaces this module with the output of
 * `render-page-build.mjs` (see `render-page-loader.mjs`); loading it unbundled is a wiring bug.
 */
const renderPageScript: string = (() => {
  throw new Error("render-page-bundle must be loaded through render-page-loader.mjs");
})();

export default renderPageScript;
