// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdir, writeFile, access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseStoreSpecs, type StoreSpecs } from "@screenshot-studio/core/export";
import {
  createProjectScaffold,
  projectScaffoldFiles,
  recommendedDeviceForPlatform,
} from "@screenshot-studio/core/scaffold";
import { DEFAULT_PROJECT_FILENAME } from "./project-io.js";

/**
 * `screenshots init` — scaffold the project file, agent instructions, and standard directories.
 * The minimal project is valid immediately, while its project-local guide documents copy,
 * literal-layout, and translation workflows without adding persisted agent state.
 */

const STANDARD_ASSET_DIRS = [
  "assets/fonts",
  "assets/icons",
  "themes",
  "templates",
  "export",
];

const AGENT_GUIDE_FILE = "AGENTS.md";
const CLAUDE_GUIDE_FILE = "CLAUDE.md";
const CONTROL_FILES = [DEFAULT_PROJECT_FILENAME, AGENT_GUIDE_FILE, CLAUDE_GUIDE_FILE];
const CLAUDE_GUIDE = `# CLAUDE.md

Follow the project workflow and schema instructions in \`AGENTS.md\`.

@AGENTS.md
`;

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (error) {
    // Only a missing file is safe to scaffold over; any other failure must not read as absent.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function runInit(
  cwd: string,
  projectName: string | undefined,
  storeSpecs: StoreSpecs,
): Promise<void> {
  for (const filename of CONTROL_FILES) {
    const path = join(cwd, filename);
    if (await exists(path)) {
      throw new Error(`Refusing to overwrite existing ${path}`);
    }
  }

  const agentGuide = await readFile(new URL("./project-agent-guide.md", import.meta.url), "utf8");
  const device = recommendedDeviceForPlatform("apple", storeSpecs);
  const scaffoldFiles = projectScaffoldFiles(createProjectScaffold({
    name: projectName ?? "My App Screenshots",
    platform: "apple",
    device,
    layoutMode: "isolated",
    templateId: null,
  }, storeSpecs));
  const standardDirs = [`screenshots/apple/${device}/en`, ...STANDARD_ASSET_DIRS];
  await Promise.all(standardDirs.map((directory) => mkdir(join(cwd, directory), { recursive: true })));

  await Promise.all([
    ...scaffoldFiles.map((file) => writeFile(join(cwd, file.path), file.bytes, { flag: "wx" })),
    writeFile(join(cwd, AGENT_GUIDE_FILE), agentGuide, { encoding: "utf8", flag: "wx" }),
    writeFile(join(cwd, CLAUDE_GUIDE_FILE), CLAUDE_GUIDE, { encoding: "utf8", flag: "wx" }),
  ]);
}

export async function initProjectFolder(
  cwd: string,
  projectName: string | undefined,
  storeSpecsPath: string,
): Promise<void> {
  await runInit(cwd, projectName, parseStoreSpecs(JSON.parse(await readFile(storeSpecsPath, "utf8"))));
}
