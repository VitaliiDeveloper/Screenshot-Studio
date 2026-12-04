// SPDX-License-Identifier: Apache-2.0
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appStoreConnectToken, readAppStoreConnectKey, type AppStoreConnectKey } from "./app-store-connect-client.js";
import { fakeKeyPair, ISSUER_ID, KEY_ID } from "./app-store-connect-client-test-fixtures.js";
import { decode } from "./app-store-connect-test-support.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function keyFile(content: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "asc-key-"));
  roots.push(root);
  const path = join(root, "AuthKey_FAKE.p8");
  await writeFile(path, content);
  return path;
}

async function keyError(promise: Promise<AppStoreConnectKey>): Promise<Error> {
  const error = await promise.then(() => undefined, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(Error);
  return error as Error;
}

describe("readAppStoreConnectKey", () => {
  it("reads a P-256 PKCS#8 key and keeps the identifiers", async () => {
    const { pem } = fakeKeyPair();
    const key = await readAppStoreConnectKey(await keyFile(pem), KEY_ID, ISSUER_ID);
    expect(key.keyId).toBe(KEY_ID);
    expect(key.issuerId).toBe(ISSUER_ID);
    expect(key.privateKey.asymmetricKeyType).toBe("ec");
    expect(key.privateKey.asymmetricKeyDetails?.namedCurve).toBe("prime256v1");
  });

  it("reports an unreadable file by errno only", async () => {
    const root = await mkdtemp(join(tmpdir(), "asc-key-missing-"));
    roots.push(root);
    const missing = join(root, "AuthKey_MISSING.p8");
    const error = await keyError(readAppStoreConnectKey(missing, KEY_ID, ISSUER_ID));
    expect(error.message).toBe("Cannot read the App Store Connect API key file: ENOENT");
    expect(error.message).not.toContain(missing);
    expect(error.cause).toMatchObject({ code: "ENOENT" });
  });

  it("reports a directory path by errno only", async () => {
    const root = await mkdtemp(join(tmpdir(), "asc-key-directory-"));
    roots.push(root);
    const directory = join(root, "AuthKey_DIR.p8");
    await mkdir(directory);
    await expect(readAppStoreConnectKey(directory, KEY_ID, ISSUER_ID))
      .rejects.toThrow(/^Cannot read the App Store Connect API key file: E[A-Z]+$/);
  });

  it("never quotes the file content when it is not a PEM key", async () => {
    const content = "not-a-key-but-a-secret-looking-line-0123456789";
    const error = await keyError(readAppStoreConnectKey(await keyFile(content), KEY_ID, ISSUER_ID));
    expect(error.message).toBe("The App Store Connect API key file is not a valid PEM key");
    expect(error.message).not.toContain(content);
    expect(error.cause).toBeUndefined();
  });

  it("rejects a public key PEM", async () => {
    const { publicKey } = fakeKeyPair();
    const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
    await expect(readAppStoreConnectKey(await keyFile(pem), KEY_ID, ISSUER_ID))
      .rejects.toThrow("The App Store Connect API key file is not a valid PEM key");
  });

  it.each([
    ["an RSA key", () => generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey],
    ["a P-384 EC key", () => generateKeyPairSync("ec", { namedCurve: "secp384r1" }).privateKey],
    ["an Ed25519 key", () => generateKeyPairSync("ed25519").privateKey],
  ])("rejects %s", async (_label, makeKey) => {
    const pem = makeKey().export({ type: "pkcs8", format: "pem" }).toString();
    await expect(readAppStoreConnectKey(await keyFile(pem), KEY_ID, ISSUER_ID))
      .rejects.toThrow("The App Store Connect API key file is not a P-256 EC key (.p8 from App Store Connect)");
  });
});

describe("appStoreConnectToken", () => {
  it("signs an ES256 JWT with raw r||s and a 15-minute lifetime", () => {
    const { key, publicKey } = fakeKeyPair();
    const token = appStoreConnectToken(key, 1_700_000_000);
    const [head = "", claims = "", signature = ""] = token.split(".");

    expect(decode(head)).toEqual({ alg: "ES256", kid: KEY_ID, typ: "JWT" });
    expect(decode(claims)).toEqual({
      iss: ISSUER_ID,
      iat: 1_700_000_000,
      exp: 1_700_000_000 + 15 * 60,
      aud: "appstoreconnect-v1",
    });
    const raw = Buffer.from(signature, "base64url");
    expect(raw).toHaveLength(64);
    expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, raw))
      .toBe(true);
    expect(token).not.toMatch(/[+/=]/);
  });
});
