// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile } from "node:fs/promises";

/**
 * Production endpoints are fixed in code; only tests inject others, never the environment.
 * `isUploadUrl` guards the SAS URI the API hands back before any screenshot is sent to it.
 */
export interface MicrosoftStoreEndpoints {
  apiRoot: string;
  /** The Azure AD (Microsoft Entra ID) authority; the tenant id is appended as a path segment. */
  authorityRoot: string;
  isUploadUrl: (url: URL) => boolean;
}

export const MICROSOFT_STORE_ENDPOINTS: MicrosoftStoreEndpoints = {
  apiRoot: "https://manage.devcenter.microsoft.com",
  authorityRoot: "https://login.microsoftonline.com",
  isUploadUrl: (url) => url.protocol === "https:",
};

/** The `resource` the Microsoft Store submission API requires on the client-credentials token request. */
export const MICROSOFT_STORE_RESOURCE = "https://manage.devcenter.microsoft.com";
/** A stalled request must not hold a submission open forever; an abort is reported as no response. */
const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
/** One 4 MiB block may take a while on a slow uplink; it is still bounded. */
const DEFAULT_BLOCK_TIMEOUT_MS = 300_000;
/**
 * The SAS URIs Partner Center issues may carry an old storage service version (`sv=2014-02-14` in the
 * documentation), where one `Put Block` takes at most 4 MiB and one `Put Blob` at most 64 MiB. Blocks of
 * 4 MiB committed with `Put Block List` work on every service version.
 */
export const BLOB_BLOCK_BYTES = 4 * 1024 * 1024;
/** Tokens last 60 minutes; one is replaced this long before it expires. */
const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;

export interface MicrosoftStoreCredentials {
  tenantId: string;
  clientId: string;
  clientSecret: string;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A verified domain such as contoso.onmicrosoft.com; the tenant becomes a URL path segment. */
const TENANT_DOMAIN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

/**
 * Checks the credentials file Partner Center's Azure AD application values go into. Messages are fixed
 * text: a parser message would quote the input, which holds the client secret.
 */
export function parseMicrosoftStoreCredentials(text: string): MicrosoftStoreCredentials {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("The Microsoft Store credentials file is not valid JSON");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("The Microsoft Store credentials file needs tenantId, clientId and clientSecret");
  }
  const { tenantId, clientId, clientSecret } = raw as Record<string, unknown>;
  if (typeof tenantId !== "string" || typeof clientId !== "string" || typeof clientSecret !== "string") {
    throw new Error("The Microsoft Store credentials file needs tenantId, clientId and clientSecret");
  }
  if (!GUID.test(tenantId) && !TENANT_DOMAIN.test(tenantId)) {
    throw new Error("The Microsoft Store tenantId must be the Azure AD tenant ID (a GUID) or its verified domain");
  }
  if (!GUID.test(clientId)) {
    throw new Error("The Microsoft Store clientId must be the Azure AD application (client) ID, a GUID");
  }
  // eslint-disable-next-line no-control-regex
  if (clientSecret.length === 0 || clientSecret.length > 1024 || /[\u0000-\u001f\u007f]/.test(clientSecret)) {
    throw new Error("The Microsoft Store clientSecret must be the key value Partner Center showed for the application");
  }
  return { tenantId, clientId, clientSecret };
}

/** Reads the credentials file; errors never echo its content. */
export async function readMicrosoftStoreCredentials(path: string): Promise<MicrosoftStoreCredentials> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    throw new Error(`Cannot read the Microsoft Store credentials file: ${(error as NodeJS.ErrnoException).code}`, { cause: error });
  }
  return parseMicrosoftStoreCredentials(text);
}

/** `responded` is false when no HTTP response arrived, so the request may or may not have taken effect. */
export class MicrosoftStoreRequestError extends Error {
  constructor(message: string, readonly responded: boolean, readonly status?: number) {
    super(message);
  }
}

/** Reads the message of an Azure AD, Partner Center, or Azure Storage error body; never the request. */
async function failure(service: string, operation: string, response: Response): Promise<MicrosoftStoreRequestError> {
  let detail = "";
  try {
    const text = (await response.text()).slice(0, 64 * 1024);
    try {
      const body = JSON.parse(text) as Record<string, unknown>;
      const nested = typeof body.error === "object" && body.error !== null ? (body.error as Record<string, unknown>) : undefined;
      const message = nested?.message ?? body.error_description ?? body.message ?? body.error;
      const code = nested?.code ?? body.code;
      if (typeof message === "string") detail = typeof code === "string" && !message.includes(code) ? `${code}: ${message}` : message;
    } catch {
      // Azure Storage answers in XML: <Error><Code>…</Code><Message>…</Message></Error>.
      const code = /<Code>([^<]{1,100})<\/Code>/.exec(text)?.[1];
      if (code) detail = code;
    }
  } catch {
    // An unreadable error body adds nothing the status does not already say.
  }
  const suffix = detail ? ` ${detail.replace(/\s+/g, " ").trim().slice(0, 500)}` : "";
  return new MicrosoftStoreRequestError(`${service} ${operation} failed: ${response.status}${suffix}`, true, response.status);
}

/** A body that cannot be read or parsed leaves the outcome unknown, like a request without a response. */
async function readJson<T>(service: string, operation: string, response: Response): Promise<T> {
  try {
    const text = await response.text();
    return (text ? JSON.parse(text) : {}) as T;
  } catch (error) {
    // A JSON.parse message quotes the body, so only the kind of failure is reported.
    const name = (error as Error).name;
    const reason = name === "TimeoutError" || name === "AbortError" ? "network error (timeout)" : "unreadable response";
    throw new MicrosoftStoreRequestError(`${service} ${operation} failed: ${reason}`, false);
  }
}

async function send(
  fetchImpl: typeof fetch,
  service: string,
  operation: string,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  try {
    return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    // Node's fetch cause carries the host, and the SAS URI carries a signature: neither is reported.
    const reason = (error as Error).name === "TimeoutError"
      ? "timeout"
      : (error as { cause?: { code?: unknown } }).cause?.code;
    throw new MicrosoftStoreRequestError(
      `${service} ${operation} failed: network error${typeof reason === "string" ? ` (${reason})` : ""}`,
      false,
    );
  }
}

export interface MicrosoftStoreTokenSource {
  /** A token valid for at least a few more minutes, exchanged again when the cached one is close to expiry. */
  token(): Promise<string>;
}

/** OAuth 2.0 client-credentials flow against Azure AD, with `resource` set to the submission API. */
export function createMicrosoftStoreTokenSource(
  credentials: MicrosoftStoreCredentials,
  options: { authorityRoot: string; fetch: typeof fetch; now?: () => number; timeoutMs?: number },
): MicrosoftStoreTokenSource {
  const now = options.now ?? Date.now;
  let cached: { token: string; expiresAt: number } | undefined;
  return {
    async token() {
      if (cached && now() < cached.expiresAt - TOKEN_REFRESH_MARGIN_MS) return cached.token;
      const url = `${options.authorityRoot}/${encodeURIComponent(credentials.tenantId)}/oauth2/token`;
      const response = await send(options.fetch, "Azure AD", "token request", url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: credentials.clientId,
          client_secret: credentials.clientSecret,
          resource: MICROSOFT_STORE_RESOURCE,
        }),
      }, options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
      if (!response.ok) throw await failure("Azure AD", "token request", response);
      const body = await readJson<{ access_token?: unknown; expires_in?: unknown }>("Azure AD", "token request", response);
      if (typeof body.access_token !== "string" || body.access_token.length === 0) {
        throw new Error("Azure AD token request returned no access token");
      }
      // The v1 endpoint sends expires_in as a string of seconds.
      const seconds = Number(body.expires_in);
      const lifetime = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 3_600_000;
      cached = { token: body.access_token, expiresAt: now() + lifetime };
      return cached.token;
    },
  };
}

/** Values of the Image resource's `imageType` this tool writes; Partner Center supports more. */
export type MicrosoftStoreImageType = "Screenshot" | "XboxScreenshot" | "HoloLensScreenshot";

export interface MicrosoftStoreImage {
  fileName?: string;
  fileStatus?: string;
  id?: string;
  description?: string;
  imageType?: string;
  [field: string]: unknown;
}

export interface MicrosoftStoreListing {
  baseListing?: { images?: MicrosoftStoreImage[]; [field: string]: unknown };
  [field: string]: unknown;
}

/**
 * The app submission resource, kept whole: an update sends back every field the API returned, so
 * pricing, packages, and listing text stay exactly as they were.
 */
export interface MicrosoftStoreSubmission {
  id?: string;
  status?: string;
  targetPublishMode?: string;
  fileUploadUrl?: string;
  listings?: Record<string, MicrosoftStoreListing>;
  [field: string]: unknown;
}

export interface MicrosoftStoreApplication {
  id?: string;
  primaryName?: string;
  lastPublishedApplicationSubmission?: { id?: string } | null;
  pendingApplicationSubmission?: { id?: string } | null;
}

export interface MicrosoftStoreSubmissionStatus {
  status: string;
  errors: Array<{ code: string; details: string }>;
}

export type MicrosoftStoreClient = ReturnType<typeof createMicrosoftStoreClient>;

function statusDetailList(value: unknown): Array<{ code: string; details: string }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null) return [];
    const { code, details } = item as Record<string, unknown>;
    return [{ code: typeof code === "string" ? code : "Other", details: typeof details === "string" ? details.slice(0, 500) : "" }];
  });
}

/** The Microsoft Store submission API calls `screenshots upload --store microsoft` needs, and nothing else. */
export function createMicrosoftStoreClient(options: {
  apiRoot: string;
  storeId: string;
  tokens: MicrosoftStoreTokenSource;
  fetch: typeof fetch;
  isUploadUrl: (url: URL) => boolean;
  timeoutMs?: number;
  blockTimeoutMs?: number;
}) {
  const service = "Microsoft Store";
  const app = `v1.0/my/applications/${encodeURIComponent(options.storeId)}`;
  const submission = (id: string) => `${app}/submissions/${encodeURIComponent(id)}`;
  const call = async <T>(operation: string, method: string, path: string, body?: unknown): Promise<T> => {
    const token = await options.tokens.token();
    const response = await send(options.fetch, service, operation, `${options.apiRoot}/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
    if (!response.ok) throw await failure(service, operation, response);
    return readJson<T>(service, operation, response);
  };

  /** Azure Blob Storage through the SAS URI only: the Azure AD token never goes to the blob host. */
  const blob = async (operation: string, sasUrl: URL, query: Record<string, string>, body: Uint8Array, headers: Record<string, string>) => {
    const url = new URL(sasUrl);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    const response = await send(options.fetch, "Azure Storage", operation, url.href, {
      method: "PUT",
      headers,
      // A copy, so the body is a plain ArrayBuffer-backed view whatever the source buffer is.
      body: new Uint8Array(body),
    }, options.blockTimeoutMs ?? DEFAULT_BLOCK_TIMEOUT_MS);
    if (!response.ok) throw await failure("Azure Storage", operation, response);
    await response.arrayBuffer().catch(() => undefined);
  };

  return {
    async getApplication(): Promise<MicrosoftStoreApplication> {
      return call<MicrosoftStoreApplication>("get app", "GET", app);
    },
    async getSubmission(submissionId: string): Promise<MicrosoftStoreSubmission> {
      return call<MicrosoftStoreSubmission>("get submission", "GET", submission(submissionId));
    },
    /** A new in-progress submission, copied from the last published one. */
    async createSubmission(): Promise<MicrosoftStoreSubmission & { id: string }> {
      const created = await call<MicrosoftStoreSubmission>("create submission", "POST", `${app}/submissions`);
      if (typeof created.id !== "string" || created.id.length === 0) {
        throw new MicrosoftStoreRequestError("Microsoft Store create submission returned no submission id", true);
      }
      return { ...created, id: created.id };
    },
    async updateSubmission(submissionId: string, body: MicrosoftStoreSubmission): Promise<MicrosoftStoreSubmission> {
      return call<MicrosoftStoreSubmission>("update submission", "PUT", submission(submissionId), body);
    },
    /**
     * Uploads the ZIP archive to the submission's SAS URI as a block blob: `Put Block` per 4 MiB block,
     * then `Put Block List` in order.
     */
    async uploadArchive(fileUploadUrl: string, archive: Uint8Array): Promise<void> {
      let sasUrl: URL;
      try {
        sasUrl = new URL(fileUploadUrl);
      } catch {
        throw new MicrosoftStoreRequestError("Microsoft Store returned a file upload URL that is not a URL", true);
      }
      if (!options.isUploadUrl(sasUrl)) {
        throw new MicrosoftStoreRequestError("Microsoft Store returned a file upload URL that is not HTTPS; nothing was uploaded", true);
      }
      const ids: string[] = [];
      for (let offset = 0, index = 0; offset < archive.length || index === 0; offset += BLOB_BLOCK_BYTES, index++) {
        // Every block id has the same length, as Azure Storage requires within one blob.
        const id = Buffer.from(`block-${String(index).padStart(6, "0")}`).toString("base64");
        ids.push(id);
        await blob("Put Block", sasUrl, { comp: "block", blockid: id }, archive.subarray(offset, offset + BLOB_BLOCK_BYTES), {
          "content-type": "application/octet-stream",
        });
      }
      const list = `<?xml version="1.0" encoding="utf-8"?><BlockList>${ids.map((id) => `<Latest>${id}</Latest>`).join("")}</BlockList>`;
      await blob("Put Block List", sasUrl, { comp: "blocklist" }, new TextEncoder().encode(list), {
        "content-type": "application/xml",
        "x-ms-blob-content-type": "application/zip",
      });
    },
    async commitSubmission(submissionId: string): Promise<string> {
      const { status } = await call<{ status?: unknown }>("commit submission", "POST", `${submission(submissionId)}/commit`);
      return typeof status === "string" ? status : "Unknown";
    },
    async getSubmissionStatus(submissionId: string): Promise<MicrosoftStoreSubmissionStatus> {
      const body = await call<{ status?: unknown; statusDetails?: { errors?: unknown } }>(
        "get submission status", "GET", `${submission(submissionId)}/status`);
      return {
        status: typeof body.status === "string" ? body.status : "Unknown",
        errors: statusDetailList(body.statusDetails?.errors),
      };
    },
    async deleteSubmission(submissionId: string): Promise<void> {
      await call("delete submission", "DELETE", submission(submissionId));
    },
  };
}
