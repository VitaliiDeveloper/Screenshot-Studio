// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Next keeps JSX for its compiler, while Vitest 4 uses Vite 8/Rolldown and
  // needs JSX lowered before import analysis.
  oxc: {
    jsx: {
      runtime: "automatic",
    },
  },
  resolve: {
    alias: {
      "@web": fileURLToPath(new URL("./apps/web", import.meta.url)),
    },
  },
  test: {
    // Unit tests run in Node. The browser-dependent parity harness (Playwright) lives in its
    // own package/config so it does not pull a headless browser into every unit run.
    environment: "node",
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "scripts/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/.next/**", "e2e/**"],
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "json-summary", "lcov", "html"],
      // Vitest 4 reports only loaded files unless source coverage is scoped explicitly.
      include: ["packages/**/src/**/*.ts", "apps/**/*.ts", "apps/**/*.tsx", "scripts/**/*.ts"],
      // Per-package floors sit just below measured coverage so it can only ratchet up. Raise a
      // floor when coverage grows; lowering one needs a stated reason in the pull request. Windows
      // skips POSIX-only tests and measures lower than Linux CI, so floors come from Windows runs.
      thresholds: {
        "packages/core/src/**": { statements: 90, branches: 87, functions: 93, lines: 91 },
        "packages/cli/src/**": { statements: 89, branches: 84, functions: 90, lines: 91 },
        "apps/web/**": { statements: 54, branches: 54, functions: 52, lines: 57 },
      },
    },
  },
});
