// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { ProjectMigration } from "./project-migrations.js";

/**
 * Every migration step in version order; the last one writes `SCHEMA_VERSION`. Empty while version 1
 * is the only version. A schema change that does more than add an optional field adds its step here,
 * with its past-version fixture under `fixtures/migrations/` (docs/architecture.md § 7). Tests
 * replace this module to drive the pipeline with an artificial step.
 */
export const PROJECT_MIGRATIONS: readonly ProjectMigration[] = Object.freeze([]);
