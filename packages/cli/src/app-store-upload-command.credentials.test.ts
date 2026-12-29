// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { generateKeyPairSync } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { APP_ID, decode, ISSUER_ID, KEY_ID } from "./app-store-connect-test-support.js";
import { runAppStoreUploadCommand } from "./app-store-upload-command.js";
import { storeSpecsPath, setupAppStoreUploadFixture } from "./app-store-upload-command-test-support.js";
import { createStoreCredentialStore } from "./store-credentials.js";

const { mock, fixture, dependencies, expectNoSecrets } = setupAppStoreUploadFixture();

describe("runAppStoreUploadCommand", () => {
  it("reissues the token before it expires, never sooner, and never sends an expired one", async () => {
    const { projectPath, keyPath } = await fixture();
    let clock = Date.UTC(2026, 9, 31, 12);
    const sent: Array<{ at: number; exp: number }> = [];
    const deps = {
      ...dependencies(),
      now: () => (clock += 2 * 60_000),
      processingTimeoutMs: 60 * 60_000,
      fetch: ((input: string | URL | Request, init?: RequestInit) => {
        const authorization = new Headers(init?.headers).get("authorization");
        if (authorization) sent.push({ at: clock / 1000, exp: decode(authorization.split(".")[1]!).exp as number });
        return fetch(input, init);
      }) as typeof fetch,
    };

    const { exitCode } = await runAppStoreUploadCommand({ project: projectPath, store: "apple", "key-path": keyPath }, storeSpecsPath, deps);

    expect(exitCode).toBe(0);
    expect(mock.asc.tokens.length).toBeGreaterThan(2);
    for (const { claims } of mock.asc.tokens) expect((claims.exp as number) - (claims.iat as number)).toBe(15 * 60);
    for (const { at, exp } of sent) expect(exp - at).toBeGreaterThanOrEqual(60);
    const issued = mock.asc.tokens.map(({ claims }) => claims.iat as number);
    for (const [index, iat] of issued.slice(1).entries()) expect(iat - issued[index]!).toBeGreaterThanOrEqual(14 * 60);
  });

  it("takes the key id and issuer id from flags before the environment", async () => {
    const { projectPath, keyPath } = await fixture();
    const deps = dependencies({ APP_STORE_CONNECT_KEY_ID: "OTHERKEY00", APP_STORE_CONNECT_ISSUER_ID: "other-issuer" });

    const { exitCode } = await runAppStoreUploadCommand(
      { project: projectPath, store: "apple", "key-id": KEY_ID, "issuer-id": ISSUER_ID, "key-path": keyPath },
      storeSpecsPath,
      deps,
    );

    expect(exitCode).toBe(0);
  });

  it("stops at a rejected key without rendering, and keeps the key out of the error", async () => {
    const { projectPath, root } = await fixture();
    const otherKey = join(root, "other.p8");
    await writeFile(otherKey, generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }));
    const deps = dependencies();

    const error = await runAppStoreUploadCommand({ project: projectPath, store: "apple", "key-path": otherKey }, storeSpecsPath, deps)
      .catch((caught: Error) => caught);

    expect((error as Error).message).toBe(
      "App Store Connect appStoreVersions list failed: 401 Provide a properly configured and signed bearer token, and make sure that it has not expired.",
    );
    expect(deps.exportBundle).not.toHaveBeenCalled();
    expectNoSecrets((error as Error).message);

    const rsa = join(root, "rsa.p8");
    await writeFile(rsa, generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }));
    await expect(runAppStoreUploadCommand({ project: projectPath, store: "apple", "key-path": rsa }, storeSpecsPath, deps))
      .rejects.toThrow(/^The App Store Connect API key file is not a P-256 EC key/);
    await writeFile(rsa, "not a key");
    await expect(runAppStoreUploadCommand({ project: projectPath, store: "apple", "key-path": rsa }, storeSpecsPath, deps))
      .rejects.toThrow(/^The App Store Connect API key file is not a valid PEM key$/);
  });

  it("refuses under the agent marker, even with --dry-run", async () => {
    const { projectPath, keyPath } = await fixture();
    for (const flags of [{ "dry-run": "true" }, {}] as Array<Record<string, string>>) {
      await expect(runAppStoreUploadCommand(
        { project: projectPath, store: "apple", "key-path": keyPath, ...flags },
        storeSpecsPath,
        dependencies({ SCREENSHOT_STUDIO_AGENT: "1" }),
      )).rejects.toThrow(/human-only action and does not run in an agent session \(SCREENSHOT_STUDIO_AGENT is set\)/);
    }
    expect(mock.asc.calls).toEqual([]);
  });

  it("requires the app id and all three key settings", async () => {
    const missing = await fixture(null);
    await expect(runAppStoreUploadCommand({ project: missing.projectPath, store: "apple", "dry-run": "true" }, storeSpecsPath, dependencies()))
      .rejects.toThrow(/screenshots publishing set --apple-app-id <id>/);
    const { projectPath, keyPath } = await fixture();
    await expect(runAppStoreUploadCommand({ project: projectPath, store: "apple" }, storeSpecsPath, dependencies()))
      .rejects.toThrow(/; add --key-path <path> \(or APP_STORE_CONNECT_KEY_PATH\)$/);
    await expect(runAppStoreUploadCommand({ project: projectPath, store: "apple", "key-path": keyPath }, storeSpecsPath, { ...dependencies(), env: { APP_STORE_CONNECT_KEY_ID: KEY_ID } }))
      .rejects.toThrow(/; add --issuer-id <id> \(or APP_STORE_CONNECT_ISSUER_ID\)$/);
    expect(mock.asc.calls).toEqual([]);
  });

  describe("with the key saved in Stores", () => {
    /** A saved key as the editor writes it, with no key flag or variable around it. */
    async function savedKeyFixture() {
      const { root, projectPath, keyPath } = await fixture();
      const folder = join(root, "store-credentials");
      await mkdir(folder);
      await writeFile(join(folder, "app-store-connect.json"), JSON.stringify({ keyId: KEY_ID, issuerId: ISSUER_ID }));
      await writeFile(join(folder, "app-store-connect.p8"), mock.privatePem);
      const confirm = vi.fn<(plan: string) => Promise<boolean>>(async () => true);
      return { folder, store: createStoreCredentialStore(root), keyPath, confirm, flags: { project: projectPath, store: "apple" }, deps: { ...dependencies(), env: {} as NodeJS.ProcessEnv } };
    }
    const changes = () => mock.asc.calls.filter((call) => !call.startsWith("GET "));

    it("uploads after the exact plan is confirmed", async () => {
      const { store, confirm, flags, deps } = await savedKeyFixture();
      confirm.mockImplementation(async () => {
        expect(deps.exportBundle).toHaveBeenCalledOnce();
        expect(changes()).toEqual([]);
        return true;
      });

      const { exitCode } = await runAppStoreUploadCommand(flags, storeSpecsPath, { ...deps, savedKeys: { store, confirm } });

      expect(exitCode).toBe(0);
      expect(confirm).toHaveBeenCalledOnce();
      const plan = confirm.mock.calls[0]![0];
      expect(plan).toContain(`App Store Connect app ${APP_ID}`);
      expect(plan).toMatch(/APP_IPHONE_61: upload hero, save-fast, stay-organized \(replaces \d+ current\)/);
      expectNoSecrets(plan);
      expect(changes().length).toBeGreaterThan(0);
    });

    it("changes nothing when the plan is declined", async () => {
      const { store, confirm, flags, deps } = await savedKeyFixture();
      confirm.mockResolvedValue(false);
      await expect(runAppStoreUploadCommand(flags, storeSpecsPath, { ...deps, savedKeys: { store, confirm } }))
        .rejects.toThrow("Upload cancelled; nothing was changed on App Store Connect.");
      expect(changes()).toEqual([]);
    });

    it("is refused without an interactive terminal or under the agent marker, before any request", async () => {
      const { store, confirm, flags, deps } = await savedKeyFixture();
      await expect(runAppStoreUploadCommand(flags, storeSpecsPath, { ...deps, savedKeys: { store } }))
        .rejects.toThrow(/interactive terminal.*pass --key-id, --issuer-id and --key-path/);
      await expect(runAppStoreUploadCommand(flags, storeSpecsPath, { ...deps, env: { SCREENSHOT_STUDIO_AGENT: "1" }, savedKeys: { store, confirm } }))
        .rejects.toThrow(/human-only action/);
      expect(confirm).not.toHaveBeenCalled();
      expect(mock.asc.calls).toEqual([]);
    });

    it("never tops up a partial explicit key, and never asks about a complete one", async () => {
      const { store, keyPath, confirm, flags, deps } = await savedKeyFixture();
      const savedKeys = { store, confirm };
      await expect(runAppStoreUploadCommand({ ...flags, "key-id": KEY_ID }, storeSpecsPath, { ...deps, savedKeys }))
        .rejects.toThrow(/; add --issuer-id .*, --key-path <path> \(or APP_STORE_CONNECT_KEY_PATH\)$/);
      expect(mock.asc.calls).toEqual([]);
      const { exitCode } = await runAppStoreUploadCommand(
        { ...flags, "key-id": KEY_ID, "issuer-id": ISSUER_ID, "key-path": keyPath }, storeSpecsPath, { ...deps, savedKeys: { store } },
      );
      expect(exitCode).toBe(0);
      expect(confirm).not.toHaveBeenCalled();
    });

    it("says where it looked when no usable key is saved, without quoting a damaged file", async () => {
      const { folder, store, confirm, flags, deps } = await savedKeyFixture();
      await writeFile(join(folder, "app-store-connect.json"), "secret-ish");
      const error = await runAppStoreUploadCommand(flags, storeSpecsPath, { ...deps, savedKeys: { store, confirm } }).catch((caught: Error) => caught);
      expect((error as Error).message).toContain(`screenshots store-key save (no usable key in ${folder})`);
      expect((error as Error).message).not.toContain("secret-ish");
      expect(mock.asc.calls).toEqual([]);
    });
  });
});
