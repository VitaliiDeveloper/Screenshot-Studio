// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { z } from "zod";
import { ProjectRelativePath } from "./project-resource-path.js";
import { FontWeight } from "./schema-primitives.js";
import { DesignLayout } from "./schema-layouts.js";
import { validateProjectRules } from "./schema-project-rules.js";
import { Publishing } from "./schema-publishing.js";

/**
 * Enforced project schema (v1). Narrower than the long-term target in docs/architecture.md:
 * solid, linear-gradient, and project-image backgrounds; leaf types `text` | `shape` | `screenshot` | `image` | `icon` | `device-frame` plus one-level groups
 * (trusted built-in frame presets only); store families are platform-keyed; fonts uploaded/google
 * with project-relative paths. There is no `themes` project key by design; baked theme inputs
 * live outside the render contract. Badge elements are deliberately represented as ordinary
 * groups. Objects are `.strict()` on purpose: the project JSON is the agent contract,
 * so an unknown key must fail loudly rather than be silently dropped. This module composes the
 * per-area `schema-*.ts` modules into `Project` and re-exports their public schemas.
 */

export const SCHEMA_VERSION = 1;

export * from "./schema-primitives.js";
export * from "./schema-elements.js";
export * from "./schema-backgrounds.js";
export * from "./schema-layouts.js";
export * from "./schema-publishing.js";

/** Portable project-relative font file served through the same asset route as screenshots. */
export const FontAsset = z
  .object({
    family: z.string().min(1),
    source: z.enum(["uploaded", "google"]),
    /** Portable project-relative path to the font file, e.g. assets/fonts/inter-400.ttf. */
    path: ProjectRelativePath,
    weight: FontWeight,
  })
  .strict();
export type FontAsset = z.infer<typeof FontAsset>;

const ProjectObject = z
  .object({
    meta: z
      .object({
        name: z.string().min(1),
        appIcon: ProjectRelativePath.optional(),
        schemaVersion: z.literal(SCHEMA_VERSION),
      })
      .strict(),
    fonts: z.array(FontAsset).default([]),
    preferredExportLayoutId: z.string().min(1),
    layouts: z.array(DesignLayout).min(1),
    publishing: Publishing.optional(),
  })
  .strict();

/** Strict v1 project contract with layout-local and project-global identities validated. */
export const Project = ProjectObject.superRefine(validateProjectRules);
export type Project = z.infer<typeof Project>;
