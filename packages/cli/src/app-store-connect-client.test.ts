// SPDX-License-Identifier: Apache-2.0
import { createHash, generateKeyPairSync, verify, type KeyObject } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  APP_STORE_CONNECT_API_ROOT,
  AppStoreConnectRequestError,
  EDITABLE_VERSION_STATES,
  appStoreConnectToken,
  createAppStoreConnectClient,
  readAppStoreConnectKey,
  type AppStoreConnectKey,
} from "./app-store-connect-client.js";

// Every key in this file is generated per run; no real credential is ever read.
const API_ROOT = "https://asc.invalid";
const KEY_ID = "FAKEKEY000";
const ISSUER_ID = "00000000-0000-4000-8000-000000000000";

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

function fakeKeyPair(): { key: AppStoreConnectKey; publicKey: KeyObject; pem: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  return { key: { keyId: KEY_ID, issuerId: ISSUER_ID, privateKey }, publicKey, pem };
}

function decode(segment: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(segment, "base64url").toString()) as Record<string, unknown>;
}

interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: RequestInit["body"];
  signal: AbortSignal | null | undefined;
}

type Responder = (request: RecordedRequest) => Response | Promise<Response>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** An in-memory `fetch` that answers each request with the next responder, in order. */
function scriptedFetch(...responders: Responder[]) {
  const requests: RecordedRequest[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request: RecordedRequest = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: { ...(init?.headers as Record<string, string> | undefined) },
      body: init?.body,
      signal: init?.signal,
    };
    requests.push(request);
    const responder = responders.shift();
    if (!responder) throw new Error(`Unexpected request ${request.method} ${request.url}`);
    return responder(request);
  }) as typeof fetch;
  return { fetchImpl, requests };
}

function client(fetchImpl: typeof fetch, overrides: Partial<Parameters<typeof createAppStoreConnectClient>[0]> = {}) {
  return createAppStoreConnectClient({ apiRoot: API_ROOT, key: fakeKeyPair().key, fetch: fetchImpl, ...overrides });
}

async function keyError(promise: Promise<AppStoreConnectKey>): Promise<Error> {
  const error = await promise.then(() => undefined, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(Error);
  return error as Error;
}

async function rejection(promise: Promise<unknown>): Promise<AppStoreConnectRequestError> {
  const error = await promise.then(() => undefined, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(AppStoreConnectRequestError);
  return error as AppStoreConnectRequestError;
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

describe("createAppStoreConnectClient", () => {
  it("defaults to the fixed production API root", () => {
    expect(APP_STORE_CONNECT_API_ROOT).toBe("https://api.appstoreconnect.apple.com");
  });

  it("lists editable versions with the platform and state filters", async () => {
    const { fetchImpl, requests } = scriptedFetch(() => json({
      data: [
        { id: "ver-1", attributes: { versionString: "1.2", appVersionState: "PREPARE_FOR_SUBMISSION" } },
        { id: "ver-2" },
      ],
    }));

    await expect(client(fetchImpl).listEditableVersions("app/1", "IOS")).resolves.toEqual([
      { id: "ver-1", versionString: "1.2", state: "PREPARE_FOR_SUBMISSION" },
      { id: "ver-2", versionString: "", state: "" },
    ]);

    const [request] = requests;
    const url = new URL(request!.url);
    expect(url.origin).toBe(API_ROOT);
    expect(url.pathname).toBe("/v1/apps/app%2F1/appStoreVersions");
    expect(url.searchParams.get("filter[platform]")).toBe("IOS");
    expect(url.searchParams.get("filter[appVersionState]")).toBe(EDITABLE_VERSION_STATES.join(","));
    expect(url.searchParams.get("limit")).toBe("200");
    expect(request!.method).toBe("GET");
    expect(request!.headers.authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(request!.headers).not.toHaveProperty("content-type");
    expect(request!.body).toBeUndefined();
    expect(request!.signal).toBeInstanceOf(AbortSignal);
  });

  it("maps localizations, screenshot sets and screenshots, treating missing data as empty", async () => {
    const { fetchImpl, requests } = scriptedFetch(
      () => json({ data: [{ id: "loc-1", attributes: { locale: "en-US" } }, { id: "loc-2" }] }),
      () => json({ data: [{ id: "set-1", attributes: { screenshotDisplayType: "APP_IPHONE_67" } }, { id: "set-2" }] }),
      () => json({ data: [{ id: "shot-1", attributes: { fileName: "a.png" } }] }),
      () => json({}),
      () => new Response(null, { status: 200 }),
    );
    const asc = client(fetchImpl);

    await expect(asc.listLocalizations("ver 1")).resolves.toEqual([
      { id: "loc-1", locale: "en-US" },
      { id: "loc-2", locale: "" },
    ]);
    await expect(asc.listScreenshotSets("loc-1")).resolves.toEqual([
      { id: "set-1", displayType: "APP_IPHONE_67" },
      { id: "set-2", displayType: "" },
    ]);
    await expect(asc.listScreenshots("set-1")).resolves.toEqual([{ id: "shot-1" }]);
    await expect(asc.listScreenshots("set-2")).resolves.toEqual([]);
    await expect(asc.listLocalizations("ver-2")).resolves.toEqual([]);

    expect(requests.map(({ url }) => url.slice(API_ROOT.length))).toEqual([
      "/v1/appStoreVersions/ver%201/appStoreVersionLocalizations?limit=200",
      "/v1/appStoreVersionLocalizations/loc-1/appScreenshotSets?limit=200",
      "/v1/appScreenshotSets/set-1/appScreenshots?limit=200",
      "/v1/appScreenshotSets/set-2/appScreenshots?limit=200",
      "/v1/appStoreVersions/ver-2/appStoreVersionLocalizations?limit=200",
    ]);
  });

  it("creates a screenshot set with a JSON body and returns its id", async () => {
    const { fetchImpl, requests } = scriptedFetch(() => json({ data: { id: "set-9" } }, 201));

    await expect(client(fetchImpl).createScreenshotSet("loc-1", "APP_IPHONE_67")).resolves.toBe("set-9");

    const [request] = requests;
    expect(request!.method).toBe("POST");
    expect(request!.url).toBe(`${API_ROOT}/v1/appScreenshotSets`);
    expect(request!.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(request!.body as string)).toEqual({
      data: {
        type: "appScreenshotSets",
        attributes: { screenshotDisplayType: "APP_IPHONE_67" },
        relationships: { appStoreVersionLocalization: { data: { type: "appStoreVersionLocalizations", id: "loc-1" } } },
      },
    });
  });

  it("rejects a created screenshot set without an id", async () => {
    const { fetchImpl } = scriptedFetch(() => json({ data: { id: 42 } }, 201));
    await expect(client(fetchImpl).createScreenshotSet("loc-1", "APP_IPHONE_67"))
      .rejects.toThrow("App Store Connect appScreenshotSets create returned no id");
  });

  it("deletes a screenshot by its encoded id and accepts an empty 204 body", async () => {
    const { fetchImpl, requests } = scriptedFetch(() => new Response(null, { status: 204 }));

    await expect(client(fetchImpl).deleteScreenshot("shot/1?x")).resolves.toBeUndefined();

    expect(requests[0]!.method).toBe("DELETE");
    expect(requests[0]!.url).toBe(`${API_ROOT}/v1/appScreenshots/shot%2F1%3Fx`);
  });

  describe("bearer token", () => {
    it("reuses one token until a minute before expiry, then issues a new one", async () => {
      let nowMs = 1_700_000_000_000;
      const ok = () => json({ data: [] });
      const { fetchImpl, requests } = scriptedFetch(ok, ok, ok, ok);
      const asc = client(fetchImpl, { now: () => nowMs });

      await asc.listLocalizations("v");
      nowMs += (15 * 60 - 61) * 1000;
      await asc.listLocalizations("v");
      nowMs += 1000;
      await asc.listLocalizations("v");
      await asc.listLocalizations("v");

      const tokens = requests.map(({ headers }) => headers.authorization);
      expect(tokens[1]).toBe(tokens[0]);
      expect(tokens[2]).not.toBe(tokens[0]);
      expect(tokens[3]).toBe(tokens[2]);
      const claims = decode(tokens[2]!.slice("Bearer ".length).split(".")[1]!);
      expect(claims.iat).toBe(Math.floor(nowMs / 1000));
    });
  });

  describe("failures", () => {
    it("reports the status and the first error detail, marked as responded", async () => {
      const { fetchImpl } = scriptedFetch(() => json({
        errors: [{ title: "Forbidden", detail: "The API key in the request is not allowed." }, { detail: "second" }],
      }, 403));
      const error = await rejection(client(fetchImpl).listLocalizations("v"));
      expect(error.message).toBe(
        "App Store Connect appStoreVersionLocalizations list failed: 403 The API key in the request is not allowed.",
      );
      expect(error.responded).toBe(true);
    });

    it("falls back to the error title and caps long details at 500 characters", async () => {
      const titled = scriptedFetch(() => json({ errors: [{ title: "Conflict", detail: 7 }] }, 409));
      expect((await rejection(client(titled.fetchImpl).deleteScreenshot("s"))).message)
        .toBe("App Store Connect appScreenshots delete failed: 409 Conflict");

      const long = scriptedFetch(() => json({ errors: [{ detail: "x".repeat(2_000) }] }, 422));
      const message = (await rejection(client(long.fetchImpl).deleteScreenshot("s"))).message;
      expect(message).toBe(`App Store Connect appScreenshots delete failed: 422 ${"x".repeat(500)}`);
    });

    it("reports only the status for a non-JSON or detail-less error body", async () => {
      const html = scriptedFetch(() => new Response("<html>gateway</html>", { status: 502 }));
      const error = await rejection(client(html.fetchImpl).listScreenshots("set"));
      expect(error.message).toBe("App Store Connect appScreenshots list failed: 502");
      expect(error.responded).toBe(true);

      const empty = scriptedFetch(() => json({ errors: [] }, 500));
      expect((await rejection(client(empty.fetchImpl).listScreenshots("set"))).message)
        .toBe("App Store Connect appScreenshots list failed: 500");
    });

    it("treats an unparseable success body as an unknown outcome without quoting it", async () => {
      const body = "{\"data\": SECRET-LOOKING-BODY";
      const { fetchImpl } = scriptedFetch(() => new Response(body, { status: 200 }));
      const error = await rejection(client(fetchImpl).createScreenshotSet("loc", "APP_IPHONE_67"));
      expect(error.message).toBe("App Store Connect appScreenshotSets create failed: unreadable response");
      expect(error.message).not.toContain("SECRET");
      expect(error.responded).toBe(false);
    });

    it("treats a success body that times out while reading as an unknown outcome", async () => {
      const { fetchImpl } = scriptedFetch(() => new Response(new ReadableStream({
        pull() {
          throw new DOMException("The operation timed out.", "TimeoutError");
        },
      }), { status: 200 }));
      const error = await rejection(client(fetchImpl).listLocalizations("v"));
      expect(error.message).toBe("App Store Connect appStoreVersionLocalizations list failed: network error (timeout)");
      expect(error.responded).toBe(false);
    });

    it("reports a network failure by its code without the host", async () => {
      const { fetchImpl } = scriptedFetch(() => {
        throw new TypeError("fetch failed", {
          cause: Object.assign(new Error("connect ECONNREFUSED asc.invalid:443"), { code: "ECONNREFUSED" }),
        });
      });
      const error = await rejection(client(fetchImpl).listLocalizations("v"));
      expect(error.message).toBe("App Store Connect appStoreVersionLocalizations list failed: network error (ECONNREFUSED)");
      expect(error.message).not.toContain("asc.invalid");
      expect(error.responded).toBe(false);
    });

    it("reports a network failure without a code generically", async () => {
      const { fetchImpl } = scriptedFetch(() => {
        throw new TypeError("fetch failed");
      });
      expect((await rejection(client(fetchImpl).listLocalizations("v"))).message)
        .toBe("App Store Connect appStoreVersionLocalizations list failed: network error");
    });

    it("aborts a stalled request after the configured timeout", async () => {
      const { fetchImpl } = scriptedFetch(({ signal }) => new Promise<Response>((_resolve, reject) => {
        signal!.addEventListener("abort", () => reject(signal!.reason as Error), { once: true });
      }));
      const error = await rejection(client(fetchImpl, { timeoutMs: 20 }).listLocalizations("v"));
      expect(error.message).toBe("App Store Connect appStoreVersionLocalizations list failed: network error (timeout)");
      expect(error.responded).toBe(false);
    });
  });

  describe("uploadScreenshot", () => {
    const png = Buffer.from(Array.from({ length: 10 }, (_, index) => index));

    function reserved(operations: unknown) {
      return () => json({ data: { id: "shot-1", attributes: { uploadOperations: operations } } }, 201);
    }

    it("reserves, uploads each part without the API token, and commits with the MD5 checksum", async () => {
      const { fetchImpl, requests } = scriptedFetch(
        reserved([
          { method: "PUT", url: "https://assets.invalid/part-1", offset: 0, length: 6,
            requestHeaders: [{ name: "Content-Type", value: "image/png" }] },
          { method: "PUT", url: "https://assets.invalid/part-2", offset: 6, length: 4 },
        ]),
        () => new Response("ok", { status: 200 }),
        () => new Response(null, { status: 200 }),
        () => json({ data: { id: "shot-1" } }),
      );

      await expect(client(fetchImpl).uploadScreenshot("set-1", "01.png", png)).resolves.toBe("shot-1");

      const [reserve, part1, part2, commit] = requests;
      expect(reserve!.method).toBe("POST");
      expect(reserve!.url).toBe(`${API_ROOT}/v1/appScreenshots`);
      expect(JSON.parse(reserve!.body as string)).toEqual({
        data: {
          type: "appScreenshots",
          attributes: { fileName: "01.png", fileSize: 10 },
          relationships: { appScreenshotSet: { data: { type: "appScreenshotSets", id: "set-1" } } },
        },
      });

      expect(part1!.url).toBe("https://assets.invalid/part-1");
      expect(part1!.method).toBe("PUT");
      expect(part1!.headers).toEqual({ "Content-Type": "image/png" });
      expect(Buffer.from(part1!.body as Uint8Array)).toEqual(png.subarray(0, 6));
      expect(part2!.headers).toEqual({});
      expect(Buffer.from(part2!.body as Uint8Array)).toEqual(png.subarray(6, 10));
      for (const part of [part1!, part2!]) {
        expect(JSON.stringify(part.headers).toLowerCase()).not.toContain("authorization");
        expect(part.signal).toBeInstanceOf(AbortSignal);
      }

      expect(commit!.method).toBe("PATCH");
      expect(commit!.url).toBe(`${API_ROOT}/v1/appScreenshots/shot-1`);
      expect(JSON.parse(commit!.body as string)).toEqual({
        data: {
          type: "appScreenshots",
          id: "shot-1",
          attributes: { uploaded: true, sourceFileChecksum: createHash("md5").update(png).digest("hex") },
        },
      });
    });

    it("rejects a reservation without upload operations before uploading anything", async () => {
      const missing = scriptedFetch(() => json({ data: { id: "shot-1", attributes: {} } }, 201));
      await expect(client(missing.fetchImpl).uploadScreenshot("set-1", "01.png", png))
        .rejects.toThrow("App Store Connect appScreenshots reserve returned no upload operations");
      expect(missing.requests).toHaveLength(1);

      const withoutId = scriptedFetch(() => json({ data: { attributes: { uploadOperations: [] } } }, 201));
      await expect(client(withoutId.fetchImpl).uploadScreenshot("set-1", "01.png", png))
        .rejects.toThrow("App Store Connect appScreenshots reserve returned no upload operations");
      expect(withoutId.requests).toHaveLength(1);
    });

    it("stops at a rejected part, reports only its status, and never commits", async () => {
      let drained = false;
      const { fetchImpl, requests } = scriptedFetch(
        reserved([
          { method: "PUT", url: "https://assets.invalid/part-1", offset: 0, length: 5 },
          { method: "PUT", url: "https://assets.invalid/part-2", offset: 5, length: 5 },
        ]),
        () => new Response(new ReadableStream({
          pull(controller) {
            controller.enqueue(new TextEncoder().encode("<Error>SignatureDoesNotMatch</Error>"));
            controller.close();
            drained = true;
          },
        }), { status: 403 }),
      );

      const error = await rejection(client(fetchImpl).uploadScreenshot("set-1", "01.png", png));
      expect(error.message).toBe("App Store Connect screenshot upload failed: 403");
      expect(error.message).not.toContain("SignatureDoesNotMatch");
      expect(error.responded).toBe(true);
      expect(requests).toHaveLength(2);
      expect(drained).toBe(true);
    });

    it("reports a part that gets no response as an unknown outcome", async () => {
      const { fetchImpl, requests } = scriptedFetch(
        reserved([{ method: "PUT", url: "https://assets.invalid/part-1", offset: 0, length: 10 }]),
        () => {
          throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
        },
      );
      const error = await rejection(client(fetchImpl).uploadScreenshot("set-1", "01.png", png));
      expect(error.message).toBe("App Store Connect screenshot upload failed: network error (ECONNRESET)");
      expect(error.responded).toBe(false);
      expect(requests).toHaveLength(2);
    });

    it("still fails on a rejected part whose body cannot be drained", async () => {
      const { fetchImpl } = scriptedFetch(
        reserved([{ method: "PUT", url: "https://assets.invalid/part-1", offset: 0, length: 10 }]),
        () => new Response(new ReadableStream({
          pull() {
            throw new Error("socket closed");
          },
        }), { status: 500 }),
      );
      expect((await rejection(client(fetchImpl).uploadScreenshot("set-1", "01.png", png))).message)
        .toBe("App Store Connect screenshot upload failed: 500");
    });

    it("surfaces a failed commit after every part uploaded", async () => {
      const { fetchImpl, requests } = scriptedFetch(
        reserved([{ method: "PUT", url: "https://assets.invalid/part-1", offset: 0, length: 10 }]),
        () => new Response(null, { status: 200 }),
        () => json({ errors: [{ detail: "Checksum mismatch" }] }, 409),
      );
      const error = await rejection(client(fetchImpl).uploadScreenshot("set-1", "01.png", png));
      expect(error.message).toBe("App Store Connect appScreenshots commit failed: 409 Checksum mismatch");
      expect(error.responded).toBe(true);
      expect(requests.map(({ method }) => method)).toEqual(["POST", "PUT", "PATCH"]);
    });
  });

  describe("waitForProcessing", () => {
    function delivery(state: string, errors?: Array<{ code?: string; description?: string }>) {
      return () => json({ data: { id: "shot-1", attributes: { assetDeliveryState: { state, errors } } } });
    }

    it("returns once processing completes, polling in between", async () => {
      const { fetchImpl, requests } = scriptedFetch(
        delivery("AWAITING_UPLOAD"),
        delivery("UPLOAD_COMPLETE"),
        delivery("COMPLETE"),
      );
      await expect(client(fetchImpl, { pollIntervalMs: 0 }).waitForProcessing("shot/1")).resolves.toBeUndefined();
      expect(requests).toHaveLength(3);
      for (const request of requests) {
        expect(request.method).toBe("GET");
        expect(request.url).toBe(`${API_ROOT}/v1/appScreenshots/shot%2F1`);
      }
    });

    it("keeps polling while the delivery state is absent", async () => {
      const { fetchImpl, requests } = scriptedFetch(() => json({ data: { id: "shot-1" } }), delivery("COMPLETE"));
      await expect(client(fetchImpl, { pollIntervalMs: 0 }).waitForProcessing("shot-1")).resolves.toBeUndefined();
      expect(requests).toHaveLength(2);
    });

    it("reports Apple's processing errors, preferring descriptions over codes", async () => {
      const { fetchImpl } = scriptedFetch(delivery("FAILED", [
        { code: "IMAGE_TOO_SMALL", description: "The image is too small." },
        { code: "IMAGE_ALPHA_NOT_ALLOWED" },
        {},
      ]));
      const error = await rejection(client(fetchImpl).waitForProcessing("shot-1"));
      expect(error.message).toBe(
        "App Store Connect could not process a screenshot: The image is too small.; IMAGE_ALPHA_NOT_ALLOWED",
      );
      expect(error.responded).toBe(true);
    });

    it("reports a failure without reasons and caps long reasons at 500 characters", async () => {
      const bare = scriptedFetch(delivery("FAILED"));
      expect((await rejection(client(bare.fetchImpl).waitForProcessing("shot-1"))).message)
        .toBe("App Store Connect could not process a screenshot");

      const long = scriptedFetch(delivery("FAILED", [{ description: "y".repeat(800) }]));
      expect((await rejection(client(long.fetchImpl).waitForProcessing("shot-1"))).message)
        .toBe(`App Store Connect could not process a screenshot: ${"y".repeat(500)}`);
    });

    it("gives up after the processing timeout", async () => {
      let nowMs = 0;
      const pending = () => {
        nowMs += 400;
        return json({ data: { id: "shot-1", attributes: { assetDeliveryState: { state: "UPLOAD_COMPLETE" } } } });
      };
      const { fetchImpl, requests } = scriptedFetch(pending, pending, pending, pending);
      const error = await rejection(client(fetchImpl, {
        now: () => nowMs,
        pollIntervalMs: 0,
        processingTimeoutMs: 1_000,
      }).waitForProcessing("shot-1"));
      expect(error.message).toBe("App Store Connect did not finish processing a screenshot in time");
      expect(error.responded).toBe(true);
      expect(requests).toHaveLength(3);
    });

    it("propagates a read failure while polling", async () => {
      const { fetchImpl } = scriptedFetch(delivery("UPLOAD_COMPLETE"), () => json({}, 503));
      const error = await rejection(client(fetchImpl, { pollIntervalMs: 0 }).waitForProcessing("shot-1"));
      expect(error.message).toBe("App Store Connect appScreenshots read failed: 503");
    });
  });
});
