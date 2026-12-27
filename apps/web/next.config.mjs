// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const monorepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const renderPageLoader = resolve(monorepoRoot, "packages/cli/src/render-page-loader.mjs");

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  outputFileTracingRoot: monorepoRoot,
  // `/fonts/[file]` is prerendered, so the standalone host carries the font bytes as route output;
  // the OFL licenses and provenance README travel beside them from the shared core directory.
  outputFileTracingIncludes: {
    "/fonts/[file]": ["../../packages/core/assets/fonts/OFL*.txt", "../../packages/core/assets/fonts/README.md"],
  },
  // Keep Next's development portal out of visual QA and product interaction checks.
  devIndicators: false,
  // The repository's AGENTS.md routes agents; keep `next dev` from writing its own into apps/web.
  agentRules: false,
  experimental: {
    // `next dev` would otherwise query the npm registry for Next advisories on every start; the
    // editor makes no network calls the user did not approve, and `check:vulnerabilities` owns this.
    agentUpgrade: false,
  },
  // core is shipped as TypeScript source across the workspace; let Next transpile it.
  transpilePackages: ["@screenshot-studio/core", "@screenshot-studio/cli"],
  // Playwright ships a native driver; keep it a runtime require rather than letting webpack
  // bundle it into the server route (Next 15 key). The export route runs it on the Node runtime.
  serverExternalPackages: ["playwright", "sharp"],
  reactStrictMode: false,
  webpack: (config) => {
    // Konva optionally requires the node-only `canvas` package for server rendering; we render
    // in the browser only, so stub it out to avoid a "Module not found: canvas" bundle error.
    config.resolve.alias = { ...config.resolve.alias, canvas: false };
    // core uses NodeNext-style ".js" import specifiers that point at ".ts" sources; teach
    // webpack to resolve them (Vitest does this out of the box, webpack needs to be told).
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      ".js": [".ts", ".tsx", ".js"],
    };
    // `/render-page.js` serves the shared render page that every /render host uses; the loader
    // swaps the placeholder module for the esbuild bundle so the editor never compiles its own copy.
    config.module.rules.push({
      test: /[\\/]packages[\\/]cli[\\/]src[\\/]render-page-bundle\.ts$/,
      enforce: "post",
      use: [{ loader: renderPageLoader }],
    });
    return config;
  },
};

export default nextConfig;
