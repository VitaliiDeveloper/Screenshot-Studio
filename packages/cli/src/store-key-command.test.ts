// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { generateKeyPairSync } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { ISSUER_ID, KEY_ID } from "./app-store-connect-test-support.js";
import type { SavedStoreKeys } from "./saved-store-keys.js";
import { createStoreCredentialStore } from "./store-credentials.js";
import { runStoreKeyCommand } from "./store-key-command.js";

let root: string;
let keyPath: string;
let pem: string;
let savedKeys: SavedStoreKeys;
let appleFlags: Record<string, string>;

beforeEach(async () => {
  root = await makeTempRoot("store-key-");
  keyPath = join(root, "AuthKey.p8");
  pem = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  await writeFile(keyPath, pem);
  savedKeys = { store: createStoreCredentialStore(join(root, "data")), confirm: async () => false };
  appleFlags = { store: "apple", "key-id": KEY_ID, "issuer-id": ISSUER_ID, "key-path": keyPath };
});

afterEach(removeTempRoots);

describe("store-key", () => {
  it("saves an Apple key privately, without printing it, and removes it", async () => {
    const output = await runStoreKeyCommand(["save"], appleFlags, savedKeys, {});

    const saved = await savedKeys.store.appleCredentials();
    expect(saved).toMatchObject({ keyId: KEY_ID, issuerId: ISSUER_ID });
    expect(await readFile(saved!.keyPath, "utf8")).toBe(pem);
    if (process.platform !== "win32") expect((await stat(saved!.keyPath)).mode & 0o777).toBe(0o600);
    expect(output).toContain("screenshots upload --store apple");
    expect(output).not.toContain(pem.split("\n")[1]!);

    await runStoreKeyCommand(["remove"], { store: "apple" }, savedKeys, {});
    expect(await savedKeys.store.appleCredentials()).toBeUndefined();
    expect(await readFile(keyPath, "utf8")).toBe(pem);
  });

  it("saves a Google Play service account", async () => {
    const accountPath = join(root, "account.json");
    const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
    await writeFile(accountPath, JSON.stringify({ client_email: "x@example.com", private_key: privateKey }));
    await runStoreKeyCommand(["save"], { store: "google", "service-account": accountPath }, savedKeys, {});
    expect(await savedKeys.store.googleServiceAccountPath()).toBeDefined();
  });

  it("saves Microsoft Store credentials privately, without printing the secret, and removes them", async () => {
    const credentialsPath = join(root, "msstore.json");
    const secret = "fake~client.secret-value_123";
    const credentials = JSON.stringify({ tenantId: "contoso.onmicrosoft.com", clientId: "66666666-7777-4888-9999-000000000000", clientSecret: secret });
    await writeFile(credentialsPath, credentials);

    const output = await runStoreKeyCommand(["save"], { store: "microsoft", credentials: credentialsPath }, savedKeys, {});

    const saved = await savedKeys.store.microsoftCredentialsPath();
    expect(await readFile(saved!, "utf8")).toBe(credentials);
    if (process.platform !== "win32") expect((await stat(saved!)).mode & 0o777).toBe(0o600);
    expect(output).toBe(`Saved the Microsoft Store key in ${savedKeys.store.directory}\nUpload with: screenshots upload --store microsoft`);

    await runStoreKeyCommand(["remove"], { store: "microsoft" }, savedKeys, {});
    expect(await savedKeys.store.microsoftCredentialsPath()).toBeUndefined();
    expect(await readFile(credentialsPath, "utf8")).toBe(credentials);
  });

  it("rejects mixed or invalid Microsoft Store credentials without saving or quoting them", async () => {
    const credentialsPath = join(root, "msstore.json");
    await writeFile(credentialsPath, JSON.stringify({ tenantId: "../x", clientId: "app", clientSecret: "fake-secret-value" }));
    await expect(runStoreKeyCommand(["save"], { store: "microsoft", credentials: credentialsPath, "key-id": KEY_ID }, savedKeys, {}))
      .rejects.toThrow(/^Usage: /);
    await expect(runStoreKeyCommand(["save"], { store: "google", credentials: credentialsPath }, savedKeys, {})).rejects.toThrow(/^Usage: /);
    const error = await runStoreKeyCommand(["save"], { store: "microsoft", credentials: credentialsPath }, savedKeys, {})
      .catch((caught: Error) => caught);
    expect((error as Error).message).toMatch(/tenantId must be the Azure AD tenant ID/);
    expect((error as Error).message).not.toContain("fake-secret-value");
    expect(await savedKeys.store.microsoftCredentialsPath()).toBeUndefined();
  });

  it("refuses an agent session and a run without an interactive terminal", async () => {
    await expect(runStoreKeyCommand(["save"], appleFlags, savedKeys, { SCREENSHOT_STUDIO_AGENT: "1" }))
      .rejects.toThrow(/^screenshots store-key is a human-only action and does not run in an agent session/);
    await expect(runStoreKeyCommand(["save"], appleFlags, { store: savedKeys.store }, {}))
      .rejects.toThrow(/needs an interactive terminal/);
    await expect(runStoreKeyCommand([], {}, { store: savedKeys.store }, {})).rejects.toThrow(/^Usage: screenshots store-key/);
    expect(await savedKeys.store.appleCredentials()).toBeUndefined();
  });

  it("refuses a key folder inside a project", async () => {
    await writeFile(join(root, "app-store-screenshots.json"), "{}");
    await expect(runStoreKeyCommand(["save"], appleFlags, savedKeys, {})).rejects.toThrow(/would be inside the project/);
    expect(await savedKeys.store.appleCredentials()).toBeUndefined();
  });

  it("rejects incomplete, mixed and invalid keys without saving", async () => {
    await expect(runStoreKeyCommand(["save"], { store: "apple", "key-path": keyPath }, savedKeys, {})).rejects.toThrow(/^Usage: /);
    await expect(runStoreKeyCommand(["save"], { ...appleFlags, "service-account": keyPath }, savedKeys, {})).rejects.toThrow(/^Usage: /);
    await expect(runStoreKeyCommand(["remove"], appleFlags, savedKeys, {})).rejects.toThrow(/applies only to store-key save/);
    await writeFile(keyPath, "not a key");
    await expect(runStoreKeyCommand(["save"], appleFlags, savedKeys, {})).rejects.toThrow(/not a valid PEM key$/);
    expect(await savedKeys.store.appleCredentials()).toBeUndefined();
  });
});
