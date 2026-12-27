// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterEach, describe, expect, it } from "vitest";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import JSZip from "jszip";
import { makeTempRoot, removeTempRoots } from "../packages/core/src/test-support/index.js";
import { addDirectory, isPortableRenderHostPath } from "./package-archive.mjs";

afterEach(removeTempRoots);

describe("package archive", () => {
  it("rejects build-machine native Sharp and fsevents payloads", () => {
    expect(isPortableRenderHostPath("node_modules/.pnpm/@img+sharp-darwin-arm64@1/node_modules/@img/sharp-darwin-arm64/lib.node")).toBe(false);
    expect(isPortableRenderHostPath("apps/web/node_modules/sharp")).toBe(false);
    expect(isPortableRenderHostPath("node_modules/.pnpm/fsevents@2/node_modules/fsevents/fsevents.node")).toBe(false);
    expect(isPortableRenderHostPath("node_modules/.pnpm/react@19/node_modules/react/index.js")).toBe(true);
  });

  it("records directory links without flattening their package-resolution topology", async () => {
    const directory = await makeTempRoot("package-archive-");
    const standalone = join(directory, "standalone");
    const dependency = join(standalone, ".pnpm", "react");
    await mkdir(dependency, { recursive: true });
    await writeFile(join(dependency, "index.js"), "export const version = 'test';\n");
    await mkdir(join(standalone, "node_modules"), { recursive: true });
    await symlink(
      dependency,
      join(standalone, "node_modules", "react"),
      process.platform === "win32" ? "junction" : "dir",
    );

    const zip = new JSZip();
    const links = await addDirectory(zip, standalone);

    expect(links).toEqual([{
      path: "node_modules/react",
      target: ".pnpm/react",
      type: "directory",
    }]);
    expect(Object.values(zip.files).filter((entry) => !entry.dir).map((entry) => entry.name))
      .toEqual([".pnpm/react/index.js"]);
    await expect(zip.file(".pnpm/react/index.js")?.async("string"))
      .resolves.toBe("export const version = 'test';\n");
  });
});
