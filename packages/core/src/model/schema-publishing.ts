// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { z } from "zod";

/**
 * Store app identifiers `screenshots upload` targets. Identifiers only: credentials never enter the
 * project document. The renderer never reads this block. `packageName` and `storeId` become store API path
 * segments.
 */
export const Publishing = z
  .object({
    apple: z.object({ appId: z.string().regex(/^[0-9]{1,20}$/, "Apple app id must be the numeric App Store Connect Apple ID") }).strict().optional(),
    google: z
      .object({
        packageName: z
          .string()
          .max(255)
          .regex(/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/, "Google Play package name must look like com.example.app"),
      })
      .strict()
      .optional(),
    microsoft: z
      .object({
        storeId: z
          .string()
          .regex(/^[0-9A-Z]{12}$/, "Microsoft Store ID must be the 12-character Store ID from Partner Center, such as 9NBLGGH4R315"),
      })
      .strict()
      .optional(),
  })
  .strict();
export type Publishing = z.infer<typeof Publishing>;
