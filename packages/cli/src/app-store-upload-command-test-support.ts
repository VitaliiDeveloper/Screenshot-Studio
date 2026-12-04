// SPDX-License-Identifier: Apache-2.0
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { afterEach, beforeEach, expect, vi } from "vitest";
import {
  APP_ID,
  ISSUER_ID,
  KEY_ID,
  startAppStoreConnectMock,
  type MockAppStoreConnect,
} from "./app-store-connect-test-support.js";
import type { AppStoreUploadDependencies } from "./app-store-upload-command.js";
import { exportBundle } from "./export.js";
import type { ExportCommandDependencies } from "./export-command.js";
import type { RenderOptions } from "./render-driver.js";

export const storeSpecsPath = fileURLToPath(new URL("../../../store-specs.json", import.meta.url));

export const MAC_SCREEN = { id: "mac", name: "Mac", device: "macos", artboard: { width: 1440, height: 900 } };

/** Appends screens built from the hero to the fixture project. */
export async function addScreens(projectPath: string, ...screens: Array<Record<string, unknown>>) {
  const project = JSON.parse(await readFile(projectPath, "utf8"));
  const hero = project.layouts[0].screens.find((screen: { id: string }) => screen.id === "hero");
  project.layouts[0].screens.push(...screens.map((screen) => ({ ...structuredClone(hero), ...screen })));
  await writeFile(projectPath, JSON.stringify(project));
}

/** The real bundle export over a render session in which one screen fails and every other one renders. */
export async function oneScreenFails(projectPath: string, failingId: string) {
  const project = JSON.parse(await readFile(projectPath, "utf8"));
  const renderScreenToPng = vi.fn(async ({ screenId, pixelRatio }: RenderOptions) => {
    if (screenId === failingId) throw new Error("Image missing or unreadable: assets/a.png");
    const { artboard } = project.layouts[0].screens.find(({ id }: { id: string }) => id === screenId);
    return sharp({
      create: {
        width: Math.round(artboard.width * pixelRatio), height: Math.round(artboard.height * pixelRatio), channels: 3, background: "#000000",
      },
    }).png().toBuffer();
  });
  return {
    exportBundle: vi.fn(exportBundle),
    createRenderBrowserSession: vi.fn(async () => ({ renderScreenToPng, close: vi.fn(async () => undefined) })) as never,
  };
}

/**
 * Runs each test against a fresh App Store Connect mock and removes every fixture folder afterwards.
 * `mock` always holds the running test's mock and its private key; the helpers read it from there.
 */
export function setupAppStoreUploadFixture() {
  const mock = {} as { asc: MockAppStoreConnect; privatePem: string };
  let roots: string[] = [];
  let closeMock: () => Promise<void>;

  beforeEach(async () => {
    ({ asc: mock.asc, privatePem: mock.privatePem, close: closeMock } = await startAppStoreConnectMock());
  });

  afterEach(async () => {
    await closeMock();
    await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
    roots = [];
  });

  /** connected-launch plus a German hero (a set to create) and an iPhone Duo screen (no display type). */
  async function fixture(publishing: unknown = { apple: { appId: APP_ID } }) {
    const root = await mkdtemp(join(tmpdir(), "app-store-upload-"));
    roots.push(root);
    const projectPath = join(root, "app-store-screenshots.json");
    const project = JSON.parse(await readFile(new URL("../../../examples/connected-launch/app-store-screenshots.json", import.meta.url), "utf8"));
    const hero = project.layouts[0].screens.find((screen: { id: string }) => screen.id === "hero");
    project.layouts[0].screens.push(
      { ...structuredClone(hero), id: "hero-de", name: "Hero DE", locale: "de" },
      { ...structuredClone(hero), id: "duo", name: "Duo", storeTargetId: "duo-inner" },
    );
    if (publishing) project.publishing = publishing;
    await writeFile(projectPath, `${JSON.stringify(project, null, 2)}\n`);
    const keyPath = join(root, `AuthKey_${KEY_ID}.p8`);
    await writeFile(keyPath, mock.privatePem);
    return { root, projectPath, keyPath };
  }

  function dependencies(env: NodeJS.ProcessEnv = {}) {
    const exportBundle = vi.fn<NonNullable<ExportCommandDependencies["exportBundle"]>>(async ({ outDir, entries }) => {
      for (const [index, entry] of entries.entries()) {
        await mkdir(dirname(join(outDir, entry.relativePath)), { recursive: true });
        await writeFile(join(outDir, entry.relativePath), Buffer.from(`png-bytes-${index}`));
      }
      return join(outDir, "bundle.zip");
    });
    return {
      env: { APP_STORE_CONNECT_KEY_ID: KEY_ID, APP_STORE_CONNECT_ISSUER_ID: ISSUER_ID, ...env },
      fetch,
      apiRoot: mock.asc.origin,
      pollIntervalMs: 1,
      startWebServer: vi.fn(async () => ({ url: "http://localhost:4000", exited: new Promise<Error>(() => undefined), stop: vi.fn(async () => undefined) })) as never,
      createRenderBrowserSession: vi.fn(async () => ({ close: vi.fn(async () => undefined) })) as never,
      exportBundle,
      warn: vi.fn<(message: string) => void>(),
    } satisfies AppStoreUploadDependencies;
  }

  function expectNoSecrets(text: string) {
    expect(text).not.toContain(mock.privatePem.split("\n")[1]!);
    for (const { token } of mock.asc.tokens) expect(text).not.toContain(token.split(".")[2]!);
    expect(text).not.toContain(mock.asc.origin);
    expect(text).not.toContain(KEY_ID);
    expect(text).not.toContain(ISSUER_ID);
  }

  const mutations = () => mock.asc.calls.filter((call) => !call.startsWith("GET"));

  return { mock, fixture, dependencies, expectNoSecrets, mutations };
}
