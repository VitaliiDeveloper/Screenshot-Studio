// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import {
  diffProjectData,
  ProjectMigrationRequiredError,
  type ProjectDataChange,
  type ProjectMigration,
  type ProjectMigrationPlan,
} from "@screenshot-studio/core/model";
import {
  ProjectRevisionConflictError,
  readMigratableProjectSnapshot,
  resolveExistingProjectPath,
  serializeProject,
  withProjectMutation,
  writeProjectConditionalAtomic,
  type MigratableProjectSnapshot,
  type ProjectFileDependencies,
  type ProjectLockOptions,
} from "@screenshot-studio/core/storage";
import { reconcileCaptureImport } from "./capture-import-recovery.js";

export interface ProjectMigrationOptions {
  /** Plan and diff without the lock and without writing. */
  dryRun?: boolean;
  /** The revision the person reviewed; a different file on disk fails with a revision conflict. */
  expectedRevision?: string;
  migrations?: readonly ProjectMigration[];
  lockOptions?: ProjectLockOptions;
  fileDependencies?: ProjectFileDependencies;
}

export interface ProjectMigrationResult {
  projectPath: string;
  /** Null when the file is already at the current schema version. */
  plan: ProjectMigrationPlan | null;
  /** Field-level changes from the file on disk to the document the migration writes. */
  changes: ProjectDataChange[];
  written: boolean;
  /** The revision on disk once the call returns. */
  revision: string;
}

async function planMigration(
  projectPath: string,
  options: ProjectMigrationOptions,
): Promise<{ snapshot: MigratableProjectSnapshot; changes: ProjectDataChange[] }> {
  const snapshot = await readMigratableProjectSnapshot(projectPath, {
    ...options.fileDependencies,
    migrations: options.migrations,
  });
  if (options.expectedRevision !== undefined && options.expectedRevision !== snapshot.revision) {
    throw new ProjectRevisionConflictError(options.expectedRevision, snapshot.revision);
  }
  const written = snapshot.migration ? JSON.parse(serializeProject(snapshot.project)) as unknown : snapshot.source;
  return { snapshot, changes: diffProjectData(snapshot.source, written) };
}

async function reconcileBeforeMigration(projectPath: string): Promise<void> {
  try {
    await reconcileCaptureImport(projectPath);
  } catch (error) {
    if (!(error instanceof ProjectMigrationRequiredError)) throw error;
    throw new Error(
      "An interrupted capture import into this project needs recovery, which reads the project at its "
      + "current schema version. Finish it with the Screenshot Studio version that started the import, "
      + "then migrate.",
      { cause: error },
    );
  }
}

/**
 * The one migration transaction for `screenshots migrate` and the editor's update dialog: under the
 * project mutation lock it reads the file, migrates it in memory, and replaces it with the conditional
 * atomic writer only when it is older than the current schema. A current file keeps its bytes.
 */
export async function migrateProjectFile(
  projectPath: string,
  options: ProjectMigrationOptions = {},
): Promise<ProjectMigrationResult> {
  const canonicalPath = await resolveExistingProjectPath(projectPath);
  if (options.dryRun) {
    const { snapshot, changes } = await planMigration(canonicalPath, options);
    return { projectPath: canonicalPath, plan: snapshot.migration, changes, written: false, revision: snapshot.revision };
  }
  return withProjectMutation(canonicalPath, async () => {
    await reconcileBeforeMigration(canonicalPath);
    const { snapshot, changes } = await planMigration(canonicalPath, options);
    if (!snapshot.migration) {
      return { projectPath: canonicalPath, plan: null, changes, written: false, revision: snapshot.revision };
    }
    const persisted = await writeProjectConditionalAtomic(
      canonicalPath,
      snapshot.project,
      snapshot,
      options.fileDependencies,
    );
    return {
      projectPath: canonicalPath,
      plan: snapshot.migration,
      changes,
      written: true,
      revision: persisted.revision,
    };
  }, options.lockOptions);
}
