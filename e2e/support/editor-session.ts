// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterAll, beforeAll } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { cpSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startWebServer, type RunningServer } from "@screenshot-studio/cli/server";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";

const repoRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
export const sampleProjectPath = resolve(repoRoot, "fixtures/sample/app-store-screenshots.json");

type Viewport = { width: number; height: number };

/** The editor server, browser, and current page one test file shares. */
export interface EditorSession {
  /** The temp project directory, which holds a copy of the sample assets. */
  readonly dir: string;
  readonly projectFile: string;
  readonly url: string;
  /** Opens the test's page without loading the editor, for tests that intercept requests first. */
  newPage(viewport: Viewport): Promise<Page>;
  /** Opens the test's page on /editor and waits for the canvas. */
  openEditor(viewport: Viewport): Promise<Page>;
  /** Closes the page the current test opened; call it from the file's afterEach. */
  closePage(): Promise<void>;
}

/**
 * Starts one editor server and browser for the calling test file, serving
 * `app-store-screenshots.json` from a fresh temp directory with the sample assets. `seedProject`
 * writes the project before the server starts; otherwise the file's beforeEach must write it.
 */
export function useEditorSession(tempPrefix: string, seedProject?: (projectFile: string) => void): EditorSession {
  let server: RunningServer;
  let browser: Browser;
  let page: Page | undefined;
  let dir: string;
  let projectFile: string;

  beforeAll(async () => {
    dir = await makeTempRoot(tempPrefix);
    projectFile = join(dir, "app-store-screenshots.json");
    seedProject?.(projectFile);
    cpSync(resolve(repoRoot, "fixtures/sample/assets"), join(dir, "assets"), { recursive: true });
    server = await startWebServer(undefined, {
      projectPath: projectFile,
      storeSpecsPath: resolve(repoRoot, "store-specs.json"),
    });
    browser = await chromium.launch();
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    await server?.stop();
    await removeTempRoots();
  });

  const newPage = async (viewport: Viewport): Promise<Page> => {
    page = await browser.newPage({ viewport });
    return page;
  };

  return {
    get dir() { return dir; },
    get projectFile() { return projectFile; },
    get url() { return server.url; },
    newPage,
    async openEditor(viewport) {
      const opened = await newPage(viewport);
      await opened.goto(`${server.url}/editor`, { waitUntil: "load" });
      await opened.waitForSelector("canvas");
      return opened;
    },
    async closePage() {
      try {
        await page?.close();
      } finally {
        page = undefined;
      }
    },
  };
}

/** Moves focus to <body>, where the editor's canvas shortcuts listen. */
export const blurToBody = (page: Page) => page.evaluate(() => {
  document.body.tabIndex = -1;
  document.body.focus();
});
