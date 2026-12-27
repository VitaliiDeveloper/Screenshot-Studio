// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { writeFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import {
  BLOB_BLOCK_BYTES,
  createMicrosoftStoreClient,
  createMicrosoftStoreTokenSource,
  MICROSOFT_STORE_ENDPOINTS,
  MicrosoftStoreRequestError,
  parseMicrosoftStoreCredentials,
  readMicrosoftStoreCredentials,
} from "./microsoft-store-client.js";

const TENANT = "11111111-2222-4333-8444-555555555555";
const CLIENT = "66666666-7777-4888-9999-000000000000";
const SECRET = "fake~client.secret-value_123";
const SAS = "https://ingest.blob.core.windows.net/ingestion/abc?sv=2014-02-14&sr=b&sig=FAKESIGNATURE%3D&se=2030-01-01T00%3A00%3A00Z&sp=rwl";

interface Call { url: string; method: string; headers: Record<string, string>; body: Buffer }

function recordingFetch(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const impl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const body = init?.body instanceof Uint8Array
      ? Buffer.from(init.body)
      : Buffer.from(init?.body === undefined || init.body === null ? "" : String(init.body));
    const call = { url: String(input), method: init?.method ?? "GET", headers: { ...(init?.headers as Record<string, string>) }, body };
    calls.push(call);
    return respond(call);
  });
  return { calls, fetch: impl as unknown as typeof fetch };
}

const json = (status: number, payload: unknown) => new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });

describe("Microsoft Store credentials", () => {
  afterEach(removeTempRoots);
  const valid = { tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET };

  it("accepts a tenant GUID or verified domain with a client GUID and a secret", () => {
    expect(parseMicrosoftStoreCredentials(JSON.stringify(valid))).toEqual(valid);
    expect(parseMicrosoftStoreCredentials(JSON.stringify({ ...valid, tenantId: "contoso.onmicrosoft.com" })).tenantId).toBe("contoso.onmicrosoft.com");
  });

  it.each([
    ["not JSON", `{"clientSecret":"${SECRET}"`, "not valid JSON"],
    ["an array", "[]", "needs tenantId, clientId and clientSecret"],
    ["a missing secret", JSON.stringify({ tenantId: TENANT, clientId: CLIENT }), "needs tenantId, clientId and clientSecret"],
    ["a tenant that is a path", JSON.stringify({ ...valid, tenantId: "../common" }), "tenantId must be the Azure AD tenant ID"],
    ["a client id that is not a GUID", JSON.stringify({ ...valid, clientId: "app" }), "clientId must be the Azure AD application (client) ID"],
    ["an empty secret", JSON.stringify({ ...valid, clientSecret: "" }), "clientSecret must be the key value"],
    ["a secret with a newline", JSON.stringify({ ...valid, clientSecret: `${SECRET}\n` }), "clientSecret must be the key value"],
  ])("rejects %s with a message that never quotes the file", (_case, text, message) => {
    let error: unknown;
    try {
      parseMicrosoftStoreCredentials(text);
    } catch (caught) {
      error = caught;
    }
    expect((error as Error).message).toContain(message);
    expect((error as Error).message).not.toContain(SECRET);
  });

  it("reports an unreadable file by its error code only", async () => {
    const root = await makeTempRoot("msstore-credentials-");
    await expect(readMicrosoftStoreCredentials(join(root, "missing.json"))).rejects.toThrow("Cannot read the Microsoft Store credentials file: ENOENT");
    await writeFile(join(root, "ok.json"), JSON.stringify(valid));
    await expect(readMicrosoftStoreCredentials(join(root, "ok.json"))).resolves.toEqual(valid);
  });
});

describe("createMicrosoftStoreTokenSource", () => {
  const credentials = { tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET };

  it("sends the client-credentials request for the submission API and reuses the token until close to expiry", async () => {
    let issued = 0;
    const { calls, fetch } = recordingFetch(() => json(200, { token_type: "Bearer", expires_in: "3599", access_token: `token-${++issued}` }));
    let clock = 1_000_000;
    const tokens = createMicrosoftStoreTokenSource(credentials, { authorityRoot: "https://login.example", fetch, now: () => clock });

    expect(await tokens.token()).toBe("token-1");
    clock += 50 * 60_000;
    expect(await tokens.token()).toBe("token-1");
    clock += 6 * 60_000;
    expect(await tokens.token()).toBe("token-2");

    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe(`https://login.example/${TENANT}/oauth2/token`);
    expect(calls[0]!.method).toBe("POST");
    expect(Object.fromEntries(new URLSearchParams(calls[0]!.body.toString()))).toEqual({
      grant_type: "client_credentials",
      client_id: CLIENT,
      client_secret: SECRET,
      resource: "https://manage.devcenter.microsoft.com",
    });
  });

  it("reports an Azure AD rejection by its description, never the secret", async () => {
    const { fetch } = recordingFetch(() => json(401, {
      error: "invalid_client",
      error_description: "AADSTS7000215: Invalid client secret provided.",
    }));
    const tokens = createMicrosoftStoreTokenSource(credentials, { authorityRoot: "https://login.example", fetch });
    const error = await tokens.token().catch((caught: Error) => caught);
    expect((error as Error).message).toBe("Azure AD token request failed: 401 AADSTS7000215: Invalid client secret provided.");
    expect((error as Error).message).not.toContain(SECRET);
  });

  it("rejects a response without a token", async () => {
    const { fetch } = recordingFetch(() => json(200, { token_type: "Bearer" }));
    await expect(createMicrosoftStoreTokenSource(credentials, { authorityRoot: "https://login.example", fetch }).token())
      .rejects.toThrow("Azure AD token request returned no access token");
  });
});

describe("createMicrosoftStoreClient", () => {
  const tokens = { token: async () => "fake-access-token" };
  const client = (fetchImpl: typeof fetch, isUploadUrl = MICROSOFT_STORE_ENDPOINTS.isUploadUrl) => createMicrosoftStoreClient({
    apiRoot: "https://api.example", storeId: "9NBLGGH4R315", tokens, fetch: fetchImpl, isUploadUrl,
  });

  it("calls the documented submission endpoints with the bearer token", async () => {
    const { calls, fetch } = recordingFetch(({ url, method }) => {
      if (method === "POST" && url.endsWith("/commit")) return json(200, { status: "CommitStarted" });
      if (url.endsWith("/status")) return json(200, { status: "CommitFailed", statusDetails: { errors: [{ code: "InvalidParameterValue", details: "Bad image" }, "junk"] } });
      if (method === "POST") return json(200, { id: "sub-2", fileUploadUrl: SAS });
      if (method === "DELETE") return new Response(null, { status: 204 });
      return json(200, { id: "x" });
    });
    const store = client(fetch);
    await store.getApplication();
    await store.getSubmission("pub-1");
    expect(await store.createSubmission()).toMatchObject({ id: "sub-2" });
    await store.updateSubmission("sub-2", { id: "sub-2", listings: {} });
    expect(await store.commitSubmission("sub-2")).toBe("CommitStarted");
    expect(await store.getSubmissionStatus("sub-2")).toEqual({
      status: "CommitFailed",
      errors: [{ code: "InvalidParameterValue", details: "Bad image" }],
    });
    await store.deleteSubmission("sub-2");

    const app = "https://api.example/v1.0/my/applications/9NBLGGH4R315";
    expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual([
      `GET ${app}`,
      `GET ${app}/submissions/pub-1`,
      `POST ${app}/submissions`,
      `PUT ${app}/submissions/sub-2`,
      `POST ${app}/submissions/sub-2/commit`,
      `GET ${app}/submissions/sub-2/status`,
      `DELETE ${app}/submissions/sub-2`,
    ]);
    expect(calls.every(({ headers }) => headers.authorization === "Bearer fake-access-token")).toBe(true);
    expect(calls[3]!.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(calls[3]!.body.toString())).toEqual({ id: "sub-2", listings: {} });
  });

  it("reports Partner Center and network failures without the request, host or token", async () => {
    const partner = client(recordingFetch(() => json(409, { code: "InvalidState", message: "The app has a pending submission." })).fetch);
    await expect(partner.createSubmission()).rejects.toThrow("Microsoft Store create submission failed: 409 InvalidState: The app has a pending submission.");

    const offline = client((async () => { throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }); }) as unknown as typeof fetch);
    const error = await offline.getApplication().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(MicrosoftStoreRequestError);
    expect(error).toMatchObject({ responded: false, message: "Microsoft Store get app failed: network error (ECONNREFUSED)" });

    const garbled = client(recordingFetch(() => new Response("<html>oops</html>", { status: 200 })).fetch);
    await expect(garbled.getApplication()).rejects.toMatchObject({ responded: false, message: "Microsoft Store get app failed: unreadable response" });

    const missingId = client(recordingFetch(() => json(200, { fileUploadUrl: SAS })).fetch);
    await expect(missingId.createSubmission()).rejects.toThrow("Microsoft Store create submission returned no submission id");
  });

  it("uploads the archive as 4 MiB blocks and an ordered block list, without the Azure AD token", async () => {
    const { calls, fetch } = recordingFetch(() => new Response(null, { status: 201 }));
    const archive = new Uint8Array(BLOB_BLOCK_BYTES * 2 + 10).map((_, index) => index % 251);

    await client(fetch).uploadArchive(SAS, archive);

    expect(calls).toHaveLength(4);
    const blocks = calls.slice(0, 3).map(({ url }) => new URL(url));
    for (const url of blocks) {
      expect(url.origin + url.pathname).toBe("https://ingest.blob.core.windows.net/ingestion/abc");
      expect(url.searchParams.get("sig")).toBe("FAKESIGNATURE=");
      expect(url.searchParams.get("comp")).toBe("block");
    }
    const ids = blocks.map((url) => url.searchParams.get("blockid")!);
    expect(new Set(ids.map((id) => id.length)).size).toBe(1);
    expect(Buffer.concat(calls.slice(0, 3).map(({ body }) => body)).equals(Buffer.from(archive))).toBe(true);
    expect(calls.slice(0, 3).map(({ body }) => body.length)).toEqual([BLOB_BLOCK_BYTES, BLOB_BLOCK_BYTES, 10]);
    const list = calls[3]!;
    expect(new URL(list.url).searchParams.get("comp")).toBe("blocklist");
    expect(list.body.toString()).toBe(`<?xml version="1.0" encoding="utf-8"?><BlockList>${ids.map((id) => `<Latest>${id}</Latest>`).join("")}</BlockList>`);
    expect(calls.every(({ method, headers }) => method === "PUT" && headers.authorization === undefined)).toBe(true);
  });

  it("refuses a non-HTTPS upload URL and reports storage errors without the signature", async () => {
    const { calls, fetch } = recordingFetch(() => new Response(
      "<?xml version=\"1.0\"?><Error><Code>AuthenticationFailed</Code><Message>Signature did not match sig=FAKESIGNATURE</Message></Error>",
      { status: 403 },
    ));
    await expect(client(fetch).uploadArchive("http://ingest.example/abc?sig=FAKESIGNATURE", new Uint8Array(1)))
      .rejects.toThrow("Microsoft Store returned a file upload URL that is not HTTPS; nothing was uploaded");
    expect(calls).toHaveLength(0);

    const error = await client(fetch).uploadArchive(SAS, new Uint8Array(1)).catch((caught: Error) => caught);
    expect((error as Error).message).toBe("Azure Storage Put Block failed: 403 AuthenticationFailed");
    expect((error as Error).message).not.toContain("FAKESIGNATURE");
  });

  it("uploads an empty archive as one empty block", async () => {
    const { calls, fetch } = recordingFetch(() => new Response(null, { status: 201 }));
    await client(fetch).uploadArchive(SAS, new Uint8Array(0));
    expect(calls.map(({ url }) => new URL(url).searchParams.get("comp"))).toEqual(["block", "blocklist"]);
  });
});
