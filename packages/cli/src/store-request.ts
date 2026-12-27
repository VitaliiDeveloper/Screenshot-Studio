// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0

/** A stalled request must not hang the upload or hold a store edit open; an abort is reported as no response. */
const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;

/** `responded` is false when no HTTP response arrived, so the request may or may not have taken effect. */
export class StoreRequestError extends Error {
  constructor(message: string, readonly responded: boolean) {
    super(message);
  }
}

type StoreRequestErrorClass<E extends StoreRequestError> = new (message: string, responded: boolean) => E;

/**
 * The request plumbing a store API client shares: every error names the store and the operation and
 * is an instance of the client's own error class, and none ever quotes a host, a body, or a secret.
 */
export function storeRequests<E extends StoreRequestError>(store: string, ErrorClass: StoreRequestErrorClass<E>) {
  return {
    async send(
      fetchImpl: typeof fetch,
      operation: string,
      url: string,
      init: RequestInit,
      timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    ): Promise<Response> {
      try {
        return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      } catch (error) {
        // Node's fetch cause carries the host; only the operation and the reason are reported.
        const reason = (error as Error).name === "TimeoutError"
          ? "timeout"
          : (error as { cause?: { code?: unknown } }).cause?.code;
        throw new ErrorClass(
          `${store} ${operation} failed: network error${typeof reason === "string" ? ` (${reason})` : ""}`,
          false,
        );
      }
    },

    /** A body that cannot be read or parsed leaves the outcome unknown, like a request without a response. */
    async readJson<T>(operation: string, response: Response): Promise<T> {
      try {
        const text = await response.text();
        return (text ? JSON.parse(text) : {}) as T;
      } catch (error) {
        // A JSON.parse message quotes the body, so only the kind of failure is reported.
        const name = (error as Error).name;
        const reason = name === "TimeoutError" || name === "AbortError" ? "network error (timeout)" : "unreadable response";
        throw new ErrorClass(`${store} ${operation} failed: ${reason}`, false);
      }
    },

    /** The status plus the store's own error message, which `messageOf` picks out of the JSON error body. */
    async failure<B>(operation: string, response: Response, messageOf: (body: B) => unknown): Promise<E> {
      let detail = "";
      try {
        const message = messageOf(await response.json() as B);
        if (typeof message === "string") detail = ` ${message.slice(0, 500)}`;
      } catch {
        // A non-JSON error body adds nothing the status does not already say.
      }
      return new ErrorClass(`${store} ${operation} failed: ${response.status}${detail}`, true);
    },
  };
}
