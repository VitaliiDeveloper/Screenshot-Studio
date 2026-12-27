// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { jsonError } from "@web/lib/api-error-response.server.js";
import { isRecord } from "@web/lib/json-guards.js";
import {
  assertCredentialsOutsideProject,
  sharedStoreCredentialStore,
  StoreCredentialError,
  storeCredentialStatuses,
  type StoreCredentialStore,
  type StoreKeyId,
  validateAppleCredentials,
} from "@web/lib/store-credentials.server.js";

export interface StoreCredentialRouteDependencies {
  credentials?: StoreCredentialStore;
}

/** A service-account JSON, a `.p8` key, or Azure AD client credentials are a few KiB; anything larger is not a key. */
const MAX_BODY_BYTES = 64 * 1024;

const STORE_KEY_IDS: readonly StoreKeyId[] = ["google", "apple", "microsoft"];

async function statusResponse(credentials: StoreCredentialStore, status = 200): Promise<Response> {
  return Response.json({ stores: await storeCredentialStatuses(credentials) }, { status, headers: { "cache-control": "no-store" } });
}

/**
 * The `{ tenantId, clientId, clientSecret }` file `screenshots upload --store microsoft` reads, built
 * from the three Partner Center values; the key store validates it with the upload's own parser.
 */
function microsoftCredentialsJson(body: Record<string, unknown>): string {
  const { tenantId, clientId, clientSecret } = body;
  if (typeof tenantId !== "string" || typeof clientId !== "string" || typeof clientSecret !== "string") {
    throw new StoreCredentialError("Microsoft Store credentials need tenantId, clientId and clientSecret");
  }
  return `${JSON.stringify({ tenantId: tenantId.trim(), clientId: clientId.trim(), clientSecret })}\n`;
}

export function handleStoreCredentialsGet(
  { credentials = sharedStoreCredentialStore() }: StoreCredentialRouteDependencies = {},
): Promise<Response> {
  return statusResponse(credentials);
}

/** Saves one store's key. The response is the status only; key material is never echoed back. */
export async function handleStoreCredentialsPost(
  req: Request,
  projectDirectory: string,
  { credentials = sharedStoreCredentialStore() }: StoreCredentialRouteDependencies = {},
): Promise<Response> {
  const tooLarge = () => jsonError(413, "The key is larger than any store key");
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return tooLarge();
  // A chunked body declares no length, so it is checked again once read.
  const text = await req.text().catch(() => "");
  if (text.length > MAX_BODY_BYTES) return tooLarge();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return jsonError(400, "request body must be a JSON object with a store and its key");
  }
  if (!isRecord(body)) return jsonError(400, "request body must be a JSON object with a store and its key");
  try {
    await assertCredentialsOutsideProject(credentials, projectDirectory);
    if (body.store === "google" && typeof body.serviceAccount === "string") {
      await credentials.setGoogle(body.serviceAccount);
    } else if (body.store === "apple") {
      await credentials.setApple(validateAppleCredentials({ keyId: body.keyId, issuerId: body.issuerId, privateKey: body.privateKey }));
    } else if (body.store === "microsoft") {
      await credentials.setMicrosoft(microsoftCredentialsJson(body));
    } else {
      return jsonError(
        400,
        "store must be google with a serviceAccount, apple with keyId, issuerId and privateKey, or microsoft with tenantId, clientId and clientSecret",
      );
    }
  } catch (error) {
    if (error instanceof StoreCredentialError) return jsonError(422, error.message);
    return jsonError(500, "The store key could not be saved");
  }
  return statusResponse(credentials);
}

export async function handleStoreCredentialsDelete(
  req: Request,
  { credentials = sharedStoreCredentialStore() }: StoreCredentialRouteDependencies = {},
): Promise<Response> {
  const store = new URL(req.url).searchParams.get("store");
  if (!STORE_KEY_IDS.includes(store as StoreKeyId)) return jsonError(400, "store must be google, apple or microsoft");
  await credentials.clear(store as StoreKeyId);
  return statusResponse(credentials);
}
