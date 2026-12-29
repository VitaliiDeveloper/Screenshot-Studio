// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { createHash, randomUUID } from "node:crypto";
import { lstat, readlink, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, sep } from "node:path";
import { ProjectValidationError } from "@screenshot-studio/core/model";
import {
  ProjectPathError,
  ProjectSnapshotValidationError,
  errorCode,
  readMigratableProjectSnapshot,
  resolveExistingProjectPath,
} from "@screenshot-studio/core/storage";
import {
  ManagedProjectContentError,
  ManagedProjectNotFoundError,
  ManagedProjectRepository,
  type ManagedProjectRecord,
} from "@web/lib/managed-projects/managed-project-repository.server.js";
import { ManagedProjectLifecycleChangedError } from "@web/lib/managed-projects/managed-project-mutation-guard.server.js";
import { resolveManagedProjectStorageConfig } from "@web/lib/managed-projects/managed-project-config.server.js";
import { jsonError } from "@web/lib/api-error-response.server.js";
import { resolveConfiguredProjectPath } from "./project-path.js";
import type { ActiveProjectDescriptor } from "@web/lib/clients/project-session.js";
import { MANAGED_PROJECT_ID_PATTERN } from "@web/lib/project-ids.js";

export const PROJECT_SESSION_COOKIE = "screenshot_studio_project_session";
export const MANAGED_PROJECT_RECOVERY_COOKIE = "screenshot_studio_managed_project";

const MAX_PROJECT_SESSIONS = 30;

const LOCAL_CAPABILITIES = {
  writeInPlace: true,
  revealLocation: true,
  watchExternalChanges: true,
  nativePicker: false,
  projectLocalResources: true,
  exportProjectArchive: false,
  deleteProjectPermanently: false,
} as const;

export interface ProjectSession {
  descriptor: ActiveProjectDescriptor;
  projectId: string;
  projectPath: string;
}

export interface OpenedProjectSource {
  name: string;
  projectId: string;
  projectPath: string;
  displayLocation?: string;
  lifecycleRevision?: number;
  capabilities: ActiveProjectDescriptor["capabilities"];
}

export type LocalProjectSession = ProjectSession;
export type OpenedLocalProjectSource = OpenedProjectSource;

export interface ProjectSourceAdapter<TRequest, TOpenedSource> {
  readonly kind: string;
  open(request: TRequest): Promise<TOpenedSource>;
}

function localProjectId(projectPath: string): string {
  return createHash("sha256").update(projectPath).digest("hex");
}

function missingEntry(error: unknown) {
  if (errorCode(error) === "ENOENT") return null;
  throw error;
}

async function missingAliasId(path: string): Promise<string | undefined> {
  const suffix: string[] = [];
  let current = path;
  while (dirname(current) !== current) {
    const name = basename(current);
    // A missing component before ".." cannot be traversed to identify another project.
    if (name === ".." || name === ".") return;
    suffix.push(name);
    current = dirname(current);
    const parent = await realpath(current).catch(missingEntry);
    if (parent) return localProjectId(join(parent, ...suffix.reverse()));
  }
}

async function configuredAliasTarget(path: string) {
  // Windows can refuse to follow a file symlink once its target becomes a directory.
  const visited = new Set<string>();
  let current = path;
  while (visited.size < 40 && !visited.has(current)) {
    visited.add(current);
    const link = await readlink(current);
    // Let the filesystem resolve ".." after checking the preceding component.
    current = isAbsolute(link) ? link : `${dirname(current)}${sep}${link}`;
    const entry = await lstat(current).catch(missingEntry);
    if (entry?.isSymbolicLink()) continue;
    const projectId = entry ? localProjectId(await realpath(current)) : await missingAliasId(current);
    return { projectId, directory: entry?.isDirectory(), missing: !entry };
  }
}

class ConfiguredProjectPathError extends ProjectPathError {
  override name = "ConfiguredProjectPathError";

  constructor(error: ProjectPathError, readonly projectId?: string) {
    super(error.message, { cause: error.cause });
  }
}

export class LocalFileProjectSourceAdapter implements ProjectSourceAdapter<
  string,
  OpenedProjectSource
> {
  readonly kind = "local-file";

  async open(requestedPath: string): Promise<OpenedProjectSource> {
    const projectPath = await resolveExistingProjectPath(requestedPath);
    // An older schema version still opens: Workspace then asks before the file is migrated.
    const snapshot = await readMigratableProjectSnapshot(projectPath);
    return {
      name: snapshot.project.meta.name,
      projectId: localProjectId(projectPath),
      projectPath,
      displayLocation: projectPath,
      capabilities: LOCAL_CAPABILITIES,
    };
  }
}

const MANAGED_CAPABILITIES = {
  writeInPlace: true,
  revealLocation: false,
  watchExternalChanges: false,
  nativePicker: false,
  projectLocalResources: true,
  exportProjectArchive: true,
  deleteProjectPermanently: true,
} as const;

export class ManagedProjectSourceAdapter implements ProjectSourceAdapter<string, OpenedProjectSource> {
  readonly kind = "managed-project";

  constructor(private readonly repository = new ManagedProjectRepository(resolveManagedProjectStorageConfig())) {}

  async open(projectId: string): Promise<OpenedProjectSource> {
    const project = await this.repository.open(projectId);
    return {
      name: project.name,
      projectId: project.id,
      projectPath: project.projectPath,
      lifecycleRevision: project.lifecycleRevision,
      capabilities: MANAGED_CAPABILITIES,
    };
  }
}

export interface ProjectSessionRegistryDependencies {
  createSessionId?: () => string;
  localSource?: ProjectSourceAdapter<string, OpenedProjectSource>;
  managedSource?: ProjectSourceAdapter<string, OpenedProjectSource>;
}

export class ProjectSessionRegistry {
  #configured?: { path: string; projectId: string };
  readonly #byId = new Map<string, ProjectSession>();
  readonly #bySourceKey = new Map<string, ProjectSession>();
  readonly #reservedSessionIds = new Set<string>();
  readonly #pendingRecoveries = new Set<{
    projectId: string;
    sessionId: string | null;
    controller: AbortController;
  }>();
  readonly #createSessionId: () => string;
  readonly #localSource: ProjectSourceAdapter<string, OpenedProjectSource>;
  readonly #managedSource: ProjectSourceAdapter<string, OpenedProjectSource>;

  constructor(dependencies: ProjectSessionRegistryDependencies = {}) {
    this.#createSessionId = dependencies.createSessionId ?? randomUUID;
    this.#localSource = dependencies.localSource ?? new LocalFileProjectSourceAdapter();
    this.#managedSource = dependencies.managedSource ?? new ManagedProjectSourceAdapter();
  }

  async openLocal(requestedPath: string): Promise<ProjectSession> {
    return this.#open(this.#localSource, requestedPath);
  }

  async openConfigured(path: string): Promise<ProjectSession> {
    try {
      const session = await this.openLocal(path);
      this.#configured = { path, projectId: session.projectId };
      return session;
    } catch (error) {
      if (!(error instanceof ProjectPathError)) throw error;
      const target = await realpath(path).catch(() => null);
      if (target) throw new ConfiguredProjectPathError(error, localProjectId(target));
      const boundId = this.#configured?.path === path ? this.#configured.projectId : undefined;
      const alias = await configuredAliasTarget(path).catch(() => undefined);
      // Only a previously opened alias can distinguish a missing target from a broken link at startup.
      if (alias && (!alias.missing || boundId)) {
        const reason = alias.directory
          ? new ProjectPathError("Project path points to a directory instead of a file")
          : error;
        throw new ConfiguredProjectPathError(reason, alias.projectId);
      }
      if (boundId) throw new ConfiguredProjectPathError(error, boundId);
      const parent = await realpath(dirname(path)).catch(() => null);
      throw new ConfiguredProjectPathError(error, parent ? localProjectId(join(parent, basename(path))) : undefined);
    }
  }

  async openManaged(projectId: string, signal?: AbortSignal): Promise<ProjectSession> {
    return this.#open(this.#managedSource, projectId, signal);
  }

  beginRecovery(projectId: string, sessionId: string | null) {
    const recovery = { projectId, sessionId, controller: new AbortController() };
    this.#pendingRecoveries.add(recovery);
    return {
      signal: recovery.controller.signal,
      finish: () => this.#pendingRecoveries.delete(recovery),
    };
  }

  cancelRecovery(projectId: string, sessionId?: string | null): void {
    for (const recovery of this.#pendingRecoveries) {
      if (recovery.projectId === projectId && (sessionId === undefined || recovery.sessionId === sessionId)) {
        recovery.controller.abort(new ManagedProjectLifecycleChangedError());
      }
    }
  }

  reserveSessionId(): string {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const sessionId = this.#createSessionId();
      if (this.#byId.has(sessionId) || this.#reservedSessionIds.has(sessionId)) continue;
      this.#reservedSessionIds.add(sessionId);
      return sessionId;
    }
    throw new Error("Unable to allocate a unique project session id");
  }

  releaseReservedSessionId(sessionId: string): void {
    this.#reservedSessionIds.delete(sessionId);
  }

  openManagedRecord(record: ManagedProjectRecord, reservedSessionId?: string): ProjectSession {
    return this.#register("managed-project", {
      name: record.name,
      projectId: record.id,
      projectPath: record.projectPath,
      lifecycleRevision: record.lifecycleRevision,
      capabilities: MANAGED_CAPABILITIES,
    }, reservedSessionId);
  }

  async #open(
    source: ProjectSourceAdapter<string, OpenedProjectSource>,
    request: string,
    signal?: AbortSignal,
  ): Promise<ProjectSession> {
    const opened = await source.open(request);
    signal?.throwIfAborted();
    return this.#register(source.kind, opened);
  }

  #register(
    sourceKind: string,
    opened: OpenedProjectSource,
    reservedSessionId?: string,
  ): ProjectSession {
    const sourceKey = `${sourceKind}:${opened.projectId}`;
    const existing = this.#bySourceKey.get(sourceKey);
    if (existing) {
      if (reservedSessionId) this.releaseReservedSessionId(reservedSessionId);
      existing.descriptor.name = opened.name;
      this.#touch(existing);
      return existing;
    }
    const sessionId = reservedSessionId ?? this.reserveSessionId();
    if (!this.#reservedSessionIds.delete(sessionId)) {
      throw new Error("Project session id was not reserved by this registry");
    }
    const session: ProjectSession = {
      descriptor: {
        sessionId,
        name: opened.name,
        sourceKind,
        ...(opened.displayLocation === undefined ? {} : { displayLocation: opened.displayLocation }),
        ...(opened.lifecycleRevision === undefined ? {} : { lifecycleRevision: opened.lifecycleRevision }),
        capabilities: opened.capabilities,
      },
      projectId: opened.projectId,
      projectPath: opened.projectPath,
    };
    this.#byId.set(sessionId, session);
    this.#bySourceKey.set(sourceKey, session);
    this.#evictLeastRecentlyUsed();
    return session;
  }

  get(sessionId: string): ProjectSession | undefined {
    const session = this.#byId.get(sessionId);
    if (session) this.#touch(session);
    return session;
  }

  peek(sessionId: string): ProjectSession | undefined {
    return this.#byId.get(sessionId);
  }

  peekManaged(projectId: string): ProjectSession | undefined {
    return this.#bySourceKey.get(`managed-project:${projectId}`);
  }

  async revalidateManagedSession(session: ProjectSession, touch = true): Promise<ProjectSession> {
    if (session.descriptor.sourceKind !== "managed-project") return session;
    const assertCurrent = () => {
      if (this.peek(session.descriptor.sessionId) !== session) throw new ManagedProjectLifecycleChangedError();
    };
    let opened: OpenedProjectSource;
    try {
      opened = await this.#managedSource.open(session.projectId);
      if (opened.projectId !== session.projectId) throw new Error("Managed project identity changed");
    } catch (error) {
      assertCurrent();
      if (!isStorageLockTimeout(error) && !isInvalidSnapshot(error) && !isManagedContentError(error)) {
        this.invalidateManagedProject(session.projectId);
      }
      throw error;
    }
    assertCurrent();
    session.projectPath = opened.projectPath;
    session.descriptor.name = opened.name;
    session.descriptor.lifecycleRevision = opened.lifecycleRevision;
    session.descriptor.capabilities = opened.capabilities;
    if (touch) this.#touch(session);
    return session;
  }

  close(sessionId: string, projectId: string): boolean {
    const session = this.#byId.get(sessionId);
    if (!session || session.projectId !== projectId) return false;
    if (session.descriptor.sourceKind === "managed-project") this.cancelRecovery(projectId);
    this.#byId.delete(sessionId);
    this.#bySourceKey.delete(`${session.descriptor.sourceKind}:${session.projectId}`);
    return true;
  }

  invalidateManagedProject(projectId: string): number {
    this.cancelRecovery(projectId);
    let removed = 0;
    for (const [sessionId, session] of this.#byId) {
      if (session.descriptor.sourceKind !== "managed-project" || session.projectId !== projectId) continue;
      this.#byId.delete(sessionId);
      this.#bySourceKey.delete(`managed-project:${projectId}`);
      removed += 1;
    }
    return removed;
  }

  #touch(session: ProjectSession): void {
    this.#byId.delete(session.descriptor.sessionId);
    this.#byId.set(session.descriptor.sessionId, session);
    const sourceKey = `${session.descriptor.sourceKind}:${session.projectId}`;
    this.#bySourceKey.delete(sourceKey);
    this.#bySourceKey.set(sourceKey, session);
  }

  #evictLeastRecentlyUsed(): void {
    if (this.#byId.size <= MAX_PROJECT_SESSIONS) return;
    const leastRecentlyUsed = this.#byId.values().next().value;
    if (!leastRecentlyUsed) return;
    this.#byId.delete(leastRecentlyUsed.descriptor.sessionId);
    this.#bySourceKey.delete(`${leastRecentlyUsed.descriptor.sourceKind}:${leastRecentlyUsed.projectId}`);
  }
}

export class NoActiveProjectError extends Error {
  constructor() {
    super("No active project is selected");
  }
}

function isManagedProjectNotFoundError(error: unknown): boolean {
  return error instanceof ManagedProjectNotFoundError
    || (error instanceof Error && error.name === "ManagedProjectNotFoundError");
}

function isInvalidSnapshot(error: unknown): error is ProjectSnapshotValidationError {
  return error instanceof ProjectSnapshotValidationError
    || (error instanceof Error && error.name === "ProjectSnapshotValidationError");
}

function isManagedContentError(error: unknown): error is ManagedProjectContentError {
  return error instanceof ManagedProjectContentError
    || (error instanceof Error && error.name === "ManagedProjectContentError");
}

function isConfiguredPathError(error: unknown): error is ConfiguredProjectPathError {
  return error instanceof ConfiguredProjectPathError
    || (error instanceof Error && error.name === "ConfiguredProjectPathError");
}

class ManagedProjectRecoveryError extends Error {
  constructor(cause: unknown, readonly projectId: string) {
    super("Unable to reopen the managed project", { cause });
    this.name = "ManagedProjectRecoveryError";
  }
}

const PROJECT_SESSION_REGISTRY_GLOBAL_KEY = Symbol.for(
  "screenshot-studio.project-session-registry",
);

function sharedProjectSessionRegistry(): ProjectSessionRegistry {
  const serverGlobal = globalThis as typeof globalThis & { [key: symbol]: unknown };
  const existing = serverGlobal[PROJECT_SESSION_REGISTRY_GLOBAL_KEY] as
    | ProjectSessionRegistry
    | undefined;
  if (existing) return existing;
  const registry = new ProjectSessionRegistry();
  serverGlobal[PROJECT_SESSION_REGISTRY_GLOBAL_KEY] = registry;
  return registry;
}

// Next development recompiles route modules independently; keep the opaque registry alive across
// those evaluations without turning any one project path into process-global current state.
export const projectSessionRegistry = sharedProjectSessionRegistry();

function cookieValueFromRequest(
  request: Pick<Request, "headers"> | undefined,
  cookieName: string,
): string | null {
  const cookie = request?.headers.get("cookie");
  if (!cookie) return null;
  for (const part of cookie.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name !== cookieName) continue;
    try {
      return decodeURIComponent(value.join("="));
    } catch {
      return null;
    }
  }
  return null;
}

function requestHasCookie(
  request: Pick<Request, "headers"> | undefined,
  cookieName: string,
): boolean {
  const cookie = request?.headers.get("cookie");
  if (!cookie) return false;
  return cookie.split(";").some((part) => part.trim().split("=", 1)[0] === cookieName);
}

export function sessionIdFromRequest(request?: Pick<Request, "headers">): string | null {
  return cookieValueFromRequest(request, PROJECT_SESSION_COOKIE);
}

export function managedProjectIdFromRequest(request?: Pick<Request, "headers">): string | null {
  const projectId = cookieValueFromRequest(request, MANAGED_PROJECT_RECOVERY_COOKIE);
  return projectId && MANAGED_PROJECT_ID_PATTERN.test(projectId) ? projectId : null;
}

export function hasManagedProjectRecoveryCookie(
  request?: Pick<Request, "headers">,
): boolean {
  return requestHasCookie(request, MANAGED_PROJECT_RECOVERY_COOKIE);
}

export interface ActiveProjectResolverDependencies {
  registry?: ProjectSessionRegistry;
  configuredPath?: () => string | null;
}

export async function resolveActiveProjectSession(
  request?: Pick<Request, "headers">,
  dependencies: ActiveProjectResolverDependencies = {},
  recoverySignal?: AbortSignal,
): Promise<LocalProjectSession> {
  const registry = dependencies.registry ?? projectSessionRegistry;
  const sessionId = sessionIdFromRequest(request);
  const selected = sessionId ? registry.get(sessionId) : undefined;
  if (selected) {
    if (selected.descriptor.sourceKind !== "managed-project") return selected;
    try {
      return await registry.revalidateManagedSession(selected);
    } catch (error) {
      if (isManagedProjectNotFoundError(error)) throw new NoActiveProjectError();
      throw new ManagedProjectRecoveryError(error, selected.projectId);
    }
  }
  const managedProjectId = managedProjectIdFromRequest(request);
  if (managedProjectId) {
    try {
      return await registry.openManaged(managedProjectId, recoverySignal);
    } catch (error) {
      recoverySignal?.throwIfAborted();
      if (!isManagedProjectNotFoundError(error)) {
        throw new ManagedProjectRecoveryError(error, managedProjectId);
      }
      // A missing project makes the recovery hint stale; configured local startup may proceed.
    }
  }
  const configured = (dependencies.configuredPath ?? resolveConfiguredProjectPath)();
  if (configured) return registry.openConfigured(configured);
  throw new NoActiveProjectError();
}

function isStorageLockTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === "StorageLockTimeoutError";
}

/**
 * The answer every project route gives to a changed lifecycle or a busy lock. It matches by name
 * because the shared registry can hold a source whose errors come from another route bundle's copy.
 */
export function projectLockErrorResponse(error: unknown): Response | undefined {
  if (!(error instanceof Error)) return undefined;
  if (error.name === "ManagedProjectLifecycleChangedError") {
    return jsonError(409, "This project changed or was deleted elsewhere; reload it before continuing", "lifecycle-changed");
  }
  if (isStorageLockTimeout(error)) {
    return jsonError(423, "The project is busy with another operation; try again in a moment", "project-busy");
  }
  return undefined;
}

async function answeringLockErrors(operation: () => Promise<Response>): Promise<Response> {
  try {
    return await operation();
  } catch (error) {
    const response = projectLockErrorResponse(error);
    if (response) return response;
    throw error;
  }
}

function invalidProjectSnapshot(error: unknown) {
  const snapshot = error instanceof ManagedProjectRecoveryError ? error.cause : error;
  if (!isInvalidSnapshot(snapshot)) return;
  if (error instanceof ManagedProjectRecoveryError) {
    // Repository startup can also validate a different project's outstanding publication.
    if (basename(dirname(snapshot.projectPath)) !== error.projectId) return;
    return { projectId: error.projectId, revision: snapshot.revision };
  }
  return { projectId: localProjectId(snapshot.projectPath), revision: snapshot.revision };
}

export function projectSessionErrorResponse(error: unknown): Response {
  const lockError = projectLockErrorResponse(error instanceof ManagedProjectRecoveryError ? error.cause : error);
  if (lockError) return lockError;
  const status = error instanceof NoActiveProjectError ? 409
    : error instanceof ProjectValidationError || invalidProjectSnapshot(error) ? 422
      : error instanceof ProjectPathError || isConfiguredPathError(error) ? 400
        : 500;
  return Response.json(
    { error: error instanceof Error ? error.message : String(error) },
    { status },
  );
}

export async function withActiveProjectSession(
  request: Pick<Request, "headers"> | undefined,
  operation: (session: ProjectSession) => Promise<Response>,
  dependencies: ActiveProjectResolverDependencies & {
    onInvalidSnapshot?: (projectId: string, revision: string, error: Error) => Response | undefined;
    onProjectPathError?: (error: Error, projectId?: string) => Response;
  } = {},
): Promise<Response> {
  let session: ProjectSession;
  try {
    session = await resolveActiveProjectSession(request, dependencies);
  } catch (error) {
    const invalid = invalidProjectSnapshot(error);
    const snapshotError = error instanceof ManagedProjectRecoveryError ? error.cause : error;
    if (invalid && isInvalidSnapshot(snapshotError)) {
      const response = dependencies.onInvalidSnapshot?.(invalid.projectId, invalid.revision, snapshotError);
      if (response) return response;
    }
    if (error instanceof ManagedProjectRecoveryError && isManagedContentError(snapshotError)
      && snapshotError.projectId === error.projectId && dependencies.onProjectPathError) {
      return dependencies.onProjectPathError(snapshotError, error.projectId);
    }
    if (isConfiguredPathError(error) && dependencies.onProjectPathError) {
      return dependencies.onProjectPathError(error, error.projectId);
    }
    return projectSessionErrorResponse(error);
  }
  return answeringLockErrors(() => operation(session));
}

export async function withExistingProjectSessionReadOnly(
  request: Pick<Request, "headers"> | undefined,
  operation: (session: ProjectSession) => Promise<Response>,
  dependencies: ActiveProjectResolverDependencies = {},
): Promise<Response> {
  const registry = dependencies.registry ?? projectSessionRegistry;
  const sessionId = sessionIdFromRequest(request);
  const session = sessionId ? registry.peek(sessionId) : undefined;
  if (!session) return projectSessionErrorResponse(new NoActiveProjectError());
  if (session.descriptor.sourceKind !== "managed-project") return answeringLockErrors(() => operation(session));
  try {
    const revalidated = await registry.revalidateManagedSession(session, false);
    return answeringLockErrors(() => operation(revalidated));
  } catch (error) {
    return projectSessionErrorResponse(
      isManagedProjectNotFoundError(error) ? new NoActiveProjectError() : new ManagedProjectRecoveryError(error, session.projectId),
    );
  }
}
