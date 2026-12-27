// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { deepFreeze } from "./deep-freeze.js";
import { DESKTOP_DEVICE_FRAME_PRESETS } from "./device-frame-presets-desktop.js";
import { HANDHELD_DEVICE_FRAME_PRESETS } from "./device-frame-presets-handheld.js";
import { LEGACY_DEVICE_FRAME_PRESETS } from "./device-frame-presets-legacy.js";
import { SPECIALTY_DEVICE_FRAME_PRESETS } from "./device-frame-presets-specialty.js";
import { REALISTIC_DEVICE_FRAME_PRESETS } from "./device-frame-realistic.js";
import type { DeviceFramePreset } from "./device-frame-types.js";

/** Every built-in frame preset. Order is the persisted catalog order shown to users. */
export const DEVICE_FRAME_PRESETS: readonly DeviceFramePreset[] = deepFreeze([
  ...LEGACY_DEVICE_FRAME_PRESETS,
  ...HANDHELD_DEVICE_FRAME_PRESETS,
  ...DESKTOP_DEVICE_FRAME_PRESETS,
  ...SPECIALTY_DEVICE_FRAME_PRESETS,
  ...REALISTIC_DEVICE_FRAME_PRESETS,
]);
