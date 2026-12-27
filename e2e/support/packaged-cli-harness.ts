// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { execFile as execFileCallback, type spawn } from "node:child_process";
import { createServer } from "node:net";
import { chmod, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { workspaceSharpRuntimePackages } from "../../scripts/packed-sharp-runtime.mjs";
import { pnpmCommand } from "../../scripts/pnpm-command.mjs";

const execFile = promisify(execFileCallback);
export const repoRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
export const stagedPackage = join(repoRoot, "packages", "cli", "package");
export const stagedEditorPackage = join(repoRoot, "packages", "editor", "package");

export async function run(
  command: string,
  args: string[],
  cwd: string,
  timeout = 180_000,
  env: NodeJS.ProcessEnv = {},
) {
  let executable = command;
  let executableArgs = args;
  if (command === "pnpm") {
    [executable, executableArgs] = pnpmCommand(args);
  } else if (process.platform === "win32" && command.endsWith(".cmd")) {
    executable = process.env.ComSpec ?? "cmd.exe";
    executableArgs = ["/d", "/s", "/c", command, ...args];
  }

  try {
    return await execFile(executable, executableArgs, {
      cwd,
      timeout,
      maxBuffer: 10 * 1024 * 1024,
      env: {
        ...process.env,
        INIT_CWD: cwd,
        PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1",
        ...env,
      },
    });
  } catch (error) {
    const failure = error as Error & { stdout?: string; stderr?: string };
    throw new Error(
      `${failure.message}\n${failure.stdout ?? ""}\n${failure.stderr ?? ""}`.trim(),
      { cause: error },
    );
  }
}

export async function renderHostDirectories(): Promise<string[]> {
  return (await readdir(tmpdir(), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("screenshot-studio-web-"))
    .map((entry) => entry.name)
    .sort();
}

/** The packed CLI installed into a scratch consumer, plus what the pack reported. */
interface PackedCliConsumer {
  consumer: string;
  projectDirectory: string;
  bin: string;
  packedFiles: string[];
  packedBytes: number;
  packedName: string;
  editorTarball: string;
  editorPackedFiles: string[];
  store: string;
  sharpRuntimePackageNames: string[];
}

/**
 * Packs the staged CLI and editor packages into `directory` and installs only the CLI (with its
 * sharp runtime) into a fresh consumer there. Run `pnpm build:cli-package` first.
 */
export async function installPackedCli(directory: string): Promise<PackedCliConsumer> {
  const consumer = join(directory, "consumer");
  const projectDirectory = join(directory, "project");
  await mkdir(consumer, { recursive: true });
  await writeFile(join(consumer, "package.json"), '{"name":"packaged-cli-smoke","private":true}\n');

  const packed = await run("pnpm", [
    "--dir",
    stagedPackage,
    "pack",
    "--json",
    "--pack-destination",
    directory,
  ], repoRoot);
  const details = JSON.parse(packed.stdout) as {
    filename: string;
    files: Array<{ path: string }>;
  };
  const packedFiles = details.files.map((file) => file.path);
  const packedBytes = (await stat(details.filename)).size;
  const packedName = basename(details.filename);

  const editorPacked = JSON.parse((await run("pnpm", [
    "--dir",
    stagedEditorPackage,
    "pack",
    "--json",
    "--pack-destination",
    directory,
  ], repoRoot)).stdout) as { filename: string; files: Array<{ path: string }> };
  const editorTarball = editorPacked.filename;
  const editorPackedFiles = editorPacked.files.map((file) => file.path);

  // The editor package is installed only by the last test: everything before it runs on the slim CLI.
  const store = (await run("pnpm", ["store", "path"], repoRoot)).stdout.trim();
  await run("pnpm", [
    "--store-dir",
    store,
    "add",
    details.filename,
    "--prefer-offline",
    "--ignore-scripts",
  ], consumer);
  const sharpRuntimePackages = await workspaceSharpRuntimePackages(repoRoot);
  const sharpRuntimePackageNames = sharpRuntimePackages.map((path) => basename(path));
  await run("pnpm", [
    "--store-dir",
    store,
    "add",
    ...sharpRuntimePackages,
    "--prefer-offline",
    "--ignore-scripts",
  ], consumer);

  const bin = process.platform === "win32"
    ? join(consumer, "node_modules", ".bin", "screenshots.cmd")
    : join(consumer, "node_modules", ".bin", "screenshots");
  if (process.platform !== "win32") await chmod(bin, 0o755);

  return {
    consumer,
    projectDirectory,
    bin,
    packedFiles,
    packedBytes,
    packedName,
    editorTarball,
    editorPackedFiles,
    store,
    sharpRuntimePackageNames,
  };
}

export async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolvePort(typeof address === "object" && address ? address.port : 0));
    });
  });
}

export async function stopProcessTree(child: ReturnType<typeof spawn>): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolveExit) => child.once("exit", () => resolveExit()));
  if (process.platform === "win32") {
    // Windows has no SIGINT for a child process; end the CLI and the editor host it started together.
    await execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"]).catch(() => undefined);
  } else {
    child.kill("SIGINT");
  }
  await exited;
}
