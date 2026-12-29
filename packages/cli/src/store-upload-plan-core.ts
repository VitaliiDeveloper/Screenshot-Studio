// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { BundleEntry } from "@screenshot-studio/core/export";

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

/** An entry a store plan does not render, and why. */
export interface SkippedEntry {
  entry: BundleEntry;
  reason: string;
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

/** Throws every collected problem at once, one per line, so a plan reports them all together. */
export function throwIfAny(problems: Iterable<string>): void {
  const messages = [...problems];
  if (messages.length > 0) throw new Error(messages.join("\n"));
}

/** Items grouped by key, each group and the groups themselves in first-seen order. */
export function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...groups.get(key) ?? [], item]);
  }
  return groups;
}

/** The value stored under `key`, created and stored first when there is none. */
export function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  let value = map.get(key);
  if (value === undefined) {
    value = create();
    map.set(key, value);
  }
  return value;
}

/** The first item that matches, or a new one appended to `items`. */
export function findOrAppend<T>(items: T[], matches: (item: T) => boolean, create: () => T): T {
  let item = items.find(matches);
  if (item === undefined) {
    item = create();
    items.push(item);
  }
  return item;
}

/**
 * The current images of a touched slot, which the upload replaces: none when the store has no such
 * slot yet, and null while the store has not been read.
 */
export function replacedImages(
  images: ReadonlyMap<string, readonly RemoteImage[]> | undefined,
  slotKey: string,
): RemoteImage[] | null {
  return images ? [...(images.get(slotKey) ?? [])] : null;
}

/** Plans `entry` as the slot's next image, at `<folder>/<slotName>/NN.png`, and queues it for rendering there. */
export function addPlannedImage(
  slot: { upload: PlannedImage[] },
  rendered: BundleEntry[],
  entry: BundleEntry,
  folder: string,
  slotName: string,
): void {
  const relativePath = `${folder}/${slotName}/${String(slot.upload.length + 1).padStart(2, "0")}.png`;
  slot.upload.push({ screenId: entry.screen.id, screenName: entry.screen.name, sizeId: entry.target.id, relativePath });
  rendered.push({ ...entry, relativePath });
}

/**
 * The member a slot keeps when entries of several sizes fill it: the family lead's, else a root
 * screen's (one without its own store target); undefined when neither is there.
 */
export function preferredMember<T extends { entry: BundleEntry }>(
  members: readonly T[],
  isLead: (entry: BundleEntry) => boolean,
): T | undefined {
  return members.find(({ entry }) => isLead(entry))
    ?? members.find(({ entry }) => entry.screen.storeTargetId === undefined);
}

/** Skip reasons for the entries that lose their slot to another size of the same screen family. */
export type SizeSkips = Map<BundleEntry, string>;

/** The candidates that keep their slot, in order; each other one is added to `skipped` with its reason. */
export function withoutSizeSkips<T extends { entry: BundleEntry }>(
  candidates: readonly T[],
  sizeSkips: SizeSkips,
  skipped: SkippedEntry[],
): T[] {
  return candidates.filter(({ entry }) => {
    const reason = sizeSkips.get(entry);
    if (reason) skipped.push({ entry, reason });
    return !reason;
  });
}
