// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0

/** Bound the stream before JSON or multipart parsing, even without a Content-Length header. */
export async function boundedBody(source: Request | Response, limit: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = source.body?.getReader();
  for (let next = await reader?.read(); next && !next.done; next = await reader?.read()) {
    size += next.value.byteLength;
    if (size > limit) {
      await reader?.cancel();
      return null;
    }
    chunks.push(next.value);
  }
  return Buffer.concat(chunks) as Uint8Array<ArrayBuffer>;
}
