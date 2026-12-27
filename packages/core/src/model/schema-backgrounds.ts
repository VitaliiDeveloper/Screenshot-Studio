// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { z } from "zod";
import { ProjectRelativePath } from "./project-resource-path.js";
import { HexColor } from "./schema-primitives.js";

// Screen background schemas.

export const SolidBackground = z
  .object({
    type: z.literal("solid"),
    color: HexColor,
  })
  .strict();
export type SolidBackground = z.infer<typeof SolidBackground>;

export const LinearGradientBackground = z
  .object({
    type: z.literal("linear-gradient"),
    from: HexColor,
    to: HexColor,
    /** 0 = left-to-right; 90 = top-to-bottom. */
    angle: z.number().finite().min(0).max(360).default(0),
  })
  .strict();
export type LinearGradientBackground = z.infer<typeof LinearGradientBackground>;

export const ImageBackground = z
  .object({
    type: z.literal("image"),
    /** Portable project-relative path served through the project asset route. */
    assetUrl: ProjectRelativePath,
    fit: z.enum(["cover", "contain"]).default("cover"),
    /** RGB or alpha-bearing RGBA fallback and contain-mode letterbox colour. */
    color: HexColor.default("#000000"),
  })
  .strict();
export type ImageBackground = z.infer<typeof ImageBackground>;

export const Background = z.discriminatedUnion("type", [
  SolidBackground,
  LinearGradientBackground,
  ImageBackground,
]);
export type Background = z.infer<typeof Background>;
