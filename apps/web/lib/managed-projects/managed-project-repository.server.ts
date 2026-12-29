// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  type FileHandle,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  errorCode,
  noFollowFlags,
  ProjectPathError,
  syncDirectoryBestEffort,
} from "@screenshot-studio/core/storage";
import { ManagedProjectCatalogStore } from "./managed-project-catalog.server.js";
import type {
  ActiveManagedProjectCatalogEntry,
  ManagedProjectCatalogDocument,
  ManagedProjectCatalogEntry,
} from "./managed-project-catalog-document.server.js";
import type { ManagedProjectStorageConfig } from "./managed-project-config.server.js";
import {
  assertManagedProjectLifecycleLockHeld,
  ensureManagedStorageRoot,
  withManagedProjectLifecycleLock,
  validateManagedStorageChildRoot,
  type ManagedProjectLifecycleLock,
} from "./managed-project-lifecycle-lock.server.js";
import { ManagedProjectLifecycleService } from "./managed-project-lifecycle.server.js";
import { readManagedProjectTree } from "./managed-project-tree.server.js";
import { hasExactKeys, isRecord } from "@web/lib/json-guards.js";
import { MANAGED_PROJECT_ID_PATTERN, MANAGED_PROJECT_RECOVERY_FILE_PATTERN } from "@web/lib/project-ids.js";

const STAGE_TOKEN_PATTERN = /^stage_[0-9a-f]{32}$/;
const PROJECT_FILE = "app-store-screenshots.json";

interface ManagedProjectPublicationIntent {
  version: 1;
  operation: "publish";
  id: string;
  token: string;
  name: string;
  createdAt: string;
  phase: "prepared" | "directory-published" | "catalog-published";
}

type ManagedProjectRecoveryIntent = ManagedProjectPublicationIntent;

interface CatalogStore {
  read(): Promise<ManagedProjectCatalogDocument>;
  get(id: string): Promise<ManagedProjectCatalogEntry | undefined>;
  list(): Promise<ActiveManagedProjectCatalogEntry[]>;
  reserveProjectId(): Promise<string>;
  insert(entry: ActiveManagedProjectCatalogEntry): Promise<void>;
  removeActive(id: string, expectedLifecycleRevision: number): Promise<void>;
}

export interface ManagedProjectRecord {
  id: string;
  name: string;
  projectDirectory: string;
  projectPath: string;
  lifecycleRevision: number;
}

export class ManagedProjectNotFoundError extends Error {
  constructor() {
    super("Managed project does not exist");
    this.name = "ManagedProjectNotFoundError";
  }
}

/** The catalog entry is still active, so reopening a different project would lose the selection. */
export class ManagedProjectContentError extends ProjectPathError {
  override name = "ManagedProjectContentError";

  constructor(readonly projectId: string, message: string, cause?: unknown) {
    super(message, { cause });
  }
}

export interface ManagedProjectRepositoryDependencies {
  catalog?: CatalogStore;
  randomId?: () => string;
  now?: () => Date;
  rename?: (oldPath: string, newPath: string) => Promise<void>;
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    throw error;
  }
}

function isCanonicalIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const timestamp = new Date(value);
  return !Number.isNaN(timestamp.valueOf()) && timestamp.toISOString() === value;
}

function requireExactKeys(value: Record<string, unknown>, keys: readonly string[], context: string): void {
  if (!hasExactKeys(value, keys)) {
    throw new TypeError(`Invalid ${context} properties`);
  }
}

function parseIntent(value: unknown): ManagedProjectRecoveryIntent {
  if (!isRecord(value)) throw new TypeError("Invalid recovery intent");
  const record = value;
  const keys = ["version", "operation", "id", "token", "name", "createdAt", "phase"];
  requireExactKeys(record, keys, "recovery intent");
  if (record.version !== 1 || record.operation !== "publish" || typeof record.id !== "string"
    || !MANAGED_PROJECT_ID_PATTERN.test(record.id) || typeof record.token !== "string" || !STAGE_TOKEN_PATTERN.test(record.token)
    || typeof record.name !== "string" || record.name.length === 0 || !isCanonicalIsoTimestamp(record.createdAt)
    || !["prepared", "directory-published", "catalog-published"].includes(String(record.phase))) {
    throw new TypeError("Invalid recovery intent");
  }
  return {
    version: 1,
    operation: "publish",
    id: record.id,
    token: record.token,
    name: record.name,
    createdAt: record.createdAt,
    phase: record.phase as ManagedProjectPublicationIntent["phase"],
  };
}

export class ManagedProjectRepository {
  readonly #catalog: CatalogStore;
  readonly #randomId: () => string;
  readonly #now: () => Date;
  readonly #rename: (oldPath: string, newPath: string) => Promise<void>;
  #initialized?: Promise<void>;

  constructor(
    readonly config: ManagedProjectStorageConfig,
    dependencies: ManagedProjectRepositoryDependencies = {},
  ) {
    this.#catalog = dependencies.catalog ?? new ManagedProjectCatalogStore(config);
    this.#randomId = dependencies.randomId ?? (() => randomUUID().replaceAll("-", ""));
    this.#now = dependencies.now ?? (() => new Date());
    this.#rename = dependencies.rename ?? rename;
  }

  async initialize(): Promise<void> {
    await this.#ensureDirectories();
    await this.#catalog.read();
    let deletionError: unknown;
    // Deletions never own stages, so a stuck deletion must not hold back publication recovery.
    await new ManagedProjectLifecycleService(this.config).reconcileAll()
      .catch((error: unknown) => { deletionError = error; });
    await this.reconcile();
    await this.#cleanupStages();
    if (deletionError !== undefined) throw deletionError;
  }

  // Crash recovery runs once per instance, and its failure must not make every other project unopenable.
  async #initializeOnce(): Promise<void> {
    this.#initialized ??= this.initialize().catch((error: unknown) => {
      console.error("Managed project recovery failed", error);
    });
    await this.#initialized;
    await this.#ensureDirectories();
  }

  async createStage(): Promise<{ token: string; path: string }> {
    await this.#ensureDirectories();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const token = `stage_${this.#randomId()}`;
      const path = join(this.config.stagingRoot, token);
      try {
        await mkdir(path, { recursive: false, mode: 0o700 });
        return { token, path };
      } catch (error) {
        if (errorCode(error) !== "EEXIST") throw error;
      }
    }
    throw new Error("Unable to allocate a unique managed project stage");
  }

  async discardStage(token: string): Promise<void> {
    if (!STAGE_TOKEN_PATTERN.test(token)) throw new TypeError("Invalid managed project stage token");
    await this.#ensureDirectories();
    await this.#assertStageNotClaimedByRecovery(token);
    let stagePath: string;
    try {
      stagePath = await this.#ownedStagePath(token);
    } catch (error) {
      if (errorCode(error) === "ENOENT") return;
      throw error;
    }
    await rm(stagePath, { recursive: true, force: true });
    await syncDirectoryBestEffort(this.config.stagingRoot);
  }

  async publishStage(input: { token: string; name?: string }): Promise<ManagedProjectRecord> {
    await this.#ensureDirectories();
    await this.#catalog.read();
    const stagePath = await this.#ownedStagePath(input.token);
    const snapshot = await readManagedProjectTree(stagePath, this.config);
    const name = input.name?.trim() || snapshot.project.meta.name;
    const id = await this.#catalog.reserveProjectId();
    // Recovery takes the same lock, so it never finishes or undoes a publication that is still running.
    return withManagedProjectLifecycleLock(this.config, id, () => this.#publishReserved(input, id, name, stagePath));
  }

  async #publishReserved(
    input: { token: string },
    id: string,
    name: string,
    stagePath: string,
  ): Promise<ManagedProjectRecord> {
    const projectDirectory = join(this.config.projectsRoot, id);
    const intent: ManagedProjectPublicationIntent = {
      version: 1,
      operation: "publish",
      id,
      token: input.token,
      name,
      createdAt: this.#now().toISOString(),
      phase: "prepared",
    };
    let directoryPublished = false;
    let catalogPublished = false;
    try {
      await this.#writeIntent(intent);
      if (await exists(projectDirectory)) throw new Error(`Managed project destination already exists: ${id}`);
      await this.#rename(stagePath, projectDirectory);
      directoryPublished = true;
      await syncDirectoryBestEffort(this.config.stagingRoot);
      await syncDirectoryBestEffort(this.config.projectsRoot);
      intent.phase = "directory-published";
      await this.#writeIntent(intent);
      const timestamp = this.#now().toISOString();
      await this.#catalog.insert({ id, directoryName: id, name, lifecycle: "active", lifecycleRevision: 1, createdAt: timestamp, updatedAt: timestamp });
      catalogPublished = true;
      intent.phase = "catalog-published";
      await this.#writeIntent(intent);
      await this.#removeIntent(id);
      return { id, name, projectDirectory, projectPath: join(projectDirectory, PROJECT_FILE), lifecycleRevision: 1 };
    } catch (error) {
      const rollbackErrors: unknown[] = [];
      let catalogRollbackSucceeded = !catalogPublished;
      if (catalogPublished) {
        try {
          await this.#catalog.removeActive(id, 1);
          catalogRollbackSucceeded = true;
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError);
        }
      }
      if (directoryPublished && catalogRollbackSucceeded && await exists(projectDirectory)) {
        try { await this.#rename(projectDirectory, stagePath); } catch (rollbackError) { rollbackErrors.push(rollbackError); }
      }
      if (rollbackErrors.length === 0) {
        try { await this.#removeIntent(id); } catch (rollbackError) { rollbackErrors.push(rollbackError); }
      }
      if (rollbackErrors.length > 0) {
        throw new AggregateError([error, ...rollbackErrors], "Managed project publication rollback failed", { cause: error });
      }
      throw error;
    }
  }

  async open(
    id: string,
    lifecycleLock?: ManagedProjectLifecycleLock,
  ): Promise<ManagedProjectRecord> {
    await this.#initializeOnce();
    const openActive = async () => {
      const entry = await this.#catalog.get(id);
      if (!entry || entry.lifecycle !== "active") throw new ManagedProjectNotFoundError();
      await this.#validatePublishedEntry(entry);
      return this.#record(entry);
    };
    if (lifecycleLock) {
      assertManagedProjectLifecycleLockHeld(lifecycleLock, this.config, id);
      return openActive();
    }
    return withManagedProjectLifecycleLock(this.config, id, openActive);
  }

  async list(): Promise<ActiveManagedProjectCatalogEntry[]> {
    await this.#initializeOnce();
    return this.#catalog.list();
  }

  async reconcile(): Promise<void> {
    await this.#ensureDirectories();
    for (const name of await readdir(this.config.recoveryRoot)) {
      if (!MANAGED_PROJECT_RECOVERY_FILE_PATTERN.test(name)) continue;
      const projectId = name.slice(0, -".json".length);
      await withManagedProjectLifecycleLock(this.config, projectId, () => this.#reconcileIntent(name));
    }
  }

  async #reconcileIntent(name: string): Promise<void> {
    const intentPath = join(this.config.recoveryRoot, name);
    let value: unknown;
    try {
      value = JSON.parse(await readFile(intentPath, "utf8")) as unknown;
    } catch (error) {
      // The publication this call waited on finished and removed its intent.
      if (errorCode(error) === "ENOENT") return;
      throw error;
    }
    if (isRecord(value) && value.operation === "delete") return;
    const intent = parseIntent(value);
    const stagePath = join(this.config.stagingRoot, intent.token);
    const projectDirectory = join(this.config.projectsRoot, intent.id);
    const entry = await this.#catalog.get(intent.id);
    const stageExists = await exists(stagePath);
    const projectDirectoryExists = await exists(projectDirectory);
    if (intent.phase === "prepared" && stageExists && !projectDirectoryExists) {
      await this.#removeIntent(intent.id);
      return;
    }
    if (intent.phase === "directory-published" && !entry && !projectDirectoryExists) {
      if (stageExists) {
        const ownedStagePath = await this.#ownedStagePath(intent.token);
        await rm(ownedStagePath, { recursive: true, force: true });
        await syncDirectoryBestEffort(this.config.stagingRoot);
      }
      await this.#removeIntent(intent.id);
      return;
    }
    if (projectDirectoryExists) {
      let snapshot: Awaited<ReturnType<typeof readManagedProjectTree>>;
      try {
        snapshot = await readManagedProjectTree(projectDirectory, this.config);
      } catch (error) {
        if (!entry) {
          await this.#rename(projectDirectory, stagePath);
          await this.#removeIntent(intent.id);
          return;
        }
        throw error;
      }
      if (!entry) {
        const timestamp = this.#now().toISOString();
        await this.#catalog.insert({ id: intent.id, directoryName: intent.id, name: intent.name || snapshot.project.meta.name, lifecycle: "active", lifecycleRevision: 1, createdAt: intent.createdAt, updatedAt: timestamp });
      }
      await this.#removeIntent(intent.id);
    }
  }

  async #ensureDirectories(): Promise<void> {
    await ensureManagedStorageRoot(this.config);
    await Promise.all([
      mkdir(this.config.projectsRoot, { recursive: true, mode: 0o700 }),
      mkdir(this.config.stagingRoot, { recursive: true, mode: 0o700 }),
      mkdir(this.config.recoveryRoot, { recursive: true, mode: 0o700 }),
      mkdir(this.config.tombstonesRoot, { recursive: true, mode: 0o700 }),
      mkdir(this.config.lifecycleLocksRoot, { recursive: true, mode: 0o700 }),
    ]);
    await Promise.all([
      validateManagedStorageChildRoot(this.config, this.config.projectsRoot),
      validateManagedStorageChildRoot(this.config, this.config.stagingRoot),
      validateManagedStorageChildRoot(this.config, this.config.recoveryRoot),
      validateManagedStorageChildRoot(this.config, this.config.tombstonesRoot),
      validateManagedStorageChildRoot(this.config, this.config.lifecycleLocksRoot),
    ]);
  }

  async #assertStageNotClaimedByRecovery(token: string): Promise<void> {
    for (const name of await readdir(this.config.recoveryRoot)) {
      if (!MANAGED_PROJECT_RECOVERY_FILE_PATTERN.test(name)) continue;
      let intent: ManagedProjectRecoveryIntent;
      try {
        const value = JSON.parse(await readFile(join(this.config.recoveryRoot, name), "utf8")) as unknown;
        if (isRecord(value) && value.operation === "delete") continue;
        intent = parseIntent(value);
      } catch (error) {
        throw new Error("Cannot discard a managed stage while recovery state is invalid", {
          cause: error,
        });
      }
      if (intent.operation === "publish" && intent.token === token) {
        throw new Error(`Cannot discard managed stage ${token} because publication recovery owns it`);
      }
    }
  }

  async #ownedStagePath(token: string): Promise<string> {
    if (!STAGE_TOKEN_PATTERN.test(token)) throw new TypeError("Invalid managed project stage token");
    const path = join(this.config.stagingRoot, token);
    const [stagingRoot, stage] = await Promise.all([realpath(this.config.stagingRoot), realpath(path)]);
    const stageInfo = await lstat(path);
    if (!stageInfo.isDirectory() || stageInfo.isSymbolicLink() || dirname(stage) !== stagingRoot) {
      throw new Error("Managed project stage is not an owned staging child");
    }
    return stage;
  }

  async #validatePublishedEntry(entry: ActiveManagedProjectCatalogEntry): Promise<void> {
    if (entry.directoryName !== entry.id) throw new Error(`Managed catalog entry has an invalid directory name: ${entry.id}`);
    const projectDirectory = join(this.config.projectsRoot, entry.id);
    try {
      await readManagedProjectTree(projectDirectory, this.config);
    } catch (error) {
      const cause = error instanceof Error ? error.cause ?? error : error;
      if (errorCode(cause) === "ENOENT") {
        const path = (cause as NodeJS.ErrnoException).path;
        if (path === projectDirectory || path === join(projectDirectory, PROJECT_FILE)) {
          const part = path === projectDirectory ? "directory" : "file";
          throw new ManagedProjectContentError(entry.id, `Managed catalog entry is missing its project ${part}: ${entry.id}`, cause);
        }
      } else if (error instanceof ProjectPathError) {
        throw new ManagedProjectContentError(entry.id, error.message, error.cause);
      }
      throw error;
    }
  }

  #record(entry: ActiveManagedProjectCatalogEntry): ManagedProjectRecord {
    const projectDirectory = join(this.config.projectsRoot, entry.id);
    return { id: entry.id, name: entry.name, projectDirectory, projectPath: join(projectDirectory, PROJECT_FILE), lifecycleRevision: entry.lifecycleRevision };
  }

  #intentPath(id: string): string { return join(this.config.recoveryRoot, `${id}.json`); }

  async #writeIntent(intent: ManagedProjectRecoveryIntent): Promise<void> {
    const path = this.#intentPath(intent.id);
    const stage = join(this.config.recoveryRoot, `.${intent.id}.${this.#randomId()}.stage`);
    let handle: FileHandle | undefined;
    let ownsStage = false;
    try {
      handle = await open(
        stage,
        noFollowFlags(constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY),
        0o600,
      );
      ownsStage = true;
      await handle.writeFile(`${JSON.stringify(intent, null, 2)}\n`, "utf8");
      await handle.sync();
      await handle.close();
      handle = undefined;
      await this.#rename(stage, path);
      ownsStage = false;
      await syncDirectoryBestEffort(this.config.recoveryRoot);
    } catch (error) {
      await handle?.close().catch(() => undefined);
      if (ownsStage) await rm(stage, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async #removeIntent(id: string): Promise<void> {
    await rm(this.#intentPath(id), { force: true });
    await syncDirectoryBestEffort(this.config.recoveryRoot);
  }

  async #cleanupStages(): Promise<void> {
    const cutoff = this.#now().valueOf() - this.config.stagingTtlMs;
    for (const name of await readdir(this.config.stagingRoot)) {
      if (!STAGE_TOKEN_PATTERN.test(name)) continue;
      const path = join(this.config.stagingRoot, name);
      const info = await lstat(path);
      if (info.isDirectory() && !info.isSymbolicLink() && info.mtimeMs < cutoff) {
        await rm(path, { recursive: true, force: true });
      }
    }
  }
}
