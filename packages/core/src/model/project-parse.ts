// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { Project } from "./schema.js";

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

export function formatProjectIssues(issues: readonly { path: readonly PropertyKey[]; message: string }[]): string {
  return issues
    .map((i) => `  • ${i.path.map(String).join(".") || "(root)"}: ${i.message}`)
    .join("\n");
}

/** Strict validation alone, with no schema version handling. `heading` opens the error message. */
export function validateProjectData(raw: unknown, heading = "Invalid project JSON"): Project {
  const result = Project.safeParse(raw);
  if (!result.success) {
    const issues = formatProjectIssues(result.error.issues);
    throw new ProjectValidationError(`${heading}:\n${issues}`, issues);
  }
  return result.data;
}

/** The JSON value of a project file's text, before any schema version handling or validation. */
export function parseProjectJsonValue(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch (err) {
    throw new ProjectValidationError(
      `Project file is not valid JSON: ${(err as Error).message}`,
      "",
    );
  }
}
