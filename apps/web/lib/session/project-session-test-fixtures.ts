// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import { ManagedProjectNotFoundError } from "@web/lib/managed-projects/managed-project-repository.server.js";
import type { LocalFileProjectSourceAdapter } from "./project-session.server.js";

const temporaryRoots: string[] = [];

/** Creates a temporary directory that {@link removeTemporaryRoots} deletes after the test. */
export async function makeTemporaryRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  temporaryRoots.push(root);
  return root;
}

export async function removeTemporaryRoots(): Promise<void> {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
}

/** A local source whose `open` canonicalizes any requested path without touching the disk. */
export function createStubLocalSource() {
  return {
    kind: "local-file",
    open: vi.fn(async (requestedPath: string) => ({
      name: requestedPath,
      projectId: `project:${requestedPath}`,
      projectPath: `/canonical/${requestedPath}.json`,
      displayLocation: `/canonical/${requestedPath}.json`,
      capabilities: {
        writeInPlace: true,
        revealLocation: true,
        watchExternalChanges: true,
        nativePicker: false,
        projectLocalResources: true,
        exportProjectArchive: false,
        deleteProjectPermanently: false,
      },
    })),
  } satisfies Pick<LocalFileProjectSourceAdapter, "kind" | "open">;
}

/** A managed source that knows every opaque id except `missing` and `project_bbb…`. */
export function createStubManagedSource() {
  return {
    kind: "managed-project",
    open: vi.fn(async (projectId: string) => {
      if (projectId === "missing"
        || projectId === "project_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb") {
        throw new ManagedProjectNotFoundError();
      }
      return {
        name: "Managed",
        projectId,
        projectPath: `/managed/${projectId}/app-store-screenshots.json`,
        lifecycleRevision: 3,
        capabilities: {
          writeInPlace: true,
          revealLocation: false,
          watchExternalChanges: false,
          nativePicker: false,
          projectLocalResources: true,
          exportProjectArchive: true,
          deleteProjectPermanently: true,
        },
      };
    }),
  } satisfies { kind: string; open(projectId: string): Promise<unknown> };
}
