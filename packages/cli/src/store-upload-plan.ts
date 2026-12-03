// SPDX-License-Identifier: Apache-2.0
import {
  findStoreTarget,
  leadStoreSizeId,
  type AppStoreDisplayType,
  type BundleEntry,
  type StoreSpecs,
} from "@screenshot-studio/core/export";

// fastlane 2.241: FastlaneCore::Languages::ALL_LANGUAGES (deliver language folders).
const APP_STORE_LOCALES = [
  "ar-SA", "bn-BD", "ca", "cs", "da", "de-DE", "el", "en-AU", "en-CA", "en-GB", "en-US", "es-ES",
  "es-MX", "fi", "fr-CA", "fr-FR", "gu-IN", "he", "hi", "hr", "hu", "id", "it", "ja", "kn-IN", "ko",
  "ml-IN", "mr-IN", "ms", "nl-NL", "no", "or-IN", "pa-IN", "pl", "pt-BR", "pt-PT", "ro", "ru", "sk",
  "sl-SI", "sv", "ta-IN", "te-IN", "th", "tr", "uk", "ur-PK", "vi", "zh-Hans", "zh-Hant",
];

// fastlane 2.241: Supply::Languages::ALL_LANGUAGES, in the hyphenated form the Play API expects.
const GOOGLE_PLAY_LOCALES = [
  "af", "am", "ar", "az-AZ", "be", "bg", "bn-BD", "ca", "cs-CZ", "da-DK", "de-DE", "el-GR", "en-AU",
  "en-CA", "en-GB", "en-IN", "en-SG", "en-US", "en-ZA", "es-419", "es-ES", "es-US", "et", "eu-ES",
  "fa", "fi-FI", "fil", "fr-CA", "fr-FR", "gl-ES", "hi-IN", "hr", "hu-HU", "hy-AM", "id", "is-IS",
  "it-IT", "iw-IL", "ja-JP", "ka-GE", "km-KH", "kn-IN", "ko-KR", "ky-KG", "lo-LA", "lt", "lv",
  "mk-MK", "ml-IN", "mn-MN", "mr-IN", "ms", "ms-MY", "my-MM", "ne-NP", "nl-NL", "no-NO", "pl-PL",
  "pt-BR", "pt-PT", "rm", "ro", "ru-RU", "si-LK", "sk", "sl", "sr", "sv-SE", "sw", "ta-IN", "te-IN",
  "th", "tr-TR", "uk", "vi", "zh-CN", "zh-HK", "zh-TW", "zu",
];

/** Bare language codes whose store has several regional folders and one conventional default. */
const APP_STORE_LANGUAGE_DEFAULTS: Record<string, string> = { en: "en-US", es: "es-ES", fr: "fr-FR" };
const GOOGLE_PLAY_LANGUAGE_DEFAULTS: Record<string, string> = {
  en: "en-US", es: "es-ES", fr: "fr-FR", he: "iw-IL",
};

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

export type Store = "App Store Connect" | "Google Play";

/**
 * Map a project locale to a store locale code: exact match (case-insensitive, `_` read as `-`), then a
 * bare language with exactly one store code, then the explicit defaults. Anything else is an error, so
 * every output segment comes from the allowlist above.
 */
export function storeLocale(locale: string, store: Store): string {
  const codes = store === "App Store Connect" ? APP_STORE_LOCALES : GOOGLE_PLAY_LOCALES;
  const defaults = store === "App Store Connect" ? APP_STORE_LANGUAGE_DEFAULTS : GOOGLE_PLAY_LANGUAGE_DEFAULTS;
  const wanted = locale.replace(/_/g, "-").toLowerCase();
  const exact = codes.find((code) => code.toLowerCase() === wanted);
  if (exact) return exact;
  if (/^[a-z]{2,3}$/.test(wanted)) {
    const candidates = codes.filter((code) => code.toLowerCase().startsWith(`${wanted}-`));
    if (candidates.length === 1) return candidates[0]!;
    if (Object.hasOwn(defaults, wanted)) return defaults[wanted]!;
    if (candidates.length > 1) {
      throw new Error(
        `Locale "${locale}" matches several ${store} locales (${candidates.join(", ")}); rename it to one of them`,
      );
    }
  }
  throw new Error(`Locale "${locale}" has no ${store} locale code`);
}

export function appStoreConnectLocale(locale: string): string {
  return storeLocale(locale, "App Store Connect");
}

export function googlePlayLocale(locale: string): string {
  return storeLocale(locale, "Google Play");
}

/**
 * Maps entry locales for a whole bundle: unmapped locales are collected so `assertMapped` lists them
 * all at once, and two project locales that land on one store locale fail immediately.
 */
export function createStoreLocaleMapper() {
  const owners = new Map<string, string>();
  const unmapped = new Set<string>();
  return {
    map(entry: BundleEntry, store: Store): string | undefined {
      let code: string;
      try {
        code = storeLocale(entry.screen.locale, store);
      } catch (error) {
        unmapped.add(error instanceof Error ? error.message : String(error));
        return undefined;
      }
      const ownerKey = `${store}\u0000${code}`;
      const owner = owners.get(ownerKey);
      if (owner !== undefined && owner !== entry.screen.locale) {
        throw new Error(`Locales "${owner}" and "${entry.screen.locale}" both map to ${store} locale "${code}"`);
      }
      owners.set(ownerKey, entry.screen.locale);
      return code;
    },
    assertMapped(): void {
      if (unmapped.size > 0) throw new Error([...unmapped].join("\n"));
    },
  };
}

/** The Play image slot an Android entry fills, or undefined when Play has no slot for its family. */
export function googlePlayImageType(entry: BundleEntry): GooglePlayImageType | undefined {
  if (entry.target.kind === "promotion") return "featureGraphic";
  return Object.hasOwn(GOOGLE_PLAY_SCREENSHOT_TYPES, entry.screen.device)
    ? GOOGLE_PLAY_SCREENSHOT_TYPES[entry.screen.device as keyof typeof GOOGLE_PLAY_SCREENSHOT_TYPES]
    : undefined;
}

/** `windows/desktop (2), web/mobile (1)`: skipped entries counted per output family. */
export function skippedFamilies(skipped: readonly BundleEntry[]): string {
  const counts = new Map<string, number>();
  for (const { screen } of skipped) {
    const key = `${screen.platform}/${screen.device}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([key, count]) => `${key} (${count})`).join(", ");
}

export interface PlannedImage {
  screenId: string;
  screenName: string;
  sizeId: string;
  /** Where the rendered PNG is written, relative to the render folder. */
  relativePath: string;
}

export interface RemoteImage {
  id: string;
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
  const plan: GooglePlayUploadPlan = { locales: [], untouchedLocales: null, entries: [], skipped: [] };
  const mapper = createStoreLocaleMapper();
  const byLocale = new Map<string, GooglePlayLocalePlan>();

  for (const entry of entries) {
    const imageType = entry.screen.platform === "android" ? googlePlayImageType(entry) : undefined;
    if (!imageType) {
      plan.skipped.push(entry);
      continue;
    }
    const locale = mapper.map(entry, "Google Play");
    if (!locale) continue;
    let localePlan = byLocale.get(locale);
    if (!localePlan) {
      localePlan = { locale, projectLocale: entry.screen.locale, slots: [], untouchedSlots: [] };
      byLocale.set(locale, localePlan);
      plan.locales.push(localePlan);
    }
    let slot = localePlan.slots.find((candidate) => candidate.imageType === imageType);
    if (!slot) {
      const replace = remote ? [...(remote.images.get(googlePlaySlotKey(locale, imageType)) ?? [])] : null;
      slot = { imageType, upload: [], replace };
      localePlan.slots.push(slot);
    }
    const relativePath = `${locale}/${imageType}/${String(slot.upload.length + 1).padStart(2, "0")}.png`;
    slot.upload.push({
      screenId: entry.screen.id,
      screenName: entry.screen.name,
      sizeId: entry.target.id,
      relativePath,
    });
    plan.entries.push({ ...entry, relativePath });
  }
  mapper.assertMapped();

  const overfull = plan.locales.flatMap(({ locale, slots }) => slots
    .filter(({ imageType, upload }) => upload.length > googlePlaySlotLimit(imageType))
    .map(({ imageType, upload }) =>
      `${locale} ${imageType} has ${upload.length} images; Google Play accepts at most ${googlePlaySlotLimit(imageType)}`));
  if (overfull.length > 0) throw new Error(overfull.join("\n"));

  for (const localePlan of plan.locales) {
    localePlan.untouchedSlots = GOOGLE_PLAY_IMAGE_TYPES
      .filter((imageType) => !localePlan.slots.some((slot) => slot.imageType === imageType));
  }
  if (remote) {
    plan.untouchedLocales = remote.locales.filter((locale) => !byLocale.has(locale));
  }
  return plan;
}

/** App Store Connect accepts at most ten screenshots per display type and localization. */
const APP_STORE_SET_LIMIT = 10;

export type AppStorePlatform = "IOS" | "MAC_OS" | "TV_OS" | "VISION_OS";

/** iPhone, iPad and Apple Watch sets belong to the iOS version; these display types to their own platform's. */
const APP_STORE_PLATFORMS: Partial<Record<AppStoreDisplayType, AppStorePlatform>> = {
  APP_DESKTOP: "MAC_OS",
  APP_APPLE_TV: "TV_OS",
  APP_APPLE_VISION_PRO: "VISION_OS",
};

export function appStorePlatform(displayType: AppStoreDisplayType): AppStorePlatform {
  return APP_STORE_PLATFORMS[displayType] ?? "IOS";
}

export interface AppStoreSetPlan {
  displayType: AppStoreDisplayType;
  /** Uploaded in this order after every current screenshot of the set is deleted. */
  upload: PlannedImage[];
  /** Current screenshots the upload replaces; null until the store has been read. */
  replace: RemoteImage[] | null;
}

export interface AppStoreLocalePlan {
  platform: AppStorePlatform;
  locale: string;
  projectLocale: string;
  sets: AppStoreSetPlan[];
}

export interface AppStoreSkippedEntry {
  entry: BundleEntry;
  reason: string;
}

export interface AppStoreUploadPlan {
  /** App Store versions the upload touches, one per platform, in first-use order. */
  platforms: AppStorePlatform[];
  locales: AppStoreLocalePlan[];
  /** Entries to render, in upload order, at their plan paths. */
  entries: BundleEntry[];
  /** Entries App Store Connect has no screenshot set for; they are not rendered. */
  skipped: AppStoreSkippedEntry[];
}

export interface AppStoreRemoteState {
  /** Current screenshots of each touched set, keyed by `appStoreSetKey`; a missing key means no set yet. */
  images: ReadonlyMap<string, readonly RemoteImage[]>;
}

export function appStoreSetKey(platform: AppStorePlatform, locale: string, displayType: AppStoreDisplayType): string {
  return `${platform}/${locale}/${displayType}`;
}

/** Sorted width x height, so a rotated twin counts as the same size. */
function appStoreSizeKey({ width, height }: { width: number; height: number }): string {
  return [width, height].sort((a, b) => a - b).join("x");
}

/**
 * Plan an App Store Connect screenshot upload: each touched screenshot set is replaced as a whole, in
 * project order; the display type comes from the catalog target. A set takes one size: when entries
 * of different sizes share a display type, the family lead's size wins (then a root screen's), and the
 * others are skipped. Set limits are enforced here so a set App Store Connect would reject never
 * reaches it.
 */
export function appStoreUploadPlan(
  entries: readonly BundleEntry[],
  specs: StoreSpecs,
  remote?: AppStoreRemoteState,
): AppStoreUploadPlan {
  const plan: AppStoreUploadPlan = { platforms: [], locales: [], entries: [], skipped: [] };
  const mapper = createStoreLocaleMapper();
  const candidates: Array<{ entry: BundleEntry; platform: AppStorePlatform; locale: string; displayType: AppStoreDisplayType }> = [];

  for (const entry of entries) {
    const target = entry.screen.platform === "apple" ? entry.target.appStoreConnect : undefined;
    if (!target || !("displayType" in target)) {
      const reason = entry.screen.platform !== "apple"
        ? "Not an App Store target"
        : target?.unsupported ?? "The store catalog gives this target no App Store Connect display type";
      plan.skipped.push({ entry, reason });
      continue;
    }
    const locale = mapper.map(entry, "App Store Connect");
    if (locale) candidates.push({ entry, platform: appStorePlatform(target.displayType), locale, displayType: target.displayType });
  }
  mapper.assertMapped();

  const bySet = new Map<string, typeof candidates>();
  for (const candidate of candidates) {
    const key = appStoreSetKey(candidate.platform, candidate.locale, candidate.displayType);
    bySet.set(key, [...bySet.get(key) ?? [], candidate]);
  }
  const sizeSkips = new Map<BundleEntry, string>();
  const unresolved: string[] = [];
  for (const members of bySet.values()) {
    const sizes = new Set(members.map(({ entry }) => appStoreSizeKey(entry.target)));
    if (sizes.size < 2) continue;
    // One display type never spans two families, so the first member names the family lead.
    const { platform, device } = members[0]!.entry.screen;
    const leadSize = appStoreSizeKey(findStoreTarget(specs, platform, device, leadStoreSizeId(specs, platform, device)));
    const kept = members.find(({ entry }) => appStoreSizeKey(entry.target) === leadSize)
      ?? members.find(({ entry }) => entry.screen.storeTargetId === undefined);
    const { locale, displayType } = members[0]!;
    if (!kept) {
      unresolved.push(`${locale} ${displayType} mixes ${[...sizes].join(" and ")} screenshots and none is the lead size; keep one size per display type`);
      continue;
    }
    const keptSize = appStoreSizeKey(kept.entry.target);
    for (const { entry } of members) {
      if (appStoreSizeKey(entry.target) === keptSize) continue;
      sizeSkips.set(entry, `${entry.target.id} (${appStoreSizeKey(entry.target)}) and ${kept.entry.target.id} (${keptSize}) both fill ${displayType}, which takes one size; ${kept.entry.target.id} is uploaded`);
    }
  }
  if (unresolved.length > 0) throw new Error(unresolved.join("\n"));

  const byLocale = new Map<string, AppStoreLocalePlan>();
  for (const { entry, platform, locale, displayType } of candidates) {
    const sizeSkip = sizeSkips.get(entry);
    if (sizeSkip) {
      plan.skipped.push({ entry, reason: sizeSkip });
      continue;
    }
    if (!plan.platforms.includes(platform)) plan.platforms.push(platform);
    let localePlan = byLocale.get(`${platform}/${locale}`);
    if (!localePlan) {
      localePlan = { platform, locale, projectLocale: entry.screen.locale, sets: [] };
      byLocale.set(`${platform}/${locale}`, localePlan);
      plan.locales.push(localePlan);
    }
    let set = localePlan.sets.find((candidate) => candidate.displayType === displayType);
    if (!set) {
      const replace = remote ? [...(remote.images.get(appStoreSetKey(platform, locale, displayType)) ?? [])] : null;
      set = { displayType, upload: [], replace };
      localePlan.sets.push(set);
    }
    const relativePath = `${locale}/${displayType}/${String(set.upload.length + 1).padStart(2, "0")}.png`;
    set.upload.push({
      screenId: entry.screen.id,
      screenName: entry.screen.name,
      sizeId: entry.target.id,
      relativePath,
    });
    plan.entries.push({ ...entry, relativePath });
  }

  const overfull = plan.locales.flatMap(({ locale, sets }) => sets
    .filter(({ upload }) => upload.length > APP_STORE_SET_LIMIT)
    .map(({ displayType, upload }) =>
      `${locale} ${displayType} has ${upload.length} screenshots; App Store Connect accepts at most ${APP_STORE_SET_LIMIT}`));
  if (overfull.length > 0) throw new Error(overfull.join("\n"));
  return plan;
}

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

export interface MicrosoftStoreSkippedEntry {
  entry: BundleEntry;
  reason: string;
}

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
  const candidates: Array<{ entry: BundleEntry; imageType: MicrosoftStoreScreenshotType; key: string; listing: string | null }> = [];
  const problems = new Set<string>();
  const owners = new Map<string, string>();

  for (const entry of entries) {
    const imageType = microsoftStoreImageType(entry);
    if (!imageType) {
      const reason = entry.screen.platform !== "windows"
        ? "Not a Microsoft Store target"
        : `The Microsoft Store has no screenshot slot for ${entry.screen.device}`;
      plan.skipped.push({ entry, reason });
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
  if (problems.size > 0) throw new Error([...problems].join("\n"));

  const bySlot = new Map<string, typeof candidates>();
  for (const candidate of candidates) {
    const slotKey = `${candidate.key}/${candidate.imageType}`;
    bySlot.set(slotKey, [...bySlot.get(slotKey) ?? [], candidate]);
  }
  const sizeSkips = new Map<BundleEntry, string>();
  for (const members of bySlot.values()) {
    if (new Set(members.map(({ entry }) => entry.target.id)).size < 2) continue;
    // A slot holds one output family, so the first member names the family lead.
    const { platform, device } = members[0]!.entry.screen;
    const leadId = leadStoreSizeId(specs, platform, device);
    const kept = members.find(({ entry }) => entry.target.id === leadId)
      ?? members.find(({ entry }) => entry.screen.storeTargetId === undefined)
      ?? members[0]!;
    const keptId = kept.entry.target.id;
    for (const { entry } of members) {
      if (entry.target.id === keptId) continue;
      sizeSkips.set(entry, `${entry.target.id} repeats a screen ${keptId} already fills in ${members[0]!.imageType}; ${keptId} is uploaded`);
    }
  }

  const byLocale = new Map<string, MicrosoftStoreLocalePlan>();
  for (const { entry, imageType, key, listing } of candidates) {
    const sizeSkip = sizeSkips.get(entry);
    if (sizeSkip) {
      plan.skipped.push({ entry, reason: sizeSkip });
      continue;
    }
    let localePlan = byLocale.get(key);
    if (!localePlan) {
      localePlan = { listing, projectLocale: entry.screen.locale, slots: [] };
      byLocale.set(key, localePlan);
      plan.locales.push(localePlan);
    }
    let slot = localePlan.slots.find((candidate) => candidate.imageType === imageType);
    if (!slot) {
      const replace = remote && listing ? [...(remote.images.get(microsoftStoreSlotKey(listing, imageType)) ?? [])] : null;
      slot = { imageType, upload: [], replace };
      localePlan.slots.push(slot);
    }
    const relativePath = `${key}/${imageType}/${String(slot.upload.length + 1).padStart(2, "0")}.png`;
    slot.upload.push({ screenId: entry.screen.id, screenName: entry.screen.name, sizeId: entry.target.id, relativePath });
    plan.entries.push({ ...entry, relativePath });
  }

  const overfull = plan.locales.flatMap(({ listing, projectLocale, slots }) => slots
    .filter(({ imageType, upload }) => upload.length > microsoftStoreSlotLimit(imageType))
    .map(({ imageType, upload }) =>
      `${listing ?? projectLocale} ${imageType} has ${upload.length} screenshots; the Microsoft Store accepts at most ${microsoftStoreSlotLimit(imageType)}`));
  if (overfull.length > 0) throw new Error(overfull.join("\n"));

  if (remote) {
    const touched = new Set(plan.locales.map(({ listing }) => listing));
    plan.untouchedListings = remote.listings.filter((listing) => !touched.has(listing));
  }
  return plan;
}
