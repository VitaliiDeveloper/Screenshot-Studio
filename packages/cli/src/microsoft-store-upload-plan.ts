// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { leadStoreSizeId, type BundleEntry, type StoreSpecs } from "@screenshot-studio/core/export";
import {
  addPlannedImage,
  findOrAppend,
  getOrCreate,
  groupBy,
  preferredMember,
  replacedImages,
  throwIfAny,
  withoutSizeSkips,
  type PlannedImage,
  type RemoteImage,
  type SizeSkips,
  type SkippedEntry,
} from "./store-upload-plan-core.js";

/** Microsoft Store listing image types per Windows output family (Image resource `imageType` values). */
export const MICROSOFT_STORE_SCREENSHOT_TYPES = {
  desktop: "Screenshot",
  xbox: "XboxScreenshot",
  holographic: "HoloLensScreenshot",
} as const;

export type MicrosoftStoreScreenshotType =
  (typeof MICROSOFT_STORE_SCREENSHOT_TYPES)[keyof typeof MICROSOFT_STORE_SCREENSHOT_TYPES];

/** Partner Center takes up to 10 desktop screenshots and up to 8 for every other device family, per language. */
export function microsoftStoreSlotLimit(imageType: MicrosoftStoreScreenshotType): number {
  return imageType === "Screenshot" ? 10 : 8;
}

/** A BCP-47 style language tag; listing keys and project locales outside it never reach a path or the API. */
const MICROSOFT_LANGUAGE_TAG = /^[a-z]{2,3}(-[a-z0-9]{1,8}){0,3}$/;
/** Bare languages whose regional listings have one conventional default, as for the other stores. */
const MICROSOFT_LANGUAGE_DEFAULTS: Record<string, string> = { en: "en-us", es: "es-es", fr: "fr-fr" };

/** `en_US` and `EN-us` both read as `en-us`, the lowercase form Partner Center uses for listing keys. */
export function microsoftStoreLanguageTag(locale: string): string {
  const tag = locale.replace(/_/g, "-").toLowerCase();
  if (!MICROSOFT_LANGUAGE_TAG.test(tag)) throw new Error(`Locale "${locale}" is not a language tag the Microsoft Store can list`);
  return tag;
}

/**
 * The store listing a project locale fills: the listing of the same tag, then for a bare language its
 * only regional listing, then the conventional default when that listing exists. Listings are never
 * created: a new listing needs its description and other text, which only Partner Center holds.
 */
export function microsoftStoreListing(locale: string, listings: readonly string[]): string {
  const tag = microsoftStoreLanguageTag(locale);
  const valid = listings.filter((listing) => MICROSOFT_LANGUAGE_TAG.test(listing.toLowerCase()));
  const exact = valid.find((listing) => listing.toLowerCase() === tag);
  if (exact) return exact;
  if (!tag.includes("-")) {
    const regional = valid.filter((listing) => listing.toLowerCase().startsWith(`${tag}-`));
    if (regional.length === 1) return regional[0]!;
    const fallback = MICROSOFT_LANGUAGE_DEFAULTS[tag];
    const preferred = fallback === undefined ? undefined : regional.find((listing) => listing.toLowerCase() === fallback);
    if (preferred) return preferred;
    if (regional.length > 1) {
      throw new Error(`Locale "${locale}" matches several Microsoft Store listings (${regional.join(", ")}); rename it to one of them`);
    }
  }
  throw new Error(`Microsoft Store has no listing for locale "${locale}"; add the language to the app in Partner Center first`);
}

export interface MicrosoftStoreSlotPlan {
  imageType: MicrosoftStoreScreenshotType;
  /** Uploaded in this order; every current image of the slot is marked for deletion in the same submission. */
  upload: PlannedImage[];
  /** Current images the upload replaces; null until the store has been read. */
  replace: RemoteImage[] | null;
}

export interface MicrosoftStoreLocalePlan {
  /** The store listing key, such as `en-us`; null until the store has been read. */
  listing: string | null;
  projectLocale: string;
  slots: MicrosoftStoreSlotPlan[];
}

export type MicrosoftStoreSkippedEntry = SkippedEntry;

export interface MicrosoftStoreUploadPlan {
  locales: MicrosoftStoreLocalePlan[];
  /** Listings the upload leaves as they are; null until the store has been read. */
  untouchedListings: string[] | null;
  /** Entries to render, in upload order, at their plan paths. */
  entries: BundleEntry[];
  /** Entries the Microsoft Store has no screenshot slot for, or that repeat a slot in another size. */
  skipped: MicrosoftStoreSkippedEntry[];
}

export interface MicrosoftStoreRemoteState {
  /** Listing keys of the submission the upload changes. */
  listings: readonly string[];
  /** Current images of each touched slot, keyed by `microsoftStoreSlotKey`. */
  images: ReadonlyMap<string, readonly RemoteImage[]>;
}

export function microsoftStoreSlotKey(listing: string, imageType: MicrosoftStoreScreenshotType): string {
  return `${listing}/${imageType}`;
}

/** Name of a planned screenshot in the submission ZIP: flat, so no archive path separator is involved. */
export function microsoftStoreArchiveName(image: PlannedImage): string {
  return image.relativePath.replace(/\//g, "-");
}

function microsoftStoreImageType(entry: BundleEntry): MicrosoftStoreScreenshotType | undefined {
  if (entry.screen.platform !== "windows" || entry.target.kind === "promotion") return undefined;
  return Object.hasOwn(MICROSOFT_STORE_SCREENSHOT_TYPES, entry.screen.device)
    ? MICROSOFT_STORE_SCREENSHOT_TYPES[entry.screen.device as keyof typeof MICROSOFT_STORE_SCREENSHOT_TYPES]
    : undefined;
}

interface MicrosoftStoreCandidate {
  entry: BundleEntry;
  imageType: MicrosoftStoreScreenshotType;
  /** The lowercase listing key, or the language tag until the store has been read. */
  key: string;
  listing: string | null;
}

/**
 * Entries with a Microsoft Store slot and a listing (a language tag before the store is read); other
 * entries are skipped with their reason. Locale problems are collected and thrown together, and two
 * project locales that land on one listing fail the plan.
 */
function microsoftStoreCandidates(
  entries: readonly BundleEntry[],
  remote: MicrosoftStoreRemoteState | undefined,
  skipped: MicrosoftStoreSkippedEntry[],
): MicrosoftStoreCandidate[] {
  const candidates: MicrosoftStoreCandidate[] = [];
  const problems = new Set<string>();
  const owners = new Map<string, string>();
  for (const entry of entries) {
    const imageType = microsoftStoreImageType(entry);
    if (!imageType) {
      const reason = entry.screen.platform !== "windows"
        ? "Not a Microsoft Store target"
        : `The Microsoft Store has no screenshot slot for ${entry.screen.device}`;
      skipped.push({ entry, reason });
      continue;
    }
    let key: string;
    let listing: string | null = null;
    try {
      key = microsoftStoreLanguageTag(entry.screen.locale);
      if (remote) {
        listing = microsoftStoreListing(entry.screen.locale, remote.listings);
        key = listing.toLowerCase();
      }
      const owner = owners.get(key);
      if (owner !== undefined && owner !== entry.screen.locale) {
        throw new Error(`Locales "${owner}" and "${entry.screen.locale}" both map to Microsoft Store listing "${listing ?? key}"`);
      }
      owners.set(key, entry.screen.locale);
    } catch (error) {
      problems.add(error instanceof Error ? error.message : String(error));
      continue;
    }
    candidates.push({ entry, imageType, key, listing });
  }
  throwIfAny(problems);
  return candidates;
}

/**
 * A slot takes each screen once: when one family exports several sizes into a slot, the lead size is
 * kept (then root screens, then the first), and each other size gets a skip reason.
 */
function microsoftStoreSizeSkips(candidates: readonly MicrosoftStoreCandidate[], specs: StoreSpecs): SizeSkips {
  const sizeSkips: SizeSkips = new Map();
  for (const members of groupBy(candidates, ({ key, imageType }) => `${key}/${imageType}`).values()) {
    if (new Set(members.map(({ entry }) => entry.target.id)).size < 2) continue;
    // A slot holds one output family, so the first member names the family lead.
    const { platform, device } = members[0]!.entry.screen;
    const leadId = leadStoreSizeId(specs, platform, device);
    const kept = preferredMember(members, (entry) => entry.target.id === leadId) ?? members[0]!;
    const keptId = kept.entry.target.id;
    for (const { entry } of members) {
      if (entry.target.id === keptId) continue;
      sizeSkips.set(entry, `${entry.target.id} repeats a screen ${keptId} already fills in ${members[0]!.imageType}; ${keptId} is uploaded`);
    }
  }
  return sizeSkips;
}

/**
 * Plan a Microsoft Store screenshot upload: each touched slot (listing and image type) is replaced as a
 * whole, in project order; every other slot and listing is left alone. A slot takes each screen once,
 * so when one family exports several sizes the lead size is kept (then root screens) and the others are
 * skipped. Slot limits are enforced here so a slot Partner Center would reject never reaches it.
 */
export function microsoftStoreUploadPlan(
  entries: readonly BundleEntry[],
  specs: StoreSpecs,
  remote?: MicrosoftStoreRemoteState,
): MicrosoftStoreUploadPlan {
  const plan: MicrosoftStoreUploadPlan = { locales: [], untouchedListings: null, entries: [], skipped: [] };
  const candidates = microsoftStoreCandidates(entries, remote, plan.skipped);
  const sizeSkips = microsoftStoreSizeSkips(candidates, specs);

  const byLocale = new Map<string, MicrosoftStoreLocalePlan>();
  for (const { entry, imageType, key, listing } of withoutSizeSkips(candidates, sizeSkips, plan.skipped)) {
    const localePlan = getOrCreate(byLocale, key, () => ({ listing, projectLocale: entry.screen.locale, slots: [] }));
    const slot = findOrAppend(localePlan.slots, (candidate) => candidate.imageType === imageType, () => ({
      imageType,
      upload: [],
      // A listing is known only once the store has been read.
      replace: listing === null ? null : replacedImages(remote?.images, microsoftStoreSlotKey(listing, imageType)),
    }));
    addPlannedImage(slot, plan.entries, entry, key, imageType);
  }
  plan.locales = [...byLocale.values()];

  throwIfAny(plan.locales.flatMap(({ listing, projectLocale, slots }) => slots
    .filter(({ imageType, upload }) => upload.length > microsoftStoreSlotLimit(imageType))
    .map(({ imageType, upload }) =>
      `${listing ?? projectLocale} ${imageType} has ${upload.length} screenshots; the Microsoft Store accepts at most ${microsoftStoreSlotLimit(imageType)}`)));

  if (remote) {
    const touched = new Set(plan.locales.map(({ listing }) => listing));
    plan.untouchedListings = remote.listings.filter((listing) => !touched.has(listing));
  }
  return plan;
}
