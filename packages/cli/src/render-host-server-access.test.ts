// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import type { RunningServer } from "./server.js";

const failure = vi.hoisted(() => ({ basename: "", code: "" }));

// Only reads of the named font fail; everything else touches the real filesystem.
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readFile: (async (...args: Parameters<typeof actual.readFile>) => {
      if (failure.code && String(args[0]).endsWith(failure.basename)) {
        throw Object.assign(new Error(`${failure.code}: simulated readFile failure`), { code: failure.code });
      }
      return actual.readFile(...args);
    }) as typeof actual.readFile,
  };
});

const { startRenderHost } = await import("./render-host-server.js");

const servers: RunningServer[] = [];

afterEach(async () => {
  failure.basename = "";
  failure.code = "";
  await Promise.all(servers.splice(0).map((server) => server.stop()));
  await removeTempRoots();
});

async function fontHost(): Promise<string> {
  const fontsDir = await makeTempRoot("render-host-font-access-");
  await writeFile(join(fontsDir, "studio-sans-v1.ttf"), "font-bytes");
  const server = await startRenderHost(undefined, { loadScript: async () => "/* render page */", fontsDir });
  servers.push(server);
  return server.url;
}

describe("render host font reads", () => {
  it("answers a font that cannot be read with a server error, not a 404", async () => {
    const url = await fontHost();
    failure.basename = "studio-sans-v1.ttf";
    failure.code = "EACCES";

    const response = await fetch(`${url}/fonts/studio-sans-v1.ttf`);
    expect(response.status).toBe(500);
    await expect(response.text()).resolves.toContain("EACCES");
  });

  it("answers a font that vanished after its stat with a 404", async () => {
    const url = await fontHost();
    failure.basename = "studio-sans-v1.ttf";
    failure.code = "ENOENT";

    expect((await fetch(`${url}/fonts/studio-sans-v1.ttf`)).status).toBe(404);
  });
});
