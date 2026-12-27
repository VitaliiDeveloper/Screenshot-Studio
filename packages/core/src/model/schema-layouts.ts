// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { z } from "zod";
import { Background } from "./schema-backgrounds.js";
import { Element } from "./schema-elements.js";

// Platform screens, per-locale screen-set policies, and the design layouts that hold them.

export const LayoutDirection = z.enum(["ltr", "rtl"]);
export type LayoutDirection = z.infer<typeof LayoutDirection>;

/** Project-wide authoring/render projection; exact platform/device/locale groups stay independent. */
export const CanvasMode = z.enum(["isolated", "connected"]);
export type CanvasMode = z.infer<typeof CanvasMode>;

/** Authoring relationship between the exact-size screen sets in one output family. */
export const ScreenSetMode = z.enum(["independent", "synchronized"]);
export type ScreenSetMode = z.infer<typeof ScreenSetMode>;

/**
 * Source of truth for which devices each platform allows. The schema enums below are built
 * from this. The store-specs decoder and lockstep test compare the unified runtime catalog against
 * it. Widen HERE and the catalog in the same coordinated change.
 */
export const SCREEN_DEVICES_BY_PLATFORM = {
  apple: ["iphone", "ipad", "macos", "tvos", "watchos", "visionos"],
  android: [
    "phone", "tablet-7", "tablet-10", "chromebook", "tv", "wear", "automotive", "xr",
  ],
  windows: ["desktop", "xbox", "holographic"],
  web: ["desktop", "laptop", "tablet", "mobile"],
} as const;
export type Platform = keyof typeof SCREEN_DEVICES_BY_PLATFORM;

/** Fields every screen shares, regardless of platform (mirrors transformBase in schema-elements.ts). */
const screenBase = {
  id: z.string().min(1),
  name: z.string().min(1),
  /** Optional primary-screen identity for an exact-target screen that participates in a slot pair. */
  variantOf: z.string().min(1).optional(),
  /** Exact store-spec id rendered by this screen; absent on primary-size screens. */
  storeTargetId: z.string().min(1).optional(),
  locale: z.string().min(1),
  direction: LayoutDirection.default("ltr"),
  artboard: z
    .object({ width: z.number().int().positive(), height: z.number().int().positive() })
    .strict(),
  background: Background,
  elements: z.array(Element),
};

const AppleScreen = z
  .object({
    platform: z.literal("apple"),
    device: z.enum(SCREEN_DEVICES_BY_PLATFORM.apple),
    ...screenBase,
  })
  .strict();

const AndroidScreen = z
  .object({
    platform: z.literal("android"),
    device: z.enum(SCREEN_DEVICES_BY_PLATFORM.android),
    ...screenBase,
  })
  .strict();

const WindowsScreen = z
  .object({
    platform: z.literal("windows"),
    device: z.enum(SCREEN_DEVICES_BY_PLATFORM.windows),
    ...screenBase,
  })
  .strict();

const WebScreen = z
  .object({
    platform: z.literal("web"),
    device: z.enum(SCREEN_DEVICES_BY_PLATFORM.web),
    ...screenBase,
  })
  .strict();

/** `device` is constrained by `platform`; an invalid pair (apple+phone) fails validation. */
export const Screen = z.discriminatedUnion("platform", [
  AppleScreen, AndroidScreen, WindowsScreen, WebScreen,
]);
export type Screen = z.infer<typeof Screen>;

const screenSetPolicyBase = {
  locale: z.string().min(1),
  mode: ScreenSetMode,
};

/** Persisted per-locale output-family authoring policy; it never changes rendered pixels. */
export const ScreenSetPolicy = z.discriminatedUnion("platform", [
  z.object({
    platform: z.literal("apple"),
    device: z.enum(SCREEN_DEVICES_BY_PLATFORM.apple),
    ...screenSetPolicyBase,
  }).strict(),
  z.object({
    platform: z.literal("android"),
    device: z.enum(SCREEN_DEVICES_BY_PLATFORM.android),
    ...screenSetPolicyBase,
  }).strict(),
  z.object({
    platform: z.literal("windows"),
    device: z.enum(SCREEN_DEVICES_BY_PLATFORM.windows),
    ...screenSetPolicyBase,
  }).strict(),
  z.object({
    platform: z.literal("web"),
    device: z.enum(SCREEN_DEVICES_BY_PLATFORM.web),
    ...screenSetPolicyBase,
  }).strict(),
]);
export type ScreenSetPolicy = z.infer<typeof ScreenSetPolicy>;

/** One independently editable design composition. Array order is the persisted display order. */
export const DesignLayout = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    mode: CanvasMode,
    /** Missing in older v1 documents means `independent`. */
    screenSetPolicies: z.array(ScreenSetPolicy).optional(),
    screens: z.array(Screen).min(1),
  })
  .strict();
export type DesignLayout = z.infer<typeof DesignLayout>;
