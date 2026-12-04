// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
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

const roots: string[] = [];
const servers: RunningServer[] = [];

afterEach(async () => {
  failure.basename = "";
  failure.code = "";
  await Promise.all(servers.splice(0).map((server) => server.stop()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
});

async function fontHost(): Promise<string> {
  const fontsDir = await mkdtemp(join(tmpdir(), "render-host-font-access-"));
  roots.push(fontsDir);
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
