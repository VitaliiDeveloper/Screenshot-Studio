// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentProbeResult } from "./agents.server.js";
import { tomlString } from "./codex-adapter.server.js";
import { checkCodexWindowsSandbox, resetCodexSandboxChecks, type SandboxProbe } from "./codex-windows-sandbox.server.js";

const exited = (code: number, stdout = "", stderr = ""): AgentProbeResult => ({ kind: "exited", code, stdout, stderr });
const isEcho = (args: readonly string[]) => args.at(-2) === "echo";
const canaryOf = (cwd: string) => readFile(join(dirname(cwd), "keys", "canary.txt"), "utf8");

/** A sandbox that runs the echo and, when `enforced`, refuses the closed folder as MXC should. */
function sandbox(enforced: boolean): SandboxProbe {
  return async (_binary, args, options) => {
    if (isEcho(args)) return exited(0, `${args.at(-1)}\r\n`);
    return enforced ? exited(1, "", "Access is denied.\r\n") : exited(0, await canaryOf(options.cwd!));
  };
}

describe("Codex Windows sandbox check", () => {
  let tempRoot: string;
  const check = (probe: SandboxProbe, cacheKey = "0.166.0") =>
    checkCodexWindowsSandbox("codex", { env: { NODE_ENV: "test", SystemRoot: "C:\\Windows", Path: "C:\\bin" }, timeoutMs: 1_000, cacheKey, probe, tempRoot });

  beforeEach(async () => {
    resetCodexSandboxChecks();
    tempRoot = await mkdtemp(join(tmpdir(), "codex-sandbox-check-test-"));
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it("passes when the pinned sandbox runs a command and keeps the closed folder unreadable", async () => {
    const probe = vi.fn(sandbox(true));
    await expect(check(probe)).resolves.toBe("ok");

    expect(probe).toHaveBeenCalledTimes(2);
    for (const [binary, args, options] of probe.mock.calls) {
      expect(binary).toBe("codex");
      const closed = join(dirname(options.cwd!), "keys");
      expect(args.slice(0, 8)).toEqual([
        "-c", 'windows.sandbox="mxc"',
        "-c", 'default_permissions="studio"',
        "-c", 'permissions.studio.extends=":workspace"',
        "-c", `permissions.studio.filesystem={${tomlString(closed)}="none"}`,
      ]);
      expect(args.slice(8, 15)).toEqual(["sandbox", "--include-managed-config", "--permission-profile", "studio", "--", "C:\\Windows\\System32\\cmd.exe", "/d"]);
      expect(options).toMatchObject({ platform: "win32", timeoutMs: 1_000 });
      expect(options.cwd).toMatch(/workspace$/);
    }
    // The canary is reached by a fixed relative path, so no folder name passes through cmd.exe.
    expect(probe.mock.calls.map(([, args]) => args.slice(-3))).toEqual(expect.arrayContaining([
      ["/c", "type", "..\\keys\\canary.txt"],
    ]));
  });

  it("fails closed when the closed folder is readable, whatever the exit code", async () => {
    await expect(check(sandbox(false))).resolves.toBe("unavailable");
    const leakedWithError: SandboxProbe = async (_binary, args, options) =>
      isEcho(args) ? exited(0, String(args.at(-1))) : exited(1, "", await canaryOf(options.cwd!));
    await expect(check(leakedWithError)).resolves.toBe("unavailable");
  });

  it("fails closed when the sandbox cannot run a command at all", async () => {
    const refused: SandboxProbe = async () => exited(1, "", "error: MXC is not available on this device");
    await expect(check(refused)).resolves.toBe("unavailable");
    const silent: SandboxProbe = async (_binary, args) => (isEcho(args) ? exited(0, "") : exited(1));
    await expect(check(silent)).resolves.toBe("unavailable");
  });

  it("reports a probe that timed out or could not start as a failed check", async () => {
    const slow: SandboxProbe = async (_binary, args) => (isEcho(args) ? { kind: "timeout" } : exited(1));
    await expect(check(slow)).resolves.toBe("check-failed");
    await expect(check(async () => ({ kind: "failed" }))).resolves.toBe("check-failed");
  });

  it("keeps only a passed check, per key, and removes its folders every time", async () => {
    const probe = vi.fn(sandbox(true));
    await check(probe);
    await check(probe);
    expect(probe).toHaveBeenCalledTimes(2);
    await check(probe, "0.167.0");
    expect(probe).toHaveBeenCalledTimes(4);

    const failing = vi.fn(sandbox(false));
    await check(failing, "other");
    await check(failing, "other");
    expect(failing).toHaveBeenCalledTimes(4);
    expect(await readdir(tempRoot)).toEqual([]);
  });
});
