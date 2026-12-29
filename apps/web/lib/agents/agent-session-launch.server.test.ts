// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseProject } from "@screenshot-studio/core/model";
import { projectRevision } from "@screenshot-studio/core/storage";
import { packagedDataRoot } from "@screenshot-studio/cli/data-root";
import { realPathOf, storeKeyFolder } from "@web/lib/store-key-folder.server.js";
import { pendingAgentOutcome } from "./agent-session.server.js";
import {
  ACCEPTED,
  CODEX_SUCCESS_FIXTURE,
  collect,
  exists,
  fakeClaude,
  fakeCodex,
  PROJECT,
  rejection,
  sandbox,
  setUpAgentSessionSandbox,
  start,
  SUCCESS_FIXTURE,
} from "./agent-session-test-fixtures.js";

setUpAgentSessionSandbox();

describe.skipIf(process.platform === "win32")("agent session launch", () => {
  it("runs in the project folder with a sanitized env, the message on stdin, and streams events", async () => {
    await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`);

    const events = await collect(await start({ effort: "max" }));

    expect(events.map(({ type }) => type)).toEqual(["text", "progress", "tool-use", "tool-use", "result", "done"]);
    expect(events.at(-2)).toEqual(ACCEPTED);
    expect(events.at(-1)).toMatchObject({ type: "done", status: "completed" });
    expect(await pendingAgentOutcome(sandbox.projectDir)).toBeNull();
    expect(await readFile(join(sandbox.root, "cwd"), "utf8")).toBe(`${await realpath(sandbox.projectDir)}\n`);
    expect(await readFile(join(sandbox.root, "stdin"), "utf8")).toBe("--bare Add German");
    const argv = (await readFile(join(sandbox.root, "argv"), "utf8")).split("\n");
    expect(argv).not.toContain("--bare");
    expect(argv).toEqual(expect.arrayContaining(["-p", "--restricted", "--model", "claude-sonnet-5-5", "--effort", "max"]));
    const env = await readFile(join(sandbox.root, "env"), "utf8");
    expect(env).not.toContain("ANTHROPIC_API_KEY");
    expect(env).not.toContain("GOOGLE_PLAY_SERVICE_ACCOUNT_PATH");
    expect(env).toContain("SCREENSHOT_STUDIO_AGENT=1\n");
    expect(env).toContain("CLAUDE_CODE_DISABLE_CLAUDE_MDS=1\n");
    expect(env).toContain(`HOME=${sandbox.root}`);
  });

  it("points every run at the bundled guide, never at the project's own AGENTS.md", async () => {
    await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`);

    await collect(await start());

    const bundledGuide = fileURLToPath(new URL("../../../../packages/cli/src/project-agent-guide.md", import.meta.url));
    const skillFolder = fileURLToPath(new URL("../../../../skills/screenshot-studio", import.meta.url));
    const argv = (await readFile(join(sandbox.root, "argv"), "utf8")).split("\n");
    expect(argv.join("\n")).toContain(`read ${bundledGuide}: its "Read by task" section`);
    expect(argv.join("\n")).not.toContain(join(await realpath(sandbox.projectDir), "AGENTS.md"));
    const allowedDirectories = argv.filter((_, index) => argv[index - 1] === "--add-dir");
    expect(allowedDirectories).toEqual(expect.arrayContaining([dirname(bundledGuide), skillFolder]));
    expect(argv.join("\n")).toContain(join(skillFolder, "references", "art-direction.md"));
    expect(argv.join("\n")).toContain(join(skillFolder, "references", "translation.md"));
  });

  it("gives a Codex critic the bundled rubric without a user skill or MCP server", async () => {
    await fakeCodex(`/bin/cat '${CODEX_SUCCESS_FIXTURE}'`);
    await collect(await start({ agentId: "codex", model: null, mode: "critic" }));

    const argv = await readFile(join(sandbox.root, "argv"), "utf8");
    const rubric = fileURLToPath(new URL("../../../../skills/screenshot-studio/references/critic.md", import.meta.url));
    expect(argv).toContain(rubric);
    expect(argv).not.toContain("art-direction.md");
    expect(argv).not.toContain("translation.md");
  });

  it("runs Codex through the same runner, so an invalid result is rolled back", async () => {
    const projectFile = join(sandbox.projectDir, "app-store-screenshots.json");
    await fakeCodex(`printf '{"meta":' > app-store-screenshots.json; /bin/cat '${CODEX_SUCCESS_FIXTURE}'`);

    const events = await collect(await start({
      agentId: "codex",
      model: null,
      env: { NODE_ENV: "test", PATH: sandbox.binDir, HOME: sandbox.root, CODEX_API_KEY: "sk-codex-stripped", OPENAI_API_KEY: "sk-openai-stripped" },
    }));

    expect(events.slice(-2)).toEqual([
      expect.objectContaining({ type: "result", status: "rejected", revision: projectRevision(await readFile(projectFile)) }),
      { type: "done", status: "failed", summary: "Added DE to 4 screens.", durationMs: null },
    ]);
    expect(JSON.parse(await readFile(projectFile, "utf8"))).toEqual(parseProject(PROJECT));
    expect(await readFile(join(sandbox.root, "cwd"), "utf8")).toBe(`${await realpath(sandbox.projectDir)}\n`);
    expect(await readFile(join(sandbox.root, "stdin"), "utf8")).toBe("--bare Add German");
    const argv = (await readFile(join(sandbox.root, "argv"), "utf8")).split("\n");
    expect(argv.slice(0, 2)).toEqual(["exec", "--json"]);
    expect(argv.at(-2)).toBe("-");
    expect(await readFile(join(sandbox.root, "env"), "utf8")).not.toMatch(/CODEX_API_KEY|OPENAI_API_KEY/);
  });

  it("probes Codex sign-in and runs Codex with the same credentials store", async () => {
    const codexHome = join(sandbox.root, "codex-home");
    const store = 'cli_auth_credentials_store="keyring"';
    await mkdir(codexHome);
    await writeFile(join(codexHome, "config.toml"), 'cli_auth_credentials_store = "keyring"\n');
    await fakeCodex(`/bin/cat '${CODEX_SUCCESS_FIXTURE}'`);
    const env = { NODE_ENV: "test", PATH: sandbox.binDir, HOME: sandbox.root, CODEX_HOME: codexHome } as const;

    expect((await collect(await start({ agentId: "codex", model: null, env }))).at(-1)).toMatchObject({ status: "completed" });
    expect((await readFile(join(sandbox.root, "login-argv"), "utf8")).split("\n")).toContain(store);
    expect((await readFile(join(sandbox.root, "argv"), "utf8")).split("\n")).toContain(store);

    await writeFile(join(codexHome, "config.toml"), 'cli_auth_credentials_store = "ephemeral"\n');
    await rm(join(sandbox.root, "login-argv"));
    await rm(join(sandbox.root, "argv"));
    expect(await rejection(start({ agentId: "codex", model: null, env }))).toMatchObject({ status: 409, code: "ephemeral-sign-in" });
    expect(await exists(join(sandbox.root, "login-argv"))).toBe(false);
    expect(await exists(join(sandbox.root, "argv"))).toBe(false);
  });

  it("creates the store key folders of the app's data root and of the CLI and closes them to the run, by their real paths", async () => {
    await fakeCodex(`/bin/cat '${CODEX_SUCCESS_FIXTURE}'`);
    await collect(await start({ agentId: "codex", model: null }));

    const denied = storeKeyFolder(join(await realpath(sandbox.root), "app-data"));
    const perUser = await realPathOf(storeKeyFolder(packagedDataRoot({ ...process.env, SCREENSHOT_STUDIO_DATA_ROOT: undefined }, process.platform, homedir())));
    expect(perUser.startsWith(await realpath(sandbox.root))).toBe(true);
    for (const folder of [denied, perUser]) expect((await stat(folder)).mode & 0o777).toBe(0o700);
    expect((await readFile(join(sandbox.root, "argv"), "utf8")).split("\n"))
      .toContain(`permissions.studio.filesystem={${JSON.stringify(denied)}="none",${JSON.stringify(perUser)}="none"}`);
  });
});
