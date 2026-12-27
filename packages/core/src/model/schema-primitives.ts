// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { z } from "zod";

// Scalar value schemas shared by more than one part of the project schema (`schema.ts`).

export const FONT_WEIGHT_MIN = 100;
export const FONT_WEIGHT_MAX = 900;
export const FONT_WEIGHT_STEP = 100;
export const DEFAULT_FONT_WEIGHT = 400;

export const FontWeight = z
  .number()
  .int()
  .min(FONT_WEIGHT_MIN)
  .max(FONT_WEIGHT_MAX)
  .default(DEFAULT_FONT_WEIGHT);

export const HexColor = z
  .string()
  .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "expected a hex color like #RRGGBB");
