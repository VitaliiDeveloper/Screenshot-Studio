// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";

const execFileAsync = promisify(execFile);
const cliRoot = fileURLToPath(new URL("..", import.meta.url));
const sampleProject = fileURLToPath(new URL("../../../fixtures/sample/app-store-screenshots.json", import.meta.url));

describe("source-checkout bin", () => {
  afterEach(removeTempRoots);

  it("runs from an agent's project folder when the OS temp directory is not writable", async () => {
    const dir = await makeTempRoot("screenshots-source-bin-");
    const blocker = join(dir, "file");
    await writeFile(blocker, "");
    // A temp path under a regular file fails every mkdir, like a sandbox that denies temp writes.
    const unwritableTmp = join(blocker, "tmp");
    const manifest = JSON.parse(await readFile(join(cliRoot, "package.json"), "utf8")) as {
      bin: { screenshots: string };
    };

    const { stdout } = await execFileAsync(
      process.execPath,
      [join(cliRoot, manifest.bin.screenshots), "element", "list", "--project", sampleProject],
      {
        cwd: dir,
        env: {
          ...process.env,
          TMPDIR: unwritableTmp,
          TMP: unwritableTmp,
          TEMP: unwritableTmp,
          TSX_DISABLE_CACHE: undefined,
          TSX_TSCONFIG_PATH: undefined,
        },
      },
    );

    expect(stdout).toContain('hero en headline text role=heading "Ship it"');
  }, 60_000);
});
