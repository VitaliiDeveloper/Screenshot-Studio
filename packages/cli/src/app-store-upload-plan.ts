// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import {
  findStoreTarget,
  leadStoreSizeId,
  type AppStoreDisplayType,
  type BundleEntry,
  type StoreSpecs,
} from "@screenshot-studio/core/export";
import { createStoreLocaleMapper } from "./store-locales.js";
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

export type AppStoreSkippedEntry = SkippedEntry;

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

interface AppStoreCandidate {
  entry: BundleEntry;
  platform: AppStorePlatform;
  locale: string;
  displayType: AppStoreDisplayType;
}

/** Entries with an App Store Connect display type and locale; every other entry is skipped with its reason. */
function appStoreCandidates(entries: readonly BundleEntry[], skipped: AppStoreSkippedEntry[]): AppStoreCandidate[] {
  const mapper = createStoreLocaleMapper();
  const candidates: AppStoreCandidate[] = [];
  for (const entry of entries) {
    const target = entry.screen.platform === "apple" ? entry.target.appStoreConnect : undefined;
    if (!target || !("displayType" in target)) {
      const reason = entry.screen.platform !== "apple"
        ? "Not an App Store target"
        : target?.unsupported ?? "The store catalog gives this target no App Store Connect display type";
      skipped.push({ entry, reason });
      continue;
    }
    const locale = mapper.map(entry, "App Store Connect");
    if (locale) candidates.push({ entry, platform: appStorePlatform(target.displayType), locale, displayType: target.displayType });
  }
  mapper.assertMapped();
  return candidates;
}

/**
 * A set takes one size: when candidates of different sizes share a set, the family lead's size wins
 * (then a root screen's), and each other-sized entry gets a skip reason. A set where neither is
 * present cannot be resolved and fails the plan.
 */
function appStoreSizeSkips(candidates: readonly AppStoreCandidate[], specs: StoreSpecs): SizeSkips {
  const sizeSkips: SizeSkips = new Map();
  const unresolved: string[] = [];
  const bySet = groupBy(candidates, ({ platform, locale, displayType }) => appStoreSetKey(platform, locale, displayType));
  for (const members of bySet.values()) {
    const sizes = new Set(members.map(({ entry }) => appStoreSizeKey(entry.target)));
    if (sizes.size < 2) continue;
    // One display type never spans two families, so the first member names the family lead.
    const { platform, device } = members[0]!.entry.screen;
    const leadSize = appStoreSizeKey(findStoreTarget(specs, platform, device, leadStoreSizeId(specs, platform, device)));
    const kept = preferredMember(members, (entry) => appStoreSizeKey(entry.target) === leadSize);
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
  throwIfAny(unresolved);
  return sizeSkips;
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
  const candidates = appStoreCandidates(entries, plan.skipped);
  const sizeSkips = appStoreSizeSkips(candidates, specs);

  const byLocale = new Map<string, AppStoreLocalePlan>();
  for (const { entry, platform, locale, displayType } of withoutSizeSkips(candidates, sizeSkips, plan.skipped)) {
    if (!plan.platforms.includes(platform)) plan.platforms.push(platform);
    const localePlan = getOrCreate(byLocale, `${platform}/${locale}`, () => ({
      platform, locale, projectLocale: entry.screen.locale, sets: [],
    }));
    const set = findOrAppend(localePlan.sets, (candidate) => candidate.displayType === displayType, () => ({
      displayType, upload: [], replace: replacedImages(remote?.images, appStoreSetKey(platform, locale, displayType)),
    }));
    addPlannedImage(set, plan.entries, entry, locale, displayType);
  }
  plan.locales = [...byLocale.values()];

  throwIfAny(plan.locales.flatMap(({ locale, sets }) => sets
    .filter(({ upload }) => upload.length > APP_STORE_SET_LIMIT)
    .map(({ displayType, upload }) =>
      `${locale} ${displayType} has ${upload.length} screenshots; App Store Connect accepts at most ${APP_STORE_SET_LIMIT}`)));
  return plan;
}
