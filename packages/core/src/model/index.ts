// SPDX-License-Identifier: Apache-2.0
import { ZodError } from "zod";
import { Project, SCHEMA_VERSION, type Project as ProjectType } from "./schema.js";
import { getLayout } from "./project-layout.js";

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
export * from "./icons.js";
export * from "./badge-primitives.js";
export * from "./assert-never.js";

/** Raised when a project fails schema validation. Carries the human-readable validator report. */
export class ProjectValidationError extends Error {
  constructor(
    message: string,
    readonly issues: string,
  ) {
    super(message);
    this.name = "ProjectValidationError";
  }
}

function formatProjectIssues(issues: readonly { path: readonly PropertyKey[]; message: string }[]): string {
  return issues
    .map((i) => `  • ${i.path.map(String).join(".") || "(root)"}: ${i.message}`)
    .join("\n");
}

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
 * never returns a partially-valid project.
 */
export function parseProject(raw: unknown): ProjectType {
  const meta = raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>).meta
    : undefined;
  const schemaVersion = meta && typeof meta === "object" && !Array.isArray(meta)
    ? (meta as Record<string, unknown>).schemaVersion
    : undefined;
  if (typeof schemaVersion === "number"
    && Number.isFinite(schemaVersion)
    && schemaVersion !== SCHEMA_VERSION) {
    const message = `Unsupported project schema version ${schemaVersion}. This build accepts version ${SCHEMA_VERSION} only.`;
    throw new ProjectValidationError(message, "");
  }

  const result = Project.safeParse(raw);
  if (!result.success) {
    const issues = formatProjectIssues(result.error.issues);
    throw new ProjectValidationError(`Invalid project JSON:\n${issues}`, issues);
  }
  return result.data;
}

/** Parse a JSON string into a validated `Project`. */
export function parseProjectJson(json: string): ProjectType {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (err) {
    throw new ProjectValidationError(
      `Project file is not valid JSON: ${(err as Error).message}`,
      "",
    );
  }
  return parseProject(raw);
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
