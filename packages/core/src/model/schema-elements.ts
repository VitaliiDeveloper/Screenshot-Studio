// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { z } from "zod";
import { ProjectRelativePath } from "./project-resource-path.js";
import { FontWeight, HexColor } from "./schema-primitives.js";

// Element schemas: the leaf element types, their styling value objects, and one-level groups.

export const TEXT_SHADOW_BLUR_MAX = 100;
export const SHAPE_STROKE_WIDTH_MAX = 100;
export const MEDIA_BLUR_MAX = 40;

const unitInterval = z.number().min(0).max(1);

export const THEME_ROLES = ["heading", "body", "accent", "surface"] as const;
export const ThemeRole = z.enum(THEME_ROLES);
export type ThemeRole = z.infer<typeof ThemeRole>;

export const TextVerticalAlign = z.enum(["top", "middle", "bottom"]);
export type TextVerticalAlign = z.infer<typeof TextVerticalAlign>;

export const MediaCrop = z.object({
  x: unitInterval.default(0.5),
  y: unitInterval.default(0.5),
  zoom: z.number().finite().min(1).max(4).default(1),
}).strict();
export type MediaCrop = z.infer<typeof MediaCrop>;

export const TextShadow = z.object({
  color: HexColor,
  blur: z.number().finite().min(0).max(TEXT_SHADOW_BLUR_MAX).default(0),
  offsetX: z.number().finite().default(0),
  offsetY: z.number().finite().default(0),
  opacity: unitInterval.default(1),
}).strict();
export type TextShadow = z.infer<typeof TextShadow>;

export const LinearGradientPaint = z.object({
  from: HexColor,
  to: HexColor,
  angle: z.number().finite().min(0).max(360).default(0),
}).strict();
export type LinearGradientPaint = z.infer<typeof LinearGradientPaint>;

export const ShapeStroke = z.object({
  color: HexColor,
  width: z.number().finite().positive().max(SHAPE_STROKE_WIDTH_MAX),
}).strict();
export type ShapeStroke = z.infer<typeof ShapeStroke>;

/** Fields every element shares (docs/architecture.md). z-order is array order in `elements`. */
const transformBase = {
  id: z.string().min(1),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  rotation: z.number().default(0),
  opacity: unitInterval.default(1),
  locked: z.boolean().default(false),
  visible: z.boolean().default(true),
  /** Optional Layers-panel display label. Metadata only — never rendered/exported. */
  name: z.string().optional(),
};

const leafBase = {
  ...transformBase,
  /** Optional baked-theme role. The renderer continues to consume literal element fields. */
  role: ThemeRole.optional(),
};

export const TEXT_FRAGMENTS_MAX = 8;

/**
 * A colour override for `content[start, end)`, in UTF-16 code units. Colour only: a different weight
 * would change glyph advances, which stock line breaking cannot measure.
 */
export const TextFragment = z
  .object({
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    color: HexColor,
  })
  .strict();
export type TextFragment = z.infer<typeof TextFragment>;

export const TextElement = z
  .object({
    type: z.literal("text"),
    ...leafBase,
    content: z.string(),
    fontFamily: z.string().min(1),
    size: z.number().positive(),
    weight: FontWeight,
    lineHeight: z.number().positive().default(1.2),
    letterSpacing: z.number().default(0),
    align: z.enum(["left", "center", "right"]).default("left"),
    /** Optional for v1 compatibility; the shared renderer treats absence as `top`. */
    verticalAlign: TextVerticalAlign.optional(),
    color: HexColor,
    shadow: TextShadow.optional(),
    /** Sorted, non-overlapping ranges of `content` drawn in their own colour; omitted when there are none. */
    fragments: z.array(TextFragment).min(1).max(TEXT_FRAGMENTS_MAX).optional(),
  })
  .strict();
export type TextElement = z.infer<typeof TextElement>;

export const ShapeElement = z
  .object({
    type: z.literal("shape"),
    ...leafBase,
    kind: z.enum(["rect", "ellipse"]),
    fill: HexColor,
    radius: z.number().min(0).default(0),
    gradient: LinearGradientPaint.optional(),
    stroke: ShapeStroke.optional(),
  })
  .strict();
export type ShapeElement = z.infer<typeof ShapeElement>;

/** Edge crop of a `native` screenshot, in whole source pixels (status bar, home indicator). */
export const NativeInsets = z.object({
  top: z.number().int().min(0).default(0),
  right: z.number().int().min(0).default(0),
  bottom: z.number().int().min(0).default(0),
  left: z.number().int().min(0).default(0),
}).strict();
export type NativeInsets = z.infer<typeof NativeInsets>;

export const ScreenshotElement = z
  .object({
    type: z.literal("screenshot"),
    ...leafBase,
    /** Portable project-relative path to the image, served by the web-host asset route. */
    assetUrl: ProjectRelativePath,
    /** `native` draws source pixels 1:1 without resampling; export verifies them (docs/architecture.md). */
    fit: z.enum(["cover", "contain", "native"]).default("cover"),
    /** Allowed only with `fit: "native"`. */
    nativeInsets: NativeInsets.optional(),
    cornerRadius: z.number().min(0).default(0),
    crop: MediaCrop.optional(),
    /** Gaussian blur radius in artboard pixels. Omitted and zero are visually equivalent. */
    blur: z.number().finite().min(0).max(MEDIA_BLUR_MAX).optional(),
  })
  .strict();
export type ScreenshotElement = z.infer<typeof ScreenshotElement>;

export const ImageElement = z
  .object({
    type: z.literal("image"),
    ...leafBase,
    /** Portable project-relative path to an arbitrary decorative raster asset. */
    assetUrl: ProjectRelativePath,
    fit: z.enum(["cover", "contain"]).default("contain"),
    cornerRadius: z.number().min(0).default(0),
    crop: MediaCrop.optional(),
    /** Gaussian blur radius in artboard pixels. Omitted and zero are visually equivalent. */
    blur: z.number().finite().min(0).max(MEDIA_BLUR_MAX).optional(),
  })
  .strict();
export type ImageElement = z.infer<typeof ImageElement>;

export const ICON_IDS = ["check", "heart", "sparkles", "star"] as const;
export const IconId = z.enum(ICON_IDS);
export type IconId = z.infer<typeof IconId>;

export const IconElement = z
  .object({
    type: z.literal("icon"),
    ...leafBase,
    icon: IconId,
    color: HexColor,
    strokeWidth: z.number().positive().default(2),
  })
  .strict();
export type IconElement = z.infer<typeof IconElement>;

export const DEVICE_FRAME_IDS = [
  "iphone", "android-phone", "tablet", "desktop", "laptop", "browser", "tv", "watch",
  "phone-modern-dark", "phone-modern-light", "phone-punch-hole-dark", "phone-outline",
  "frameless-phone", "tablet-rounded-dark", "tablet-rounded-light", "tablet-outline",
  "frameless-tablet", "browser-light", "browser-dark", "browser-minimal", "frameless-browser",
  "laptop-silver", "laptop-dark", "display-stand", "display-minimal", "tv-flat",
  "watch-rounded", "watch-square", "frameless-watch", "foldable", "foldable-tall", "phone-flip",
  "automotive-display", "xr-viewport", "phone-island-dark", "phone-island-silver",
  "phone-pinhole-dark", "phone-pinhole-silver", "tablet-slim-dark", "tablet-slim-silver",
  "tablet-widescreen-dark", "phone-island-dark-landscape", "phone-island-silver-landscape",
  "phone-pinhole-dark-landscape", "phone-pinhole-silver-landscape", "tablet-slim-dark-landscape",
  "tablet-slim-silver-landscape", "tablet-widescreen-dark-landscape",
] as const;
export const DeviceFrameId = z.enum(DEVICE_FRAME_IDS);
export type DeviceFrameId = z.infer<typeof DeviceFrameId>;

export const DeviceFrameElement = z
  .object({
    type: z.literal("device-frame"),
    ...leafBase,
    deviceType: DeviceFrameId,
    /** Portable project-relative path to the screenshot placed in the frame's screen slot. */
    assetUrl: ProjectRelativePath.optional(),
    fit: z.enum(["cover", "contain"]).default("cover"),
    /** Gaussian blur applied only to the screenshot content, never to the device bezel. */
    blur: z.number().finite().min(0).max(MEDIA_BLUR_MAX).optional(),
  })
  .strict();
export type DeviceFrameElement = z.infer<typeof DeviceFrameElement>;

export const LeafElement = z.discriminatedUnion("type", [
  TextElement,
  ShapeElement,
  ScreenshotElement,
  ImageElement,
  IconElement,
  DeviceFrameElement,
]);
export type LeafElement = z.infer<typeof LeafElement>;

export const GroupElement = z
  .object({
    type: z.literal("group"),
    ...transformBase,
    /** Exactly one persisted grouping level; children cannot themselves be groups. */
    children: z.array(LeafElement).min(1),
  })
  .strict();
export type GroupElement = z.infer<typeof GroupElement>;

export const Element = z.discriminatedUnion("type", [
  TextElement,
  ShapeElement,
  ScreenshotElement,
  ImageElement,
  IconElement,
  DeviceFrameElement,
  GroupElement,
]);
export type Element = z.infer<typeof Element>;
