// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  createServerController,
  extractWebArchive as extractWebArchiveFromServer,
  materializeSharpRuntime as materializeSharpRuntimeFromServer,
  prepareRenderHost as prepareRenderHostFromServer,
  resolveServerPort,
  type PreparedRenderHost as PreparedRenderHostFromServer,
} from "./server.js";
import { extractWebArchive, materializeSharpRuntime } from "./packaged-render-host.js";

class FakeChild extends EventEmitter {
  exitCode: number | null = null;
  killed = false;
  stderr = new PassThrough();

  emitExit(code: number | null, signal: NodeJS.Signals | null): void {
    this.exitCode = code;
    this.emit("exit", code, signal);
  }

  endStderr(chunk?: string): void {
    this.stderr.end(chunk);
  }

  finishExit(code: number | null, signal: NodeJS.Signals | null, stderr?: string): void {
    this.emitExit(code, signal);
    this.endStderr(stderr);
  }
  kill = vi.fn(() => {
    this.killed = true;
    this.finishExit(0, null);
    return true;
  });
}

describe("server compatibility exports", () => {
  it("retains packaged render-host helpers on the server module", () => {
    const prepared: PreparedRenderHostFromServer | undefined = undefined;
    expect(prepared).toBeUndefined();
    expect(extractWebArchiveFromServer).toBe(extractWebArchive);
    expect(materializeSharpRuntimeFromServer).toBe(materializeSharpRuntime);
    expect(prepareRenderHostFromServer).toBeTypeOf("function");
  });
});

describe("resolveServerPort", () => {
  it("uses an explicit port unchanged", async () => {
    await expect(resolveServerPort(3123)).resolves.toBe(3123);
  });
});

describe("createServerController", () => {
  it("includes only a bounded stderr tail when startup fails", async () => {
    const child = new FakeChild();
    const starting = createServerController({
      port: 4559,
      spawn: vi.fn(() => child as never),
      waitForHttp: vi.fn(async () => {
        child.stderr.write(`old-marker\n${"x".repeat(64 * 1024)}\nlast diagnostic line\n`);
        throw new Error("not ready");
      }),
      timeoutMs: 100,
    });

    let observed: unknown;
    try {
      await starting;
    } catch (error) {
      observed = error;
    }
    expect(observed).toBeInstanceOf(Error);
    const message = (observed as Error).message;
    expect(message).toContain("not ready");
    expect(message).toContain("last diagnostic line");
    expect(message).toContain("stderr tail truncated");
    expect(message).not.toContain("old-marker");
  });

  it("includes the stderr tail when a ready render host exits prematurely", async () => {
    const child = new FakeChild();
    const server = await createServerController({
      port: 4560,
      spawn: vi.fn(() => child as never),
      waitForHttp: vi.fn(async () => undefined),
      timeoutMs: 100,
    });

    child.finishExit(9, null, "render host fatal detail\n");

    await expect(server.exited).resolves.toMatchObject({
      message: expect.stringMatching(/exited unexpectedly.*code 9[\s\S]*render host fatal detail/),
    });
  });

  it("releases the bounded stderr listener when a healthy server stops", async () => {
    const child = new FakeChild();
    const server = await createServerController({
      port: 4561,
      spawn: vi.fn(() => child as never),
      waitForHttp: vi.fn(async () => undefined),
      timeoutMs: 100,
    });

    expect(child.stderr.listenerCount("data")).toBe(1);
    await server.stop();
    expect(child.stderr.listenerCount("data")).toBe(0);
  });

  it("spawns Next on the resolved port and returns a localhost URL", async () => {
    const child = new FakeChild();
    const spawn = vi.fn((_cmd: string, _args: string[]) => child as never);
    const waitForHttp = vi.fn(async () => undefined);
    const server = await createServerController({
      port: 4567,
      spawn,
      waitForHttp,
      timeoutMs: 100,
    });

    const spawnArgs = spawn.mock.calls[0]?.[1];
    expect(spawnArgs).toContain("4567");
    expect(waitForHttp).toHaveBeenCalledWith("http://localhost:4567", 100);
    expect(server.url).toBe("http://localhost:4567");
    await server.stop();
    await server.stop();
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    expect(child.kill).toHaveBeenCalledTimes(1);
  });

  it("passes project and store-spec paths to the web app when supplied", async () => {
    const child = new FakeChild();
    const spawn = vi.fn((_cmd: string, _args: string[], _options: unknown) => child as never);
    await createServerController({
      port: 4569,
      projectPath: "/tmp/app-store-screenshots.json",
      storeSpecsPath: "/opt/screenshot-studio/store-specs.json",
      spawn,
      waitForHttp: vi.fn(async () => undefined),
      timeoutMs: 100,
    });

    const spawnOptions = spawn.mock.calls[0]?.[2] as { env?: Record<string, string> };
    expect(spawnOptions.env?.PROJECT_PATH).toBe("/tmp/app-store-screenshots.json");
    expect(spawnOptions.env?.STORE_SPECS_PATH).toBe("/opt/screenshot-studio/store-specs.json");
  });

  it("keeps store credentials out of the render host environment", async () => {
    vi.stubEnv("APP_STORE_CONNECT_KEY_ID", "key-id");
    vi.stubEnv("APP_STORE_CONNECT_ISSUER_ID", "issuer-id");
    vi.stubEnv("app_store_connect_key_path", "/keys/AuthKey.p8");
    vi.stubEnv("GOOGLE_PLAY_SERVICE_ACCOUNT_PATH", "/keys/play.json");
    vi.stubEnv("Microsoft_Store_Credentials_Path", "/keys/msstore.json");
    vi.stubEnv("SCREENSHOT_STUDIO_DATA_ROOT", "/data");
    const child = new FakeChild();
    const spawn = vi.fn((_cmd: string, _args: string[], _options: unknown) => child as never);
    try {
      await createServerController({
        port: 4570,
        spawn,
        waitForHttp: vi.fn(async () => undefined),
        timeoutMs: 100,
      });
    } finally {
      vi.unstubAllEnvs();
    }

    const env = (spawn.mock.calls[0]?.[2] as { env: Record<string, string> }).env;
    expect(Object.keys(env).filter((name) => /store_connect|google_play|microsoft_store/i.test(name))).toEqual([]);
    expect(env.SCREENSHOT_STUDIO_DATA_ROOT).toBe("/data");
    expect(env.PATH).toBe(process.env.PATH);
  });

  it("kills the child when readiness fails", async () => {
    const child = new FakeChild();
    await expect(
      createServerController({
        port: 4568,
        spawn: vi.fn(() => child as never),
        waitForHttp: vi.fn(async () => {
          throw new Error("not ready");
        }),
        timeoutMs: 100,
      }),
    ).rejects.toThrow(/^not ready$/);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("appends render-host stderr to readiness failures", async () => {
    const child = new FakeChild();
    const spawn = vi.fn((_command: string, _args: string[], _options: unknown) => child as never);

    await expect(createServerController({
      port: 4573,
      spawn,
      waitForHttp: vi.fn(async () => {
        child.stderr.write("listen EPERM 127.0.0.1:4573\n");
        throw new Error("not ready");
      }),
    })).rejects.toThrow(/not ready\nRender host stderr:\nlisten EPERM/);
    expect(spawn.mock.calls[0]?.[2]).toMatchObject({ stdio: ["ignore", "ignore", "pipe"] });
  });

  it("drains render-host stderr after readiness failure stops the child", async () => {
    const child = new FakeChild();
    child.kill = vi.fn(() => {
      child.killed = true;
      child.emitExit(0, null);
      setTimeout(() => child.endStderr("late shutdown failure\n"), 0);
      return true;
    });

    await expect(createServerController({
      port: 4575,
      spawn: vi.fn(() => child as never),
      waitForHttp: vi.fn(async () => {
        throw new Error("not ready");
      }),
    })).rejects.toThrow("not ready\nRender host stderr:\nlate shutdown failure");
  });

  it("fails readiness promptly when the render host exits", async () => {
    const child = new FakeChild();
    const pendingReadiness = vi.fn(async () => new Promise<void>(() => undefined));
    const starting = createServerController({
      port: 4570,
      spawn: vi.fn(() => child as never),
      waitForHttp: pendingReadiness,
      timeoutMs: 10_000,
    });

    await vi.waitFor(() => expect(pendingReadiness).toHaveBeenCalledTimes(1));
    child.finishExit(7, null);
    await expect(starting).rejects.toThrow(/^Render host exited unexpectedly \(code 7\)$/);
  });

  it("reports an unexpected exit after readiness", async () => {
    const child = new FakeChild();
    const server = await createServerController({
      port: 4571,
      spawn: vi.fn(() => child as never),
      waitForHttp: vi.fn(async () => undefined),
      timeoutMs: 100,
    });

    child.stderr.write("fatal runtime failure\n");
    child.finishExit(null, "SIGKILL");
    await expect(server.exited).resolves.toMatchObject({
      message: "Render host exited unexpectedly (signal SIGKILL)\nRender host stderr:\nfatal runtime failure",
    });
  });

  it("waits for stderr that arrives after an unexpected exit", async () => {
    const child = new FakeChild();
    const server = await createServerController({
      port: 4576,
      spawn: vi.fn(() => child as never),
      waitForHttp: vi.fn(async () => undefined),
      timeoutMs: 100,
    });

    child.emitExit(1, null);
    await Promise.resolve();
    child.endStderr("late crash output\n");

    await expect(server.exited).resolves.toMatchObject({
      message: "Render host exited unexpectedly (code 1)\nRender host stderr:\nlate crash output",
    });
  });

  it("retains only the final 64 KiB of render-host stderr", async () => {
    const child = new FakeChild();
    const server = await createServerController({
      port: 4574,
      spawn: vi.fn(() => child as never),
      waitForHttp: vi.fn(async () => undefined),
      timeoutMs: 100,
    });
    const omitted = "omitted-prefix";
    const retained = "é".repeat(32 * 1024);

    child.stderr.write(`${omitted}${retained}`);
    child.finishExit(1, null);

    const failure = await server.exited;
    const diagnostic = failure.message.split("\nRender host stderr tail truncated:\n")[1];
    expect(diagnostic).toBe(retained);
    expect(Buffer.byteLength(diagnostic!)).toBe(64 * 1024);
    expect(diagnostic).not.toContain(omitted);
  });

  it("runs host cleanup when child termination fails", async () => {
    const child = new FakeChild();
    child.kill = vi.fn(() => {
      queueMicrotask(() => child.emit("error", new Error("kill failed")));
      return false;
    });
    const cleanup = vi.fn(async () => undefined);
    const server = await createServerController({
      port: 4572,
      spawn: vi.fn(() => child as never),
      waitForHttp: vi.fn(async () => undefined),
      prepareHost: vi.fn(async () => ({
        command: "node",
        args: [],
        cwd: "/tmp",
        env: {},
        cleanup,
      })),
    });

    const stopping = server.stop();
    child.finishExit(1, null);
    await stopping;
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});
