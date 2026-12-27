// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it, vi } from "vitest";

const writes = vi.hoisted(() => ({ count: 0 }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    access: vi.fn(async () => {
      throw Object.assign(new Error("permission denied"), { code: "EACCES" });
    }),
    writeFile: vi.fn(async () => { writes.count += 1; }),
    mkdir: vi.fn(async () => undefined),
  };
});

const { runInit } = await import("./init.js");

describe("runInit existence probe", () => {
  it("does not treat an unreadable control file as absent", async () => {
    await expect(runInit("/project", undefined, { stores: {} } as never))
      .rejects.toMatchObject({ code: "EACCES" });
    expect(writes.count).toBe(0);
  });
});
