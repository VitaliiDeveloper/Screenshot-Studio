// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterEach, describe, expect, it } from "vitest";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { makeTempRoot, removeTempRoots } from "../packages/core/src/test-support/index.js";
import { checkSpdx, collectSourceFiles } from "./check-spdx.mjs";

afterEach(removeTempRoots);

async function source(rootPath: string, relativePath: string, contents = "export {};\n"): Promise<void> {
  const path = join(rootPath, relativePath);
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, contents, "utf8");
}

describe("SPDX source collection", () => {
  it("skips generated and worktree directory names at every traversal depth", async () => {
    const rootPath = await makeTempRoot("check-spdx-");
    await source(rootPath, "src/authored.ts");
    await source(rootPath, "nested/my-worktree-tools/kept.tsx");
    await source(rootPath, ".git/skipped.ts");
    await source(rootPath, "nested/.next/skipped.ts");
    await source(rootPath, "nested/node_modules/skipped.mjs");
    await source(rootPath, "packages/core/dist/skipped.ts");
    await source(rootPath, ".worktrees/branch/skipped.ts");
    await source(rootPath, "nested/worktrees/branch/skipped.tsx");
    await source(rootPath, "src/not-source.txt");

    const files = await collectSourceFiles(rootPath);
    expect(files.map((path) => relative(rootPath, path).split("\\").join("/")))
      .toEqual(["nested/my-worktree-tools/kept.tsx", "src/authored.ts"]);
  });

  it("reports conflicting licenses without adding a second grant in write mode", async () => {
    const rootPath = await makeTempRoot("check-spdx-");
    const previous = "// SPDX-License-Identifier: Apache-2.0\n";
    await source(rootPath, "old.ts", previous);
    await source(rootPath, "both.ts", `${previous}// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0\n`);

    const result = await checkSpdx({ root: rootPath, write: true });
    expect(result.missing).toEqual(["both.ts", "old.ts"]);
    expect(result.updated).toEqual([]);
    expect(await readFile(join(rootPath, "old.ts"), "utf8")).toBe(previous);
  });

  it("checks relative paths and write mode preserves a shebang", async () => {
    const rootPath = await makeTempRoot("check-spdx-");
    await source(rootPath, "bin/tool.mjs", "#!/usr/bin/env node\nconsole.log('ok');\n");
    await source(rootPath, "src/good.ts", "// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0\nexport {};\n");

    const checked = await checkSpdx({ root: rootPath, write: false });
    expect(checked.missing).toEqual(["bin/tool.mjs"]);

    const written = await checkSpdx({ root: rootPath, write: true });
    expect(written.missing).toEqual([]);
    expect(written.updated).toEqual(["bin/tool.mjs"]);
    expect(await readFile(join(rootPath, "bin/tool.mjs"), "utf8")).toBe(
      "#!/usr/bin/env node\n// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0\nconsole.log('ok');\n",
    );
  });
});
