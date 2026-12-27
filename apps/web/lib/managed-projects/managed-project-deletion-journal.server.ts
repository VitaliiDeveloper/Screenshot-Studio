// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, readFile, rm, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { errorCode, noFollowFlags, syncDirectoryBestEffort } from "@screenshot-studio/core/storage";
import type { ManagedProjectDeletionEvidence } from "./managed-project-catalog-document.server.js";
import type { ManagedProjectStorageConfig } from "./managed-project-config.server.js";
import { parseIntent, type ManagedProjectDeleteIntent } from "./managed-project-deletion-intent.server.js";
import { pathExists } from "./managed-project-deletion-storage.server.js";

/** Durable per-project deletion intent files in the managed recovery root. */
export class ManagedProjectDeletionJournal {
  readonly #rename: (from: string, to: string) => Promise<void>;

  constructor(readonly config: ManagedProjectStorageConfig, rename: (from: string, to: string) => Promise<void>) {
    this.#rename = rename;
  }

  path(projectId: string): string { return join(this.config.recoveryRoot, `${projectId}.json`); }

  /** True when any recovery intent, of any operation, exists for the project. */
  has(projectId: string): Promise<boolean> { return pathExists(this.path(projectId)); }

  /** Reads the intent that must match `evidence`; a missing intent is `undefined`. */
  async read(evidence: ManagedProjectDeletionEvidence): Promise<ManagedProjectDeleteIntent | undefined> {
    try {
      return parseIntent(
        JSON.parse(await readFile(this.path(evidence.projectId), "utf8")) as unknown,
        evidence,
      );
    } catch (error) {
      if (errorCode(error) === "ENOENT") return undefined;
      throw error;
    }
  }

  /** Replaces the intent atomically: an fsync'd private stage file is renamed over the journal entry. */
  async write(intent: ManagedProjectDeleteIntent): Promise<void> {
    const path = this.path(intent.id);
    const stage = join(this.config.recoveryRoot, `.${intent.id}.${randomUUID()}.stage`);
    let handle: FileHandle | undefined;
    try {
      handle = await open(stage, noFollowFlags(constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY), 0o600);
      await handle.writeFile(`${JSON.stringify(intent, null, 2)}\n`, "utf8");
      await handle.sync();
      await handle.close();
      handle = undefined;
      await this.#rename(stage, path);
      await syncDirectoryBestEffort(this.config.recoveryRoot);
    } catch (error) {
      await handle?.close().catch(() => undefined);
      await rm(stage, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async remove(projectId: string): Promise<void> {
    await rm(this.path(projectId), { force: true });
    await syncDirectoryBestEffort(this.config.recoveryRoot);
  }
}
