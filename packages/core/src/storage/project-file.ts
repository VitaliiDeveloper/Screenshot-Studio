// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { constants, type BigIntStats } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, rename, rm, type FileHandle } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  migrateProject,
  parseProjectJson,
  parseProjectJsonValue,
  Project,
  ProjectValidationError,
  PROJECT_MIGRATIONS,
  type Project as ProjectModel,
  type ProjectMigration,
  type ProjectMigrationPlan,
} from "@screenshot-studio/core/model";
import { syncDirectoryBestEffort, type DirectoryHandle } from "./directory-sync.js";
import { errorCode, errorText } from "./errors.js";
import { noFollowFlags } from "./open-flags.js";
import {
  ProjectPathError,
  createProjectCreationIntent,
  inspectProjectPublicationFile,
  isProjectCreationToken,
  projectCreationIntentPath,
  projectCreationStagePath,
  projectPublicationBindingMatches,
  projectPublicationFileMatches,
  recoverOwnedProjectStages,
  serializeProjectCreationIntent,
  type ProjectPublicationEvidence,
} from "./project-path.js";

export interface ProjectSnapshot {
  project: ProjectModel;
  revision: string;
}

export interface ProjectFileIdentity {
  device: bigint;
  inode: bigint;
}

export interface IdentifiedProjectSnapshot extends ProjectSnapshot {
  identity: ProjectFileIdentity;
}

export class ProjectSnapshotValidationError extends ProjectValidationError {
  override name = "ProjectSnapshotValidationError";

  constructor(error: ProjectValidationError, readonly projectPath: string, readonly revision: string) {
    super(error.message, error.issues);
  }
}

export class ProjectRevisionConflictError extends Error {
  override name = "ProjectRevisionConflictError";

  constructor(
    readonly expected: string,
    readonly actual: string,
  ) {
    super(`Project revision conflict: expected ${expected}, found ${actual}`);
  }
}

type WritableStageHandle = Pick<FileHandle, "writeFile" | "sync" | "stat" | "close">;
interface ReadableSnapshotHandle {
  stat(options: { bigint: true }): Promise<BigIntStats>;
  readFile(): Promise<Buffer>;
  close(): Promise<void>;
}

export interface ProjectFileDependencies {
  platform?: NodeJS.Platform;
  randomId?: () => string;
  openFile?: (path: string, flags: number, mode: number) => Promise<WritableStageHandle>;
  openSnapshot?: (path: string, flags: number) => Promise<ReadableSnapshotHandle>;
  openDirectory?: (path: string) => Promise<DirectoryHandle>;
  linkFile?: (source: string, destination: string) => Promise<void>;
  move?: (source: string, destination: string) => Promise<void>;
  remove?: (path: string) => Promise<void>;
  beforeSnapshotOpen?: (projectPath: string) => Promise<void>;
  beforeDestinationRevalidation?: (projectPath: string) => Promise<void>;
  beforeCreatePublication?: (projectPath: string) => Promise<void>;
}

function withCleanupError(primary: unknown, cleanup: unknown, action: string): AggregateError {
  return new AggregateError(
    [primary, cleanup],
    `${errorText(primary)}; ${action}: ${errorText(cleanup)}`,
    { cause: primary },
  );
}

export function projectRevision(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function serializeProject(project: ProjectModel): string {
  return `${JSON.stringify(project, null, 2)}\n`;
}

function projectOpenError(projectPath: string, error: unknown): ProjectPathError {
  if (errorCode(error) === "ELOOP" || errorCode(error) === "EMLINK") {
    return new ProjectPathError(
      `Project path became a symbolic link before its no-follow snapshot was opened: ${projectPath}`,
      { cause: error },
    );
  }
  return new ProjectPathError(
    `Unable to open project path for a safe snapshot ${projectPath}: ${errorText(error)}`,
    { cause: error },
  );
}

function sameFileIdentity(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

class ProjectSnapshotReplacedError extends ProjectPathError {}

async function assertNamedProjectBinding(projectPath: string, opened: BigIntStats): Promise<void> {
  let named: BigIntStats;
  try {
    named = await lstat(projectPath, { bigint: true });
  } catch (error) {
    throw new ProjectPathError(
      `Project path changed before its snapshot was read: ${projectPath}`,
      { cause: error },
    );
  }
  if (!named.isFile() || !sameFileIdentity(named, opened)) {
    throw new ProjectPathError(
      `Project path changed or became a symbolic link before its snapshot was read: ${projectPath}`,
    );
  }
}

async function readIdentifiedProjectBytesOnce(
  projectPath: string,
  dependencies: ProjectFileDependencies,
): Promise<{ bytes: Buffer; revision: string; identity: ProjectFileIdentity }> {
  await dependencies.beforeSnapshotOpen?.(projectPath);
  const openSnapshot = dependencies.openSnapshot ?? ((path, flags) => open(path, flags));
  let handle: ReadableSnapshotHandle;
  try {
    handle = await openSnapshot(projectPath, noFollowFlags(constants.O_RDONLY));
  } catch (error) {
    throw projectOpenError(projectPath, error);
  }

  let primaryError: unknown;
  let hasPrimaryError = false;
  let result: { bytes: Buffer; revision: string; identity: ProjectFileIdentity } | undefined;
  try {
    let stats = await handle.stat({ bigint: true });
    if (!stats.isFile()) {
      throw new ProjectPathError(`Project path must be a regular file: ${projectPath}`);
    }
    await assertNamedProjectBinding(projectPath, stats);
    await recoverOwnedProjectStages(projectPath, { device: stats.dev, inode: stats.ino });
    stats = await handle.stat({ bigint: true });
    if (stats.nlink !== 1n) {
      throw new ProjectPathError(
        `Project file has ${stats.nlink} hard links and cannot have one mutation identity: ${projectPath}. `
        + "Copy it to a new file before opening it",
      );
    }
    await assertNamedProjectBinding(projectPath, stats);
    const bytes = await handle.readFile();
    result = {
      bytes,
      revision: projectRevision(bytes),
      identity: { device: stats.dev, inode: stats.ino },
    };
  } catch (error) {
    primaryError = error;
    hasPrimaryError = true;
    if (error instanceof ProjectPathError) {
      const opened = await handle.stat({ bigint: true }).catch(() => undefined);
      const named = await lstat(projectPath, { bigint: true }).catch(() => undefined);
      if (opened?.nlink === 0n && named?.isFile() && named.nlink === 1n) {
        // A cooperating atomic writer unlinked the old inode while we were opening it.
        primaryError = new ProjectSnapshotReplacedError(error.message, { cause: error });
      }
    }
  }

  try {
    await handle.close();
  } catch (closeError) {
    primaryError = hasPrimaryError
      ? withCleanupError(primaryError, closeError, "snapshot close failed")
      : closeError;
    hasPrimaryError = true;
  }

  if (hasPrimaryError) throw primaryError;
  return result!;
}

async function readIdentifiedProjectBytes(
  projectPath: string,
  dependencies: ProjectFileDependencies,
): Promise<{ bytes: Buffer; revision: string; identity: ProjectFileIdentity }> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await readIdentifiedProjectBytesOnce(projectPath, dependencies);
    } catch (error) {
      if (!(error instanceof ProjectSnapshotReplacedError) || attempt >= 3) throw error;
    }
  }
}

export async function readIdentifiedProjectSnapshot(
  projectPath: string,
  dependencies: ProjectFileDependencies & { expectedRevision?: string } = {},
): Promise<IdentifiedProjectSnapshot> {
  const snapshot = await readIdentifiedProjectBytes(projectPath, dependencies);
  if (dependencies.expectedRevision !== undefined && dependencies.expectedRevision !== snapshot.revision) {
    throw new ProjectRevisionConflictError(dependencies.expectedRevision, snapshot.revision);
  }
  return {
    project: parseProjectJson(snapshot.bytes.toString("utf8")),
    revision: snapshot.revision,
    identity: snapshot.identity,
  };
}

export async function readProjectSnapshot(
  projectPath: string,
  dependencies: ProjectFileDependencies = {},
): Promise<ProjectSnapshot> {
  const { project, revision } = await readIdentifiedProjectSnapshot(projectPath, dependencies);
  return { project, revision };
}

export interface MigratableProjectSnapshot extends IdentifiedProjectSnapshot {
  /** The document exactly as parsed from disk. */
  source: unknown;
  /** The steps that `project` went through in memory; null when the file is already current. */
  migration: ProjectMigrationPlan | null;
}

/**
 * Like `readIdentifiedProjectSnapshot`, but an older schema version is migrated in memory instead of
 * rejected. Nothing is written: `revision` and `identity` still describe the bytes on disk, so only a
 * writer that the person confirmed persists `project` through `writeProjectConditionalAtomic`.
 */
export async function readMigratableProjectSnapshot(
  projectPath: string,
  options: ProjectFileDependencies & { migrations?: readonly ProjectMigration[] } = {},
): Promise<MigratableProjectSnapshot> {
  const snapshot = await readIdentifiedProjectBytes(projectPath, options);
  try {
    const source = parseProjectJsonValue(snapshot.bytes.toString("utf8"));
    const { project, plan } = migrateProject(source, options.migrations ?? PROJECT_MIGRATIONS);
    return {
      project,
      revision: snapshot.revision,
      identity: snapshot.identity,
      source,
      migration: plan,
    };
  } catch (error) {
    if (error instanceof ProjectValidationError) {
      throw new ProjectSnapshotValidationError(error, projectPath, snapshot.revision);
    }
    throw error;
  }
}

async function createOwnedStage(
  stagePath: string,
  bytes: string,
  openFile: NonNullable<ProjectFileDependencies["openFile"]>,
  remove: NonNullable<ProjectFileDependencies["remove"]>,
): Promise<ProjectFileIdentity> {
  let handle: WritableStageHandle | undefined;
  let identity: ProjectFileIdentity | undefined;
  let primaryError: unknown;
  let hasPrimaryError = false;
  try {
    const flags = noFollowFlags(constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL);
    handle = await openFile(stagePath, flags, 0o666);
    const stats = await handle.stat({ bigint: true });
    if (!stats.isFile() || stats.nlink !== 1n) {
      throw new ProjectPathError(`New project stage must be a single-link regular file: ${stagePath}`);
    }
    identity = { device: stats.dev, inode: stats.ino };
    await handle.writeFile(bytes, "utf8");
    await handle.sync();
  } catch (error) {
    primaryError = error;
    hasPrimaryError = true;
  }

  if (handle) {
    try {
      await handle.close();
    } catch (closeError) {
      primaryError = hasPrimaryError
        ? withCleanupError(primaryError, closeError, "stage close failed")
        : closeError;
      hasPrimaryError = true;
    }
  }

  if (hasPrimaryError) {
    if (handle) {
      try {
        const named = await lstat(stagePath, { bigint: true }).catch((error: unknown) => {
          if (errorCode(error) === "ENOENT") return undefined;
          throw error;
        });
        if (named) {
          if (!identity || !named.isFile() || named.nlink !== 1n
            || !projectIdentitiesMatch(identity, { device: named.dev, inode: named.ino })) {
            throw new ProjectPathError(`Unable to prove ownership of failed project stage: ${stagePath}`);
          }
          await remove(stagePath);
        }
      } catch (cleanupError) {
        throw withCleanupError(primaryError, cleanupError, "stage cleanup failed");
      }
    }
    throw primaryError;
  }
  return identity!;
}

function projectIdentitiesMatch(left: ProjectFileIdentity, right: ProjectFileIdentity): boolean {
  return left.device === right.device && left.inode === right.inode;
}

function projectWriteDependencies(dependencies: ProjectFileDependencies): {
  randomId: () => string;
  openFile: NonNullable<ProjectFileDependencies["openFile"]>;
  openDirectory: NonNullable<ProjectFileDependencies["openDirectory"]>;
  linkFile: NonNullable<ProjectFileDependencies["linkFile"]>;
  move: NonNullable<ProjectFileDependencies["move"]>;
  remove: NonNullable<ProjectFileDependencies["remove"]>;
} {
  return {
    randomId: dependencies.randomId ?? randomUUID,
    openFile: dependencies.openFile ?? ((path, flags, mode) => open(path, flags, mode)),
    openDirectory: dependencies.openDirectory ?? ((path) => open(path, constants.O_RDONLY)),
    linkFile: dependencies.linkFile ?? link,
    move: dependencies.move ?? rename,
    remove: dependencies.remove ?? ((path) => rm(path, { force: true })),
  };
}

function projectStagePath(projectPath: string, randomId: () => string): string {
  return join(dirname(projectPath), `.${basename(projectPath)}.${randomId()}.tmp`);
}

async function removeFailedStage(
  stagePath: string,
  remove: NonNullable<ProjectFileDependencies["remove"]>,
  primaryError: unknown,
  evidence?: ProjectPublicationEvidence,
): Promise<never> {
  try {
    if (evidence) {
      if (!(await removeTrackedPublicationFile(stagePath, evidence, remove, 1n))) {
        throw new ProjectPathError(`Failed project stage changed or remained visible: ${stagePath}`);
      }
    } else await remove(stagePath);
  } catch (cleanupError) {
    throw withCleanupError(primaryError, cleanupError, "stage cleanup failed");
  }
  throw primaryError;
}

function publicationEvidenceMatches(
  left: ProjectPublicationEvidence,
  right: ProjectPublicationEvidence,
): boolean {
  return left.revision === right.revision
    && left.identity.device === right.identity.device
    && left.identity.inode === right.identity.inode;
}

async function removeTrackedPublicationFile(
  path: string,
  evidence: ProjectPublicationEvidence,
  remove: NonNullable<ProjectFileDependencies["remove"]>,
  requiredLinks?: bigint,
): Promise<boolean> {
  if (!(await projectPublicationFileMatches(path, evidence, requiredLinks))) return false;
  // Node has no portable unlinkat-by-handle; keep this revalidation immediately adjacent to the
  // pathname removal and retain the final namespace window in the local-filesystem contract.
  await remove(path);
  try {
    await lstat(path);
    return false;
  } catch (error) {
    if (errorCode(error) === "ENOENT") return true;
    throw error;
  }
}

async function cleanupFailedCreation(
  stagePath: string,
  stageEvidence: ProjectPublicationEvidence,
  intentPath: string,
  intentEvidence: ProjectPublicationEvidence,
  remove: NonNullable<ProjectFileDependencies["remove"]>,
  primaryError: unknown,
): Promise<never> {
  let combinedError = primaryError;
  for (const [path, evidence, label] of [
    [intentPath, intentEvidence, "creation intent cleanup failed"],
    [stagePath, stageEvidence, "stage cleanup failed"],
  ] as const) {
    try {
      if (!(await removeTrackedPublicationFile(path, evidence, remove))) {
        throw new Error(`Tracked publication file changed or remained visible: ${path}`);
      }
    } catch (cleanupError) {
      combinedError = withCleanupError(combinedError, cleanupError, label);
    }
  }
  throw combinedError;
}

export async function writeProjectConditionalAtomic(
  projectPath: string,
  project: ProjectModel,
  expected: IdentifiedProjectSnapshot,
  dependencies: ProjectFileDependencies = {},
): Promise<ProjectSnapshot> {
  const validated = Project.parse(project);
  const bytes = serializeProject(validated);
  const directory = dirname(projectPath);
  await mkdir(directory, { recursive: true });
  const resolved = projectWriteDependencies(dependencies);
  const stagePath = projectStagePath(projectPath, resolved.randomId);

  const stageEvidence: ProjectPublicationEvidence = {
    identity: await createOwnedStage(stagePath, bytes, resolved.openFile, resolved.remove),
    revision: projectRevision(bytes),
    links: 1n,
  };
  try {
    await dependencies.beforeDestinationRevalidation?.(projectPath);
    for (let attempt = 0; ; attempt += 1) {
      if (!(await projectPublicationFileMatches(stagePath, stageEvidence, 1n))) {
        throw new ProjectPathError(`Owned project stage changed before publication: ${stagePath}`);
      }
      const current = await readIdentifiedProjectBytes(projectPath, {
        openSnapshot: dependencies.openSnapshot,
      });
      if (
        current.revision !== expected.revision
        || !projectIdentitiesMatch(current.identity, expected.identity)
      ) {
        throw new ProjectRevisionConflictError(expected.revision, current.revision);
      }
      if (!(await projectPublicationBindingMatches(stagePath, stageEvidence.identity, 1n))) {
        throw new ProjectPathError(`Owned project stage changed before publication: ${stagePath}`);
      }

      // Node has no directory-handle renameat/compare-exchange. Revalidate immediately before
      // each rename, including a retry after a transient Windows sharing violation.
      try {
        await resolved.move(stagePath, projectPath);
        break;
      } catch (error) {
        if (
          (dependencies.platform ?? process.platform) !== "win32"
          || !["EPERM", "EACCES", "EBUSY"].includes(errorCode(error) ?? "")
          || attempt >= 6
        ) throw error;
        await delay(10 * 2 ** attempt);
      }
    }
  } catch (error) {
    return removeFailedStage(stagePath, resolved.remove, error, stageEvidence);
  }

  await syncDirectoryBestEffort(directory, resolved.openDirectory);
  return { project: validated, revision: stageEvidence.revision };
}

export async function createProjectAtomic(
  projectPath: string,
  project: ProjectModel,
  dependencies: ProjectFileDependencies = {},
): Promise<ProjectSnapshot> {
  const validated = Project.parse(project);
  const bytes = serializeProject(validated);
  const directory = dirname(projectPath);
  await mkdir(directory, { recursive: true });
  const resolved = projectWriteDependencies(dependencies);
  const token = resolved.randomId();
  if (!isProjectCreationToken(token)) {
    throw new ProjectPathError(`Project creation requires a UUID-v4 publication token, received ${token}`);
  }
  const revision = projectRevision(bytes);
  const stagePath = projectCreationStagePath(projectPath, token);
  const intentPath = projectCreationIntentPath(projectPath, token);

  await createOwnedStage(stagePath, bytes, resolved.openFile, resolved.remove);
  let stageEvidence: ProjectPublicationEvidence;
  try {
    stageEvidence = await inspectProjectPublicationFile(stagePath);
    if (stageEvidence.links !== 1n || stageEvidence.revision !== revision) {
      throw new ProjectPathError(`Owned project stage changed before intent publication: ${stagePath}`);
    }
  } catch (error) {
    return removeFailedStage(stagePath, resolved.remove, error);
  }

  const intent = createProjectCreationIntent(projectPath, token, revision, stageEvidence.identity);
  const intentBytes = serializeProjectCreationIntent(intent);
  try {
    await createOwnedStage(intentPath, intentBytes, resolved.openFile, resolved.remove);
  } catch (error) {
    return removeFailedStage(stagePath, resolved.remove, error);
  }

  let intentEvidence: ProjectPublicationEvidence;
  try {
    intentEvidence = await inspectProjectPublicationFile(intentPath);
    if (intentEvidence.links !== 1n || intentEvidence.revision !== projectRevision(intentBytes)) {
      throw new ProjectPathError(`Project creation intent changed before publication: ${intentPath}`);
    }
    await syncDirectoryBestEffort(directory, resolved.openDirectory);
  } catch (error) {
    return removeFailedStage(stagePath, resolved.remove, error);
  }

  try {
    await dependencies.beforeCreatePublication?.(projectPath);
    const currentStage = await inspectProjectPublicationFile(stagePath);
    const currentIntent = await inspectProjectPublicationFile(intentPath);
    if (
      currentStage.links !== 1n
      || currentIntent.links !== 1n
      || !publicationEvidenceMatches(currentStage, stageEvidence)
      || !publicationEvidenceMatches(currentIntent, intentEvidence)
    ) {
      throw new ProjectPathError("Project creation stage or durable intent changed before publication");
    }
    await resolved.linkFile(stagePath, projectPath);
  } catch (error) {
    return cleanupFailedCreation(
      stagePath,
      stageEvidence,
      intentPath,
      intentEvidence,
      resolved.remove,
      error,
    );
  }

  const stageRemoved = await removeTrackedPublicationFile(
    stagePath,
    stageEvidence,
    resolved.remove,
  ).catch(() => false);
  if (stageRemoved) {
    await removeTrackedPublicationFile(intentPath, intentEvidence, resolved.remove).catch(() => false);
  }
  await syncDirectoryBestEffort(directory, resolved.openDirectory);
  return { project: validated, revision };
}

export async function writeProjectAtomic(
  projectPath: string,
  project: ProjectModel,
  dependencies: ProjectFileDependencies = {},
): Promise<ProjectSnapshot> {
  const validated = Project.parse(project);
  const bytes = serializeProject(validated);
  const directory = dirname(projectPath);
  await mkdir(directory, { recursive: true });

  const resolved = projectWriteDependencies(dependencies);
  const stagePath = projectStagePath(projectPath, resolved.randomId);

  await createOwnedStage(stagePath, bytes, resolved.openFile, resolved.remove);
  try {
    await resolved.move(stagePath, projectPath);
  } catch (error) {
    try {
      await resolved.remove(stagePath);
    } catch (cleanupError) {
      throw withCleanupError(error, cleanupError, "stage cleanup failed");
    }
    throw error;
  }

  await syncDirectoryBestEffort(directory, resolved.openDirectory);
  return { project: validated, revision: projectRevision(bytes) };
}
