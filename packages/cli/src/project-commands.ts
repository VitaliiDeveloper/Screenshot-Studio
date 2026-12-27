// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { ProjectLockOptions } from "@screenshot-studio/core/storage";
import { rejectExtraArguments } from "./command-flags.js";
import { updateProjectFile } from "./project-io.js";

export const PROJECT_USAGE = 'Usage: screenshots project rename "New name" [--project <file-or-folder>]';

export async function runProjectCommand(
  projectPath: string,
  args: string[],
  lockOptions: ProjectLockOptions = {},
): Promise<string> {
  rejectExtraArguments(args, 2);
  const [command, requestedName] = args;
  const name = requestedName?.trim();
  if (command !== "rename" || !name) throw new Error(PROJECT_USAGE);
  await updateProjectFile(projectPath, (project) => ({
    project: project.meta.name === name ? project : { ...project, meta: { ...project.meta, name } },
    value: undefined,
  }), lockOptions);
  return `Renamed project to "${name}"`;
}
