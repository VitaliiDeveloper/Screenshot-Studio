// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import {
  buildBundleEntries,
  leadStoreSizeId,
  type BundleEntry,
  type StoreSpecs,
} from "@screenshot-studio/core/export";
import type { Project } from "@screenshot-studio/core/model";

export const PLAY_INTERVAL_MS = 3000;

/**
 * The files a store-bundle export writes for the active screen's destination, size, and locale,
 * in file order. Empty when that bundle cannot be built, the same case Export shows no count for.
 */
export function playEntries(
  project: Project | null,
  layoutId: string | null,
  activeScreenId: string | null,
  specs: StoreSpecs,
): BundleEntry[] {
  const layout = project?.layouts.find((candidate) => candidate.id === layoutId);
  const active = layout?.screens.find((screen) => screen.id === activeScreenId) ?? layout?.screens[0];
  if (!project || !layout || !active) return [];
  try {
    const sizeId = active.storeTargetId ?? leadStoreSizeId(specs, active.platform, active.device);
    return buildBundleEntries(project, layout.id, specs, {
      platform: active.platform,
      device: active.device,
      locale: active.locale,
    }).filter((entry) => entry.target.id === sizeId);
  } catch {
    // A screen whose device or size the store specs do not list has no gallery entries.
    return [];
  }
}

export interface PlaybackState {
  index: number;
  playing: boolean;
}

export type PlaybackAction =
  | { type: "tick" }
  | { type: "go"; index: number }
  | { type: "pause" }
  | { type: "toggle" };

export function initialPlayback(count: number): PlaybackState {
  return { index: 0, playing: count > 1 };
}

/** Autoplay advances and stops on the last screen; any manual navigation pauses it. */
export function playbackReducer(count: number) {
  const last = Math.max(0, count - 1);
  const clamp = (index: number) => Math.min(last, Math.max(0, index));
  return (state: PlaybackState, action: PlaybackAction): PlaybackState => {
    let next: PlaybackState;
    switch (action.type) {
      case "tick": {
        if (!state.playing) return state;
        const index = clamp(state.index + 1);
        next = { index, playing: index < last };
        break;
      }
      case "go":
        next = { index: clamp(action.index), playing: false };
        break;
      case "pause":
        next = { ...state, playing: false };
        break;
      case "toggle":
        next = state.playing
          ? { ...state, playing: false }
          : { index: state.index >= last ? 0 : state.index, playing: count > 1 };
        break;
    }
    return next.index === state.index && next.playing === state.playing ? state : next;
  };
}

/** A wheel gesture that scrolls the strip sideways; a plain vertical wheel moves nothing here. */
export function wheelScrollsSideways(event: { deltaX: number; deltaY: number; shiftKey: boolean }): boolean {
  return event.shiftKey ? event.deltaY !== 0 || event.deltaX !== 0 : Math.abs(event.deltaX) > Math.abs(event.deltaY);
}

/** Screens to advance for a drag or accumulated wheel distance: +1 next, -1 previous, 0 none. */
export function swipeStep(travel: number, threshold: number): -1 | 0 | 1 {
  if (travel >= threshold) return 1;
  if (travel <= -threshold) return -1;
  return 0;
}

/** Track translation that centers slide `index` in a viewport `viewportWidth` wide. */
export function centeredTrackX(widths: readonly number[], gap: number, index: number, viewportWidth: number): number {
  const left = widths.slice(0, index).reduce((sum, width) => sum + width + gap, 0);
  return viewportWidth / 2 - (left + (widths[index] ?? 0) / 2);
}
