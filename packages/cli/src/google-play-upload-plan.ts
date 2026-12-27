// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { BundleEntry } from "@screenshot-studio/core/export";
import { createStoreLocaleMapper } from "./store-locales.js";
import {
  addPlannedImage,
  findOrAppend,
  getOrCreate,
  replacedImages,
  throwIfAny,
  type PlannedImage,
  type RemoteImage,
} from "./store-upload-plan-core.js";

/** Play image types per Android output family; supply uses the same names as folders. */
export const GOOGLE_PLAY_SCREENSHOT_TYPES = {
  phone: "phoneScreenshots",
  "tablet-7": "sevenInchScreenshots",
  "tablet-10": "tenInchScreenshots",
  tv: "tvScreenshots",
  wear: "wearScreenshots",
} as const;

export type GooglePlayImageType =
  | (typeof GOOGLE_PLAY_SCREENSHOT_TYPES)[keyof typeof GOOGLE_PLAY_SCREENSHOT_TYPES]
  | "featureGraphic";

const GOOGLE_PLAY_IMAGE_TYPES: readonly GooglePlayImageType[] = [
  ...Object.values(GOOGLE_PLAY_SCREENSHOT_TYPES),
  "featureGraphic",
];

/** Play rejects more than eight screenshots per type and language, and more than one Feature Graphic. */
function googlePlaySlotLimit(imageType: GooglePlayImageType): number {
  return imageType === "featureGraphic" ? 1 : 8;
}

/** The Play image slot an Android entry fills, or undefined when Play has no slot for its family. */
export function googlePlayImageType(entry: BundleEntry): GooglePlayImageType | undefined {
  if (entry.target.kind === "promotion") return "featureGraphic";
  return Object.hasOwn(GOOGLE_PLAY_SCREENSHOT_TYPES, entry.screen.device)
    ? GOOGLE_PLAY_SCREENSHOT_TYPES[entry.screen.device as keyof typeof GOOGLE_PLAY_SCREENSHOT_TYPES]
    : undefined;
}

export interface GooglePlaySlotPlan {
  imageType: GooglePlayImageType;
  /** Uploaded in this order after every current image of the slot is deleted. */
  upload: PlannedImage[];
  /** Current images the upload replaces; null until the store has been read. */
  replace: RemoteImage[] | null;
}

export interface GooglePlayLocalePlan {
  locale: string;
  projectLocale: string;
  slots: GooglePlaySlotPlan[];
  /** Slots of this locale the upload leaves as they are. */
  untouchedSlots: GooglePlayImageType[];
}

export interface GooglePlayUploadPlan {
  locales: GooglePlayLocalePlan[];
  /** Store locales with a listing the upload leaves as they are; null until the store has been read. */
  untouchedLocales: string[] | null;
  /** Entries to render, in upload order, at their plan paths. */
  entries: BundleEntry[];
  /** Entries Google Play has no slot for; they are not rendered. */
  skipped: BundleEntry[];
}

export interface GooglePlayRemoteState {
  /** Languages that have a store listing. */
  locales: readonly string[];
  /** Current images of each touched slot, keyed by `<locale>/<imageType>`. */
  images: ReadonlyMap<string, readonly RemoteImage[]>;
}

export function googlePlaySlotKey(locale: string, imageType: GooglePlayImageType): string {
  return `${locale}/${imageType}`;
}

/**
 * Plan a Google Play screenshot upload: each touched slot is replaced as a whole, in project order;
 * every other slot and locale is left alone. Slot limits are enforced here so an over-full slot never
 * reaches the store.
 */
export function googlePlayUploadPlan(
  entries: readonly BundleEntry[],
  remote?: GooglePlayRemoteState,
): GooglePlayUploadPlan {
  const rendered: BundleEntry[] = [];
  const skipped: BundleEntry[] = [];
  const mapper = createStoreLocaleMapper();
  const byLocale = new Map<string, GooglePlayLocalePlan>();

  for (const entry of entries) {
    const imageType = entry.screen.platform === "android" ? googlePlayImageType(entry) : undefined;
    if (!imageType) {
      skipped.push(entry);
      continue;
    }
    const locale = mapper.map(entry, "Google Play");
    if (!locale) continue;
    const localePlan = getOrCreate(byLocale, locale, () => ({
      locale, projectLocale: entry.screen.locale, slots: [], untouchedSlots: [],
    }));
    const slot = findOrAppend(localePlan.slots, (candidate) => candidate.imageType === imageType, () => ({
      imageType, upload: [], replace: replacedImages(remote?.images, googlePlaySlotKey(locale, imageType)),
    }));
    addPlannedImage(slot, rendered, entry, locale, imageType);
  }
  mapper.assertMapped();

  const locales = [...byLocale.values()];
  throwIfAny(locales.flatMap(({ locale, slots }) => slots
    .filter(({ imageType, upload }) => upload.length > googlePlaySlotLimit(imageType))
    .map(({ imageType, upload }) =>
      `${locale} ${imageType} has ${upload.length} images; Google Play accepts at most ${googlePlaySlotLimit(imageType)}`)));

  for (const localePlan of locales) {
    localePlan.untouchedSlots = GOOGLE_PLAY_IMAGE_TYPES
      .filter((imageType) => !localePlan.slots.some((slot) => slot.imageType === imageType));
  }
  return {
    locales,
    untouchedLocales: remote ? remote.locales.filter((locale) => !byLocale.has(locale)) : null,
    entries: rendered,
    skipped,
  };
}
