// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { spawnSync } from "node:child_process";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { makeTempRoot, removeTempRoots } from "../packages/core/src/test-support/index.js";

// Runs the shipped `run:` script of action.yml's resolve step, the way the runner would.
const action = await readFile(new URL("../action.yml", import.meta.url), "utf8");
const resolveStep = action.split("    - id: resolve\n")[1]!.split("\n    - ")[0]!;
const script = resolveStep
  .split("      run: |\n")[1]!
  .split("\n")
  .map((line) => line.replace(/^ {8}/, ""))
  .join("\n");
const repoRoot = new URL("..", import.meta.url).pathname;

const root = await makeTempRoot("screenshot-studio-action-");
afterAll(removeTempRoots);

// The action runs on Linux; macOS lacks `realpath -m` and `sha256sum`, so stand in for them there.
async function toolPath(): Promise<string> {
  if (process.platform !== "darwin") return process.env.PATH ?? "";
  const bin = join(root, "bin");
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, "realpath"), '#!/bin/sh\n[ "$1" = -m ] && shift\nexec node -e \'console.log(require("path").resolve(process.argv[1]))\' "$1"\n');
  await writeFile(join(bin, "sha256sum"), "#!/bin/sh\nexec shasum -a 256\n");
  await chmod(join(bin, "realpath"), 0o755);
  await chmod(join(bin, "sha256sum"), 0o755);
  return [bin, process.env.PATH].join(delimiter);
}

async function job() {
  const dir = await makeTempRoot("screenshot-studio-job-");
  const workspace = join(dir, "workspace");
  await mkdir(join(workspace, "proj"), { recursive: true });
  await writeFile(join(workspace, "proj", "app-store-screenshots.json"), "{}");
  await mkdir(join(dir, "temp"));
  const path = await toolPath();
  return async function invoke(out?: string, baseline = "") {
    const githubOutput = join(dir, `output-${Math.random().toString(36).slice(2)}`);
    await writeFile(githubOutput, "");
    const result = spawnSync("bash", ["-eo", "pipefail", "-c", script], {
      cwd: workspace,
      encoding: "utf8",
      env: {
        PATH: path,
        HOME: dir,
        RUNNER_OS: "Linux",
        RUNNER_TEMP: join(dir, "temp"),
        GITHUB_OUTPUT: githubOutput,
        ACTION_PATH: repoRoot,
        INPUT_PROJECT: "proj",
        BASELINE: baseline,
        INPUT_PROFILE: "default",
        INPUT_FAIL_ON_WARNING: "false",
        INPUT_OUT: out ?? "screenshots-export",
      },
    });
    const outputs = Object.fromEntries(
      (await readFile(githubOutput, "utf8"))
        .split("\n")
        .filter(Boolean)
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    );
    return { status: result.status, stdout: result.stdout, outputs };
  };
}

describe.skipIf(process.platform === "win32")("action resolve step", () => {
  it("resolves the baseline and refuses missing projects or stale output for review", async () => {
    const invoke = await job();
    expect((await invoke("out", "missing")).status).toBe(1);
    expect((await invoke("proj", "proj")).status).toBe(1);
    const review = await invoke("out", "proj");
    expect(review.status).toBe(0);
    expect(review.outputs.baseline).toBe(review.outputs.project);
    expect((await invoke("another")).outputs.baseline).toBeUndefined();
  });

  it("rejects a second invocation that leaves out at the default", async () => {
    const invoke = await job();
    expect((await invoke()).status).toBe(0);
    const second = await invoke();
    expect(second.status).toBe(1);
    expect(second.stdout).toContain("::error::An earlier invocation");
  });

  it("rejects the same explicit out twice", async () => {
    const invoke = await job();
    expect((await invoke("out")).status).toBe(0);
    expect((await invoke("out")).status).toBe(1);
  });

  it.each(["./out", "out/", "x/../out", "out/."])("rejects %s after out", async (equivalent) => {
    const invoke = await job();
    expect((await invoke("out")).status).toBe(0);
    expect((await invoke(equivalent)).status).toBe(1);
  });

  it("rejects an explicit default after the default and the other way round", async () => {
    const invoke = await job();
    expect((await invoke()).status).toBe(0);
    expect((await invoke("./screenshots-export")).status).toBe(1);
    const reversed = await job();
    expect((await reversed("./screenshots-export")).status).toBe(0);
    expect((await reversed()).status).toBe(1);
  });

  it("accepts distinct outs and gives each invocation its own check log", async () => {
    const invoke = await job();
    const first = await invoke("one");
    const second = await invoke("two");
    const third = await invoke();
    expect([first.status, second.status, third.status]).toEqual([0, 0, 0]);
    const logs = [first, second, third].map((run) => run.outputs["check-log"]);
    expect(new Set(logs).size).toBe(3);
    expect(new Set([first, second, third].map((run) => run.outputs.out)).size).toBe(3);
  });
});
