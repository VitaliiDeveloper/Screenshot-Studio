// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { ZodError } from "zod";
import { type Project as ProjectType } from "./schema.js";
import { getLayout } from "./project-layout.js";
import {
  formatProjectIssues,
  parseProjectJsonValue,
  ProjectValidationError,
  validateProjectData,
} from "./project-parse.js";
import { planProjectMigration, ProjectMigrationRequiredError } from "./project-migrations.js";

export * from "./schema.js";
export * from "./json-schema.js";
export * from "./project-resource-path.js";
export * from "./device-frame-types.js";
export * from "./device-frames.js";
export * from "./custom-bezel.js";
export * from "./font-identity.js";
export * from "./built-in-fonts.js";
export * from "./built-in-font-cmaps.js";
export * from "./built-in-font-coverage.js";
export * from "./script-fonts.js";
export * from "./screen-defaults.js";
export * from "./project-font-usage.js";
export * from "./factories.js";
export * from "./native-screenshot.js";
export * from "./project-ops.js";
export * from "./connected-canvas.js";
export * from "./element-tree.js";
export * from "./group-ops.js";
export * from "./element-patch.js";
export * from "./text-fragment-remap.js";
export * from "./text-fragment-markup.js";
export * from "./text-fragment-edit.js";
export * from "./icons.js";
export * from "./badge-primitives.js";
export * from "./assert-never.js";
export * from "./project-migrations.js";
export * from "./project-data-diff.js";
export { ProjectValidationError, parseProjectJsonValue, validateProjectData } from "./project-parse.js";

/**
 * Turns a schema failure that escaped an operation (a project mutation, a theme or template
 * parse) into the issue list `parseProject` reports; any other error is returned as it came.
 */
export function readableProjectError(error: unknown): unknown {
  if (!(error instanceof ZodError)) return error;
  const issues = formatProjectIssues(error.issues);
  return new ProjectValidationError(`Schema validation failed:\n${issues}`, issues);
}

/**
 * Strictly validate a raw project object into a typed `Project`.
 * The single load path for both UI and CLI — invalid input throws loudly (docs/editor.md),
 * never returns a partially-valid project. An older schema version throws
 * `ProjectMigrationRequiredError` and is never migrated here: only an explicit, confirmed write does.
 */
export function parseProject(raw: unknown): ProjectType {
  const plan = planProjectMigration(raw);
  if (plan) throw new ProjectMigrationRequiredError(plan);
  return validateProjectData(raw);
}

/** Parse a JSON string into a validated `Project`. */
export function parseProjectJson(json: string): ProjectType {
  return parseProject(parseProjectJsonValue(json));
}

/** Look up a layout-scoped screen by id, or throw with a clear message. */
export function getScreen(project: ProjectType, layoutId: string, screenId: string) {
  const layout = getLayout(project, layoutId);
  const screen = layout.screens.find((candidate) => candidate.id === screenId);
  if (!screen) {
    const known = layout.screens.map((candidate) => candidate.id).join(", ");
    throw new Error(`Screen "${screenId}" not found in layout "${layoutId}". Known screens: ${known}`);
  }
  return screen;
}
