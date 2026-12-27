// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import {
  getLayout,
  type Project,
  type Screen,
} from "@screenshot-studio/core/model";
import {
  DEFAULT_STORE_SPECS,
  findStoreTarget,
  leadStoreSizeId,
  listStoreTargets,
  outputFamilyLabel,
  type StoreSize,
  type StoreSpecs,
} from "./specs.js";
import { fragmentPlacementMessage, neighbourFragmentPlacements, screenFragmentPlacements } from "@screenshot-studio/core/validation";
import { exportPixelRatio } from "./pixel-ratio.js";
import { artboardTargetStatus } from "./artboard-status.js";

export interface BundleFilters {
  platform?: Screen["platform"];
  device?: Screen["device"];
  locale?: string;
}

export interface BundleEntry {
  screen: Screen;
  target: StoreSize;
  relativePath: string;
}

export type BundlePreflightWarning =
  | {
    code: "android-tablet-screen-count";
    platform: "android";
    device: "tablet-7" | "tablet-10";
    locale: string;
    sizeId?: undefined;
    screenCount: number;
    message: string;
  }
  | {
    /** An exact size holds a different number of screens than the primary size, or another order. */
    code: "size-set-mismatch" | "duplicate-promotion";
    platform: Screen["platform"];
    device: Screen["device"];
    locale: string;
    sizeId: string;
    screenCount: number;
    message: string;
  };

/** Exact-size rows that would ship a different set than the primary size, and repeated promotion art. */
function sizeSetWarnings(entries: readonly BundleEntry[], specs: StoreSpecs): BundlePreflightWarning[] {
  const families = new Map<string, BundleEntry[]>();
  for (const entry of entries) {
    const key = `${entry.screen.platform}\u0000${entry.screen.device}\u0000${entry.screen.locale}`;
    families.set(key, [...(families.get(key) ?? []), entry]);
  }
  const warnings: BundlePreflightWarning[] = [];
  for (const familyEntries of families.values()) {
    const { platform, device, locale } = familyEntries[0]!.screen;
    const where = `${outputFamilyLabel(platform, device, specs)} locale ${locale}`;
    const primaryEntries = familyEntries.filter(({ screen }) => screen.storeTargetId === undefined);
    const primaries = primaryEntries.map(({ screen }) => screen.id);
    const primaryOrientation = primaryEntries[0]?.target.orientation;
    const rows = new Map<string, BundleEntry[]>();
    for (const entry of familyEntries) {
      if (entry.screen.storeTargetId === undefined) continue;
      rows.set(entry.target.id, [...(rows.get(entry.target.id) ?? []), entry]);
    }
    for (const [sizeId, row] of rows) {
      const base = { platform, device, locale, sizeId, screenCount: row.length };
      if (row[0]!.target.kind === "promotion") {
        if (row.length > 1) {
          warnings.push({
            ...base,
            code: "duplicate-promotion",
            message: `${where} has ${row.length} screens of size ${sizeId}, but the store takes one; remove the others.`,
          });
        }
        continue;
      }
      // Only the App Store shows each display size as its own set. Google Play puts every phone size
      // into one slot, and a rotated size is added to the same set rather than replacing it.
      if (platform !== "apple" || primaries.length === 0 || row[0]!.target.orientation !== primaryOrientation) continue;
      const positions = row.map(({ screen }) => primaries.indexOf(screen.variantOf ?? "")).filter((index) => index >= 0);
      const reordered = positions.some((position, index) => index > 0 && position < positions[index - 1]!);
      if (row.length !== primaries.length) {
        warnings.push({
          ...base,
          code: "size-set-mismatch",
          message: `${where}: size ${sizeId} has ${row.length} screen${row.length === 1 ? "" : "s"} and the primary size has ${primaries.length}, so the store shows a different set on those devices.`,
        });
      } else if (reordered) {
        warnings.push({
          ...base,
          code: "size-set-mismatch",
          message: `${where}: size ${sizeId} lists its screens in a different order than the primary size.`,
        });
      }
    }
  }
  return warnings;
}

/** Advisory listing guidance; rendering/export remains valid below the recommendation. */
export function bundlePreflightWarnings(
  entries: readonly BundleEntry[],
  specs: StoreSpecs = DEFAULT_STORE_SPECS,
): BundlePreflightWarning[] {
  const counts = new Map<string, { device: "tablet-7" | "tablet-10"; locale: string; count: number }>();
  for (const { screen } of entries) {
    if (screen.platform !== "android" || (screen.device !== "tablet-7" && screen.device !== "tablet-10")) continue;
    const key = `${screen.device}\u0000${screen.locale}`;
    const current = counts.get(key) ?? { device: screen.device, locale: screen.locale, count: 0 };
    current.count += 1;
    counts.set(key, current);
  }
  const tablets = [...counts.values()]
    .filter(({ count }) => count < 4)
    .map(({ device, locale, count }): BundlePreflightWarning => ({
      code: "android-tablet-screen-count",
      platform: "android",
      device,
      locale,
      screenCount: count,
      message: `${outputFamilyLabel("android", device, specs)} locale ${locale} has ${count} screen${count === 1 ? "" : "s"}; four or more are recommended.`,
    }));
  return [...tablets, ...sizeSetWarnings(entries, specs)];
}

export function selectBundleScreens(
  project: Project,
  layoutId: string,
  filters: BundleFilters = {},
): Screen[] {
  const screens = getLayout(project, layoutId).screens.filter((screen) => {
    if (filters.platform && screen.platform !== filters.platform) return false;
    if (filters.device && screen.device !== filters.device) return false;
    if (filters.locale && screen.locale !== filters.locale) return false;
    return true;
  });

  if (screens.length === 0) {
    const parts = [
      filters.platform ? `platform=${filters.platform}` : undefined,
      filters.device ? `device=${filters.device}` : undefined,
      filters.locale ? `locale=${filters.locale}` : undefined,
    ].filter(Boolean);
    throw new Error(`No screens match bundle filters${parts.length ? ` (${parts.join(", ")})` : ""}`);
  }

  return screens;
}

function sanitizeSegment(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const MAX_LOCALE_PATH_SEGMENT_LENGTH = 120;
const MAX_STORE_SIZE_PATH_TOKEN_LENGTH = 64;
const MAX_SCREEN_NAME_PATH_TOKEN_LENGTH = 96;

/** Injective and case-insensitive-filesystem-safe: `[a-z0-9_-]` stays, every other code unit is escaped. */
export function encodePortableIdentity(value: string, allowDot = false): string {
  let encoded = "";
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const safe = (code >= 0x61 && code <= 0x7a)
      || (code >= 0x30 && code <= 0x39)
      || code === 0x2d
      || code === 0x5f
      || (allowDot && code === 0x2e);
    encoded += safe ? value[index]! : `~${code.toString(16).padStart(4, "0")}`;
  }
  return encoded;
}

/**
 * Encode an exact free-form locale as one portable, case-insensitive-filesystem-safe segment.
 * Lowercase ASCII, digits, `_`, and `-` stay readable; every other UTF-16 code unit is escaped.
 * The fixed prefix avoids Windows reserved filenames such as `con` and `aux`.
 */
export function safeLocalePathSegment(locale: string): string {
  const segment = `locale-${encodePortableIdentity(locale)}`;
  if (segment.length > MAX_LOCALE_PATH_SEGMENT_LENGTH) {
    throw new Error(`Locale identifier is too long for a portable export path (${locale.length} characters)`);
  }
  return segment;
}

/** Keep the exact store-size id for lookup, but encode its identity at the filename sink. */
export function safeStoreSizePathToken(sizeId: string): string {
  const token = encodePortableIdentity(sizeId, true) || "~empty";
  if (token.length > MAX_STORE_SIZE_PATH_TOKEN_LENGTH) {
    throw new Error(`Store-size id is too long for a portable export filename (${sizeId.length} characters)`);
  }
  return token;
}

/**
 * Directory form of the store-size token. The fixed prefix rules out `.`/`..` segments and Windows
 * reserved names; a trailing dot is escaped because Windows strips it from directory names.
 */
function safeStoreSizePathSegment(sizeId: string): string {
  return `size-${safeStoreSizePathToken(sizeId).replace(/\.$/, "~002e")}`;
}

/** Readable `[a-z0-9-]` filename token for a screen, falling back to its id. */
export function screenNamePathToken(screen: Pick<Screen, "name" | "id">): string {
  return (sanitizeSegment(screen.name) || sanitizeSegment(screen.id) || "screen")
    .slice(0, MAX_SCREEN_NAME_PATH_TOKEN_LENGTH);
}

export function bundleRelativePath(
  screen: Screen,
  target: Pick<StoreSize, "id">,
  groupIndex: number,
): string {
  const prefix = String(groupIndex + 1).padStart(2, "0");
  const safeName = screenNamePathToken(screen);
  const localeSegment = safeLocalePathSegment(screen.locale);
  const sizeSegment = safeStoreSizePathSegment(target.id);
  const targetToken = safeStoreSizePathToken(target.id);
  return `${screen.platform}/${screen.device}/${localeSegment}/${sizeSegment}/${prefix}-${safeName}-${targetToken}.png`;
}

export function buildBundleEntries(
  project: Project,
  layoutId: string,
  specs: StoreSpecs,
  filters: BundleFilters = {},
  /** When given, a screen with no valid target or path is reported here and left out instead of failing the bundle. */
  onScreenError?: (screen: Screen, error: unknown) => void,
): BundleEntry[] {
  const counts = new Map<string, Map<string, Map<string, Map<string, number>>>>();
  return selectBundleScreens(project, layoutId, filters).flatMap((screen) => {
    let byDevice = counts.get(screen.platform);
    if (!byDevice) {
      byDevice = new Map();
      counts.set(screen.platform, byDevice);
    }
    let byLocale = byDevice.get(screen.device);
    if (!byLocale) {
      byLocale = new Map();
      byDevice.set(screen.device, byLocale);
    }
    let byTarget = byLocale.get(screen.locale);
    if (!byTarget) {
      byTarget = new Map();
      byLocale.set(screen.locale, byTarget);
    }
    const sizeId = screen.storeTargetId ?? leadStoreSizeId(specs, screen.platform, screen.device);
    const groupIndex = byTarget.get(sizeId) ?? 0;
    byTarget.set(sizeId, groupIndex + 1);
    try {
      const target = findStoreTarget(specs, screen.platform, screen.device, sizeId);
      return [{ screen, target, relativePath: bundleRelativePath(screen, target, groupIndex) }];
    } catch (error) {
      if (!onScreenError) throw error;
      onScreenError(screen, error);
      return [];
    }
  });
}

/**
 * Fail before rendering if any root/variant artboard cannot scale to its selected target
 * (spec Slice 3). Mirrors the `exportPixelRatio` gate the render loop applies per entry, but
 * up front, so the UI/CLI reject an invalid bundle with a screen-identifying message instead of
 * failing mid-render.
 */
export function validateBundleArtboards(entries: BundleEntry[], specs?: StoreSpecs): void {
  for (const entry of entries) {
    try {
      exportPixelRatio(entry.screen.artboard, { width: entry.target.width, height: entry.target.height });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Screen "${entry.screen.name}" (${entry.screen.id}) cannot scale to target "${entry.target.id}": `
          + `${message}${leadMigrationHint(entry.screen, specs)}`,
        { cause: err },
      );
    }
  }
}

/**
 * Fail before rendering if a selected screen holds a text highlight the renderer cannot place
 * exactly, or in a connected layout shows a neighbour's layer that holds one. This is the
 * `fragment-placement` Issues blocker, enforced at export because CLI and API export do not consult
 * Issues.
 */
export function validateBundleFragments(
  project: Project,
  layoutId: string,
  entries: ReadonlyArray<Pick<BundleEntry, "screen">>,
): void {
  for (const { screen } of entries) {
    const [placement] = screenFragmentPlacements(screen);
    if (!placement) continue;
    throw new Error(
      `Screen "${screen.name}" (${screen.id}) layer "${placement.elementId}": ${fragmentPlacementMessage(placement.reasons)}`,
    );
  }
  for (const { screen } of entries) {
    const [placement] = neighbourFragmentPlacements(project, layoutId, screen.id);
    if (!placement) continue;
    throw new Error(
      `Screen "${screen.name}" (${screen.id}) shows layer "${placement.elementId}" of its connected neighbour `
        + `"${placement.screen.name}" (${placement.screen.id}): ${fragmentPlacementMessage(placement.reasons)}`,
    );
  }
}

/** Primary screens persist no target, so one authored at a former lead fails after a lead change. */
function leadMigrationHint(screen: Screen, specs: StoreSpecs | undefined): string {
  if (!specs || screen.storeTargetId !== undefined) return "";
  const authored = listStoreTargets(specs, screen.platform, screen.device)
    .find((target) => artboardTargetStatus(screen.artboard, target).kind !== "invalid");
  return authored
    ? ` It matches "${authored.id}"; if that was the previous lead size, run "screenshots screen migrate-lead `
      + `--platform ${screen.platform} --device ${screen.device} --from ${authored.id}".`
    : "";
}

/** The pixel ratio a screen exports at, or undefined when its target is unknown or cannot scale. */
export function screenExportScale(specs: StoreSpecs, screen: Screen): number | undefined {
  try {
    const sizeId = screen.storeTargetId ?? leadStoreSizeId(specs, screen.platform, screen.device);
    const target = findStoreTarget(specs, screen.platform, screen.device, sizeId);
    return exportPixelRatio(screen.artboard, { width: target.width, height: target.height });
  } catch {
    return undefined;
  }
}
