// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { expect } from "vitest";
import {
  AppStoreConnectRequestError,
  createAppStoreConnectClient,
  type AppStoreConnectKey,
} from "./app-store-connect-client.js";

// Every key these tests use is generated per run; no real credential is ever read.
export const API_ROOT = "https://asc.invalid";
export const KEY_ID = "FAKEKEY000";
export const ISSUER_ID = "00000000-0000-4000-8000-000000000000";

export function fakeKeyPair(): { key: AppStoreConnectKey; publicKey: KeyObject; pem: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  return { key: { keyId: KEY_ID, issuerId: ISSUER_ID, privateKey }, publicKey, pem };
}

interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: RequestInit["body"];
  signal: AbortSignal | null | undefined;
}

type Responder = (request: RecordedRequest) => Response | Promise<Response>;

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** An in-memory `fetch` that answers each request with the next responder, in order. */
export function scriptedFetch(...responders: Responder[]) {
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

export function client(fetchImpl: typeof fetch, overrides: Partial<Parameters<typeof createAppStoreConnectClient>[0]> = {}) {
  return createAppStoreConnectClient({ apiRoot: API_ROOT, key: fakeKeyPair().key, fetch: fetchImpl, ...overrides });
}

export async function rejection(promise: Promise<unknown>): Promise<AppStoreConnectRequestError> {
  const error = await promise.then(() => undefined, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(AppStoreConnectRequestError);
  return error as AppStoreConnectRequestError;
}
