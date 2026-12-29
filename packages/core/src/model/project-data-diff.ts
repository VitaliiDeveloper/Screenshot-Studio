// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0

export type ProjectDataChange =
  | { kind: "added"; path: string; after: unknown }
  | { kind: "removed"; path: string; before: unknown }
  | { kind: "changed"; path: string; before: unknown; after: unknown };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function keyPath(parent: string, key: string): string {
  const segment = /^[A-Za-z_$][\w$]*$/.test(key) ? key : `[${JSON.stringify(key)}]`;
  if (!parent || segment.startsWith("[")) return `${parent}${segment}`;
  return `${parent}.${segment}`;
}

function collect(before: unknown, after: unknown, path: string, changes: ProjectDataChange[]): void {
  if (isPlainObject(before) && isPlainObject(after)) {
    for (const key of Object.keys(before)) {
      const childPath = keyPath(path, key);
      if (!Object.hasOwn(after, key)) changes.push({ kind: "removed", path: childPath, before: before[key] });
      else collect(before[key], after[key], childPath, changes);
    }
    for (const key of Object.keys(after)) {
      if (!Object.hasOwn(before, key)) changes.push({ kind: "added", path: keyPath(path, key), after: after[key] });
    }
    return;
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    for (let index = 0; index < Math.max(before.length, after.length); index += 1) {
      const childPath = `${path}[${index}]`;
      if (index >= after.length) changes.push({ kind: "removed", path: childPath, before: before[index] });
      else if (index >= before.length) changes.push({ kind: "added", path: childPath, after: after[index] });
      else collect(before[index], after[index], childPath, changes);
    }
    return;
  }
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    changes.push({ kind: "changed", path: path || "(root)", before, after });
  }
}

/**
 * Field-level differences between two JSON documents, in document order. Arrays compare by index, so
 * a migration that only adds, removes, or renames fields reads as exactly those fields.
 */
export function diffProjectData(before: unknown, after: unknown): ProjectDataChange[] {
  const changes: ProjectDataChange[] = [];
  collect(before, after, "", changes);
  return changes;
}

/** One line per change: `+ path: value`, `- path: value`, or `~ path: before -> after`. */
export function formatProjectDataChanges(changes: readonly ProjectDataChange[]): string[] {
  return changes.map((change) => {
    switch (change.kind) {
      case "added":
        return `+ ${change.path}: ${JSON.stringify(change.after)}`;
      case "removed":
        return `- ${change.path}: ${JSON.stringify(change.before)}`;
      case "changed":
        return `~ ${change.path}: ${JSON.stringify(change.before)} -> ${JSON.stringify(change.after)}`;
    }
  });
}
