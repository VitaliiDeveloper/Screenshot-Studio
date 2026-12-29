// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
export const ARTWORK_MODEL = "gpt-image-2.6-flare";
export const ARTWORK_SIZE = 1024;
export const MAX_ARTWORK_PROMPT = 4000;
export const MAX_REFERENCE_BYTES = 10 * 1024 * 1024;

// USD for one square image, excluding inputs. Recheck the OpenAI calculator when changing size or model.
export const ARTWORK_OUTPUT_COST = { low: 0.02472, medium: 0.04347, high: 0.05268 } as const;
export type ArtworkQuality = keyof typeof ARTWORK_OUTPUT_COST;
export function isArtworkQuality(value: unknown): value is ArtworkQuality {
  return typeof value === "string" && Object.hasOwn(ARTWORK_OUTPUT_COST, value);
}
