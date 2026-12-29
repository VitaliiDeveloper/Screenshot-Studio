// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import sharp from "sharp";
import { assertProjectImageBytes } from "@screenshot-studio/cli/project-image-service";
import { jsonError } from "@web/lib/api-error-response.server.js";
import {
  ARTWORK_MODEL,
  ARTWORK_SIZE,
  isArtworkQuality,
  MAX_ARTWORK_PROMPT,
  MAX_REFERENCE_BYTES,
} from "@web/lib/artwork.js";
import { boundedBody } from "@web/lib/bounded-body.server.js";
import { isRecord } from "@web/lib/json-guards.js";

const IMAGE_API = "https://api.openai.com/v1/images/";
const RESPONSE_LIMIT = 12 * 1024 * 1024;
const INVALID_OUTPUT = "OpenAI did not return a usable PNG. Check usage before trying again.";

async function readReference(file: File): Promise<Blob> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  await assertProjectImageBytes(bytes);
  // Only pixels, never the original filename, metadata or trailing bytes.
  const png = await sharp(bytes).autoOrient().resize(1536, 1536, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
  return new Blob([Uint8Array.from(png)], { type: "image/png" });
}

async function preview(response: Response): Promise<Response> {
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401 || response.status === 403) return jsonError(502, "OpenAI denied access. Check the editor API key and image model access.");
    if (response.status === 429) return jsonError(429, "OpenAI reached a rate or billing limit. Check your API usage.");
    if (response.status === 400) return jsonError(400, "OpenAI declined the request. Review the prompt and reference.");
    return jsonError(502, "OpenAI could not generate the image. Check usage before trying again.");
  }
  const bytes = await boundedBody(response, RESPONSE_LIMIT);
  if (!bytes) return jsonError(502, INVALID_OUTPUT);
  const body: unknown = await new Response(bytes).json().catch(() => null);
  const item: unknown = isRecord(body) && Array.isArray(body.data) && body.data.length === 1 ? body.data[0] : null;
  if (!isRecord(item) || typeof item.b64_json !== "string") return jsonError(502, INVALID_OUTPUT);
  const image = Buffer.from(item.b64_json, "base64");
  try {
    const metadata = await sharp(image, { limitInputPixels: ARTWORK_SIZE ** 2 }).metadata();
    if (metadata.format !== "png" || metadata.width !== ARTWORK_SIZE || metadata.height !== ARTWORK_SIZE) {
      return jsonError(502, INVALID_OUTPUT);
    }
    await assertProjectImageBytes(image);
  } catch {
    return jsonError(502, INVALID_OUTPUT);
  }
  return new Response(image, {
    headers: { "content-type": "image/png", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

export async function generateArtwork(req: Request, key: string): Promise<Response> {
  const contentType = req.headers.get("content-type");
  if (!contentType?.toLowerCase().startsWith("multipart/form-data")) return jsonError(400, "Expected an artwork request");
  const bytes = await boundedBody(req, MAX_REFERENCE_BYTES + 64 * 1024);
  if (!bytes) return jsonError(413, "The artwork request is too large");
  const form = await new Response(bytes, { headers: { "content-type": contentType } }).formData().catch(() => null);
  if (!form || form.get("approval") !== "generate-one") return jsonError(400, "Review and confirm one paid image request");
  const prompt = form.get("prompt");
  const quality = form.get("quality");
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > MAX_ARTWORK_PROMPT || !isArtworkQuality(quality)) {
    return jsonError(400, "Enter a prompt and choose an image quality");
  }
  const fields = {
    model: ARTWORK_MODEL, prompt: prompt.trim(), quality, n: 1,
    size: `${ARTWORK_SIZE}x${ARTWORK_SIZE}`, output_format: "png", background: "transparent",
  };
  const headers = new Headers({ authorization: `Bearer ${key}` });
  let body: string | FormData;
  const reference = form.get("reference");
  if (reference !== null) {
    if (!(reference instanceof File) || form.getAll("reference").length !== 1 || reference.size > MAX_REFERENCE_BYTES) {
      return jsonError(400, "Choose one reference image up to 10 MB");
    }
    const image = await readReference(reference).catch(() => null);
    if (!image) return jsonError(400, "Choose a valid PNG, JPEG or WebP reference");
    body = new FormData();
    for (const [field, value] of Object.entries(fields)) body.set(field, String(value));
    body.set("image[]", image, "reference.png");
  } else {
    headers.set("content-type", "application/json");
    body = JSON.stringify(fields);
  }
  if (req.signal.aborted) return jsonError(408, "Cancelled before sending to OpenAI.");
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(180_000)]);
  try {
    const response = await fetch(IMAGE_API + (reference ? "edits" : "generations"), {
      method: "POST", headers, body, redirect: "error", cache: "no-store", signal,
    });
    return await preview(response);
  } catch {
    return signal.aborted
      ? jsonError(504, "The request stopped. It may still be billed by OpenAI.")
      : jsonError(502, "Could not reach OpenAI. Check usage before trying again.");
  }
}
