// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { chmodSync, cpSync, existsSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startWebServer, type RunningServer } from "@screenshot-studio/cli/server";
import { comparisonSupported } from "../apps/web/lib/agents/agent-run-test-support.js";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const sample = resolve(repoRoot, "fixtures/sample/app-store-screenshots.json");

const PITCHES = "## In motion\nFollow the delivery route.\nPalette: #123456 #326554 #abcdef\nArtwork: A small van\n## In detail\nFill the slide with the delivery window.\nPalette: #abcdef #123456 #326554\nArtwork: none";
const canCompare = comparisonSupported();

// A stand-in for the Claude Code CLI: the registry probes pass, and a run waits for `release` so
// the running state can be observed, renames the Hero screen, and reports success in stream-json.
// A critic run, recognized by its read-only rules in the system prompt, only reports findings.
const FAKE_CLAUDE = `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
const out = (value) => process.stdout.write((typeof value === "string" ? value : JSON.stringify(value)) + "\\n");
if (args[0] === "--version") { out("2.1.296 (Claude Code)"); process.exit(0); }
if (args[0] === "--help") {
  out("Options:\\n  -p, --print  Print response and exit\\n  --bare  Minimal mode; auth is ANTHROPIC_API_KEY only\\n  --model <model>  Model for the session");
  process.exit(0);
}
if (args[0] === "auth") { out({ loggedIn: true, authMethod: "claude.ai" }); process.exit(0); }
appendFileSync(join(__dirname, "runs.log"), JSON.stringify(args) + "\\n");
appendFileSync(join(__dirname, "cwd.log"), process.cwd() + "\\n");
if (args.some((arg) => arg.includes("art director for Screenshot Studio"))) {
  const concepts = ${JSON.stringify(PITCHES)};
  // A test holds the comparison open by creating this file, so it can touch the project meanwhile.
  const finish = () => {
    if (existsSync(join(__dirname, "hold-concepts"))) return setTimeout(finish, 50);
    out({ type: "assistant", message: { content: [{ type: "text", text: concepts }] } });
    out({ type: "result", subtype: "success", is_error: false, duration_ms: 900, result: concepts });
    process.exit(0);
  };
  return finish();
}
if (args.some((arg) => arg.includes("references/critic.md"))) {
  out({ type: "assistant", message: { content: [{ type: "text", text: "Score 6/10\\n[major] Slide 1 (hero): the headline names a feature, not an outcome." }] } });
  out({ type: "result", subtype: "success", is_error: false, duration_ms: 900, result: "Score 6/10" });
  process.exit(0);
}
const runDir = args.find((arg, index) => args[index - 1] === "--add-dir" && /run-/.test(arg));
if (runDir) appendFileSync(join(__dirname, "attachments.log"), JSON.stringify(require("node:fs").readdirSync(runDir)) + "\\n");
const todos = (status) => ({ type: "assistant", message: { content: [{ type: "tool_use", name: "TodoWrite", input: { todos: [
  { content: "Read project", status: "completed" },
  { content: "Rename Hero", status },
] } }] } });
out({ type: "system", subtype: "init" });
out({ type: "assistant", message: { content: [{ type: "text", text: "I'll rename the Hero screen." }] } });
out(todos("in_progress"));
out({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "screenshots screen rename hero --project ./app-store-screenshots.json" } }] } });
const started = Date.now();
const wait = () => {
  if (!existsSync(join(__dirname, "release")) && Date.now() - started < 60000) return setTimeout(wait, 50);
  const project = JSON.parse(readFileSync("app-store-screenshots.json", "utf8"));
  const screens = project.layouts[0].screens;
  const screen = screens.find(({ id }) => id === "hero") ?? screens[0];
  if (screen) screen.name = "Agent Hero";
  writeFileSync("app-store-screenshots.json", JSON.stringify(project, null, 2));
  out(todos("completed"));
  out({ type: "result", subtype: "success", is_error: false, duration_ms: 1200, result: "Renamed the Hero screen." });
};
wait();
`;

// Keep the registry and illustrated edits on a local stand-in.
const FAKE_CODEX = `#!${process.execPath}
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("codex-cli 0.179.0"); process.exit(0); }
if (args[0] === "login") { console.error("Logged in using ChatGPT"); process.exit(0); }
require("node:fs").writeFileSync(require("node:path").join(__dirname, "codex-args.json"), JSON.stringify(args));
console.log(JSON.stringify({ type: "turn.completed" }));
`;

let server: RunningServer;
let browser: Browser;
let dir: string;
let binDir: string;
let projectFile: string;
let dataRoot: string;
const originalPath = process.env.PATH;
const originalDataRoot = process.env.SCREENSHOT_STUDIO_DATA_ROOT;
const originalClaudeConfigDir = process.env.CLAUDE_CONFIG_DIR;
const originalCodexHome = process.env.CODEX_HOME;
// A run first re-probes the CLI and snapshots the project, so its first events take a moment.
const poll = { timeout: 15_000 };

// A 1x1 PNG, so the thumbnail decodes in the browser.
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const heroName = () => (JSON.parse(readFileSync(projectFile, "utf8")) as {
  layouts: Array<{ screens: Array<{ id: string; name: string }> }>;
}).layouts[0]!.screens.find((screen) => screen.id === "hero")!.name;

function screenCount(path: string): number {
  return JSON.parse(readFileSync(path, "utf8")).layouts[0].screens.length;
}

async function duplicateScreen(page: Page) {
  await page.getByRole("button", { name: "Add screen", exact: true }).click(poll);
  await page.getByRole("menuitem", { name: "Duplicate current", exact: true }).click(poll);
}

async function offerClaudeComparison(page: Page) {
  await page.route("**/api/agents", async (route) => {
    const response = await route.fetch();
    const { agents } = await response.json();
    for (const agent of agents) agent.canCompare = agent.id === "claude-code";
    await route.fulfill({ json: { agents } });
  });
}

// Keep the pitch picker and handoff covered on CI hosts without user namespaces.
async function enablePitchFixture(page: Page) {
  if (canCompare) return;
  await offerClaudeComparison(page);
  await page.route("**/api/agents/session", (route) => {
    expect(route.request().postDataJSON().mode).toBe("concepts");
    const events = [
      { type: "text", text: PITCHES },
      { type: "done", status: "completed", summary: PITCHES, durationMs: 900 },
    ];
    return route.fulfill({
      contentType: "text/event-stream",
      body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
    });
  }, { times: 1 });
}

beforeAll(async () => {
  dir = await makeTempRoot("agent-chat-e2e-");
  binDir = await makeTempRoot("agent-chat-bin-");
  dataRoot = await makeTempRoot("agent-chat-data-");
  projectFile = join(dir, "app-store-screenshots.json");
  cpSync(resolve(repoRoot, "fixtures/sample/assets"), join(dir, "assets"), { recursive: true });
  writeFileSync(projectFile, readFileSync(sample, "utf8"));
  for (const [name, script] of [["claude", FAKE_CLAUDE], ["codex", FAKE_CODEX]] as const) {
    writeFileSync(join(binDir, name), script);
    chmodSync(join(binDir, name), 0o755);
  }
  // The server inherits this PATH, and agent runs keep PATH, so the fake CLIs shadow real ones.
  process.env.PATH = `${binDir}${delimiter}${originalPath ?? ""}`;
  // Start with agent creates a managed project; keep it out of the developer's own library.
  process.env.SCREENSHOT_STUDIO_DATA_ROOT = dataRoot;
  // Both fake CLIs record their calls inside their disposable state directory.
  process.env.CLAUDE_CONFIG_DIR = binDir;
  process.env.CODEX_HOME = await makeTempRoot("agent-chat-codex-");
  server = await startWebServer(undefined, {
    projectPath: projectFile,
    storeSpecsPath: resolve(repoRoot, "store-specs.json"),
  });
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  process.env.PATH = originalPath;
  if (originalDataRoot === undefined) delete process.env.SCREENSHOT_STUDIO_DATA_ROOT;
  else process.env.SCREENSHOT_STUDIO_DATA_ROOT = originalDataRoot;
  if (originalClaudeConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = originalClaudeConfigDir;
  if (originalCodexHome === undefined) delete process.env.CODEX_HOME;
  else process.env.CODEX_HOME = originalCodexHome;
  await browser?.close();
  await server?.stop();
  await removeTempRoots();
});

describe("Agent panel", () => {
  it("runs an agent, pauses editing, reloads the canvas from disk, and undoes the run", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    await page.waitForSelector("canvas");

    await page.getByRole("button", { name: "Agent panel", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Agent", exact: true });
    const composer = panel.getByRole("textbox", { name: "Message to Claude Code" });
    await expect.poll(() => composer.evaluate((node) => node === document.activeElement), poll).toBe(true);
    await expect.poll(() => panel.getByRole("button", { name: "Agent", exact: true }).textContent(), poll).toContain("Claude Code");

    await panel.getByRole("button", { name: "Model", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Haiku 5.5" }).click();
    await panel.getByRole("button", { name: "Effort", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Low" }).click();
    await composer.fill("Rename the hero screen");
    await composer.press("Enter");

    const banner = page.getByText("Claude Code is editing this project");
    await banner.waitFor();
    await expect.poll(() => panel.getByRole("status").first().textContent(), poll)
      .toContain("Running · step 2 of 2 · Changing the project");
    expect(await page.getByRole("button", { name: /^Export/ }).isDisabled()).toBe(true);
    expect(await page.getByRole("button", { name: "Undo", exact: true }).isDisabled()).toBe(true);
    expect(await page.locator("[data-editor-side-panel='right'] > div > div[inert]").count()).toBe(1);

    writeFileSync(join(binDir, "release"), "");
    const review = panel.getByRole("region", { name: "Agent run review" });
    await review.waitFor();
    await banner.waitFor({ state: "detached" });
    expect(heroName()).toBe("Agent Hero");
    expect(await review.textContent()).toContain("Renamed the Hero screen.");
    expect(await review.textContent()).toContain("Changes · 1");
    const runArgs = readFileSync(join(binDir, "runs.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as string[]);
    expect(runArgs).toHaveLength(1);
    expect(runArgs[0]!.slice(runArgs[0]!.indexOf("--model"), runArgs[0]!.indexOf("--model") + 2)).toEqual(["--model", "claude-haiku-5-5"]);
    expect(runArgs[0]!.slice(runArgs[0]!.indexOf("--effort"), runArgs[0]!.indexOf("--effort") + 2)).toEqual(["--effort", "low"]);

    // The Go to row comes from the reloaded store, so the canvas reads the agent's project.
    await review.getByRole("button", { name: "Go to Agent Hero" }).click();
    await expect.poll(() => page.getByTestId("status-bar").textContent(), poll).toContain("Agent Hero");

    await review.getByRole("button", { name: "Undo run" }).click();
    await review.waitFor({ state: "detached" });
    expect(heroName()).toBe("Hero");
    await expect.poll(() => page.getByTestId("status-bar").textContent(), poll).not.toContain("Agent Hero");
    expect(await page.getByRole("button", { name: /^Export/ }).isDisabled()).toBe(false);
    await page.close();
  });

  it("attaches an image by drag and drop, hands it to the agent for that run only, and keeps it out of the project", async () => {
    rmSync(join(binDir, "release"), { force: true });
    const runsBefore = readFileSync(join(binDir, "runs.log"), "utf8").trim().split("\n").length;
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    await page.waitForSelector("canvas");
    await page.getByRole("button", { name: "Agent panel", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Agent", exact: true });
    const composer = panel.getByRole("textbox", { name: "Message to Claude Code" });
    await expect.poll(() => panel.getByRole("button", { name: "Agent", exact: true }).textContent(), poll).toContain("Claude Code");
    expect(await panel.getByRole("button", { name: "Attach images" }).isEnabled()).toBe(true);

    const transfer = await page.evaluateHandle((base64) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], "brand-reference.png", { type: "image/png" }));
      return data;
    }, PNG_BASE64);
    await panel.dispatchEvent("dragenter", { dataTransfer: transfer });
    await panel.dispatchEvent("dragover", { dataTransfer: transfer });
    expect(await panel.locator("[data-agent-drop-zone]").isVisible()).toBe(true);
    await panel.dispatchEvent("drop", { dataTransfer: transfer });

    const pending = panel.getByRole("list", { name: "Attached images" });
    await pending.getByRole("img", { name: "brand-reference.png" }).waitFor();
    expect(await panel.locator("[data-agent-drop-zone]").count()).toBe(0);
    expect(await pending.getByRole("button", { name: "Remove brand-reference.png" }).isVisible()).toBe(true);
    expect(await panel.textContent()).toContain("sent to the agent's provider with your request, through your subscription");

    await composer.fill("Make the hero look like the attached reference");
    await composer.press("Enter");

    const sent = panel.getByRole("list", { name: "Attached images" });
    await sent.getByRole("img", { name: "brand-reference.png" }).waitFor();
    expect(await sent.count()).toBe(1);
    await expect.poll(() => panel.getByRole("status").first().textContent(), poll).toContain("Running");
    const runArgs = () => readFileSync(join(binDir, "runs.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as string[]);
    await expect.poll(() => runArgs().length, poll).toBe(runsBefore + 1);
    const args = runArgs().at(-1)!;
    const runFolder = args.find((arg, index) => args[index - 1] === "--add-dir" && /run-/.test(arg))!;
    expect(runFolder).toBeDefined();
    expect(runFolder.startsWith(dir)).toBe(false);
    expect(readFileSync(join(binDir, "attachments.log"), "utf8").trim().split("\n").at(-1)).toBe('["1.png"]');
    expect(readdirSync(dir).sort()).toEqual(["app-store-screenshots.json", "assets"]);

    writeFileSync(join(binDir, "release"), "");
    const review = panel.getByRole("region", { name: "Agent run review" });
    await review.waitFor();
    await expect.poll(() => existsSync(runFolder), poll).toBe(false);
    expect(readdirSync(dir).sort()).toEqual(["app-store-screenshots.json", "assets"]);
    expect(readFileSync(projectFile, "utf8")).not.toMatch(/brand-reference|run-/);
    await review.getByRole("button", { name: "Undo run" }).click();
    await review.waitFor({ state: "detached" });
    expect(heroName()).toBe("Hero");
    await page.close();
  });

  it("starts a new project from Projects and runs the agent on it in the Workspace", async () => {
    rmSync(join(binDir, "release"), { force: true });
    const runs = () => (existsSync(join(binDir, "runs.log")) ? readFileSync(join(binDir, "runs.log"), "utf8").trim().split("\n").length : 0);
    const runsBefore = runs();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    // Opening the configured project first makes Projects show the gallery and its New project button.
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    await page.waitForSelector("canvas");
    await page.goto(server.url, { waitUntil: "load" });

    await page.getByRole("button", { name: "New project" }).click();
    const dialog = page.getByRole("dialog", { name: "Create a managed project" });
    await dialog.getByRole("radio", { name: /Start with agent/ }).check(poll);
    await dialog.getByRole("textbox", { name: "Describe the app" }).fill("Habit tracker for runners. Calm, light look.");
    await dialog.locator('input[type="file"]').setInputFiles({ name: "app-home.png", mimeType: "image/png", buffer: Buffer.from(PNG_BASE64, "base64") });
    await dialog.getByRole("list", { name: "Attached images" }).getByRole("img", { name: "app-home.png" }).waitFor();
    // A drop anywhere on the expanded card attaches, not only on the description box.
    const logo = await page.evaluateHandle((base64) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], "logo.png", { type: "image/png" }));
      return data;
    }, PNG_BASE64);
    const cardTitle = dialog.getByText("Start with agent", { exact: true });
    for (const type of ["dragenter", "dragover", "drop"]) await cardTitle.dispatchEvent(type, { dataTransfer: logo });
    await dialog.getByRole("list", { name: "Attached images" }).getByRole("img", { name: "logo.png" }).waitFor();
    await dialog.getByRole("button", { name: "Remove logo.png" }).click();
    expect(await dialog.getByRole("textbox", { name: "Describe the app" }).evaluate((node) => node === document.activeElement)).toBe(true);
    await dialog.getByRole("textbox", { name: "Project name" }).fill("Run Habit");
    await dialog.getByRole("button", { name: "Target platform" }).click();
    await dialog.getByRole("menu", { name: "Target platform options" }).getByRole("menuitemradio", { name: "Google Play" }).click();
    await dialog.getByRole("button", { name: "Device family" }).click();
    await dialog.getByRole("menu", { name: "Device family options" }).getByRole("menuitemradio", { name: "Android tablet" }).click();
    await dialog.getByRole("button", { name: "Model", exact: true }).click();
    await dialog.getByRole("menu", { name: "Model options" }).getByRole("menuitemradio", { name: "Haiku 5.5" }).click();
    await dialog.getByRole("button", { name: "Effort", exact: true }).click();
    await dialog.getByRole("menu", { name: "Effort options" }).getByRole("menuitemradio", { name: "Extra high" }).click();
    await dialog.getByRole("button", { name: "Create with Claude Code" }).click();

    await page.waitForURL(/\/editor\/project_[^/?]+$/, poll);
    const panel = page.getByRole("complementary", { name: "Agent", exact: true });
    await expect.poll(() => panel.getByRole("status").first().textContent(), poll).toContain("Running");
    expect(await panel.textContent()).toContain("Habit tracker for runners. Calm, light look.");
    expect(await panel.textContent()).toContain("Destination: Google Play · Android tablet");
    expect(await panel.getByRole("list", { name: "Attached images" }).getByRole("img", { name: "app-home.png" }).count()).toBe(1);
    await expect.poll(runs, poll).toBe(runsBefore + 1);
    const args = JSON.parse(readFileSync(join(binDir, "runs.log"), "utf8").trim().split("\n").at(-1)!) as string[];
    expect(args.slice(args.indexOf("--model"), args.indexOf("--model") + 2)).toEqual(["--model", "claude-haiku-5-5"]);
    expect(args.slice(args.indexOf("--effort"), args.indexOf("--effort") + 2)).toEqual(["--effort", "xhigh"]);
    expect(readFileSync(join(binDir, "attachments.log"), "utf8").trim().split("\n").at(-1)).toBe('["1.png"]');
    expect(readFileSync(join(binDir, "cwd.log"), "utf8").trim().split("\n").at(-1)!.startsWith(realpathSync(dataRoot))).toBe(true);

    writeFileSync(join(binDir, "release"), "");
    await page.getByText("Claude Code is editing this project").waitFor({ state: "detached", ...poll });
    expect(runs()).toBe(runsBefore + 1);
    expect(heroName()).toBe("Hero");
    await page.close();
  });

  it("previews one approved illustration at a time and reuses only a saved reference", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await enablePitchFixture(page);
    const requests: string[] = [];
    await page.route("**/api/artwork", async (route) => {
      if (route.request().method() === "GET") return route.fulfill({ json: { available: true } });
      requests.push(route.request().postDataBuffer()!.toString("latin1"));
      await route.fulfill({ contentType: "image/png", body: readFileSync(join(dir, "assets/demo-logistics-app.png")) });
    });
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    await page.waitForSelector("canvas");
    const before = readFileSync(projectFile, "utf8");
    await page.getByRole("button", { name: "Agent panel", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Agent", exact: true });
    await panel.getByRole("button", { name: "Make it sell" }).click();
    await panel.getByRole("button", { name: "Compare", exact: true }).click();
    await panel.getByRole("button", { name: "In motion" }).click({ timeout: poll.timeout });
    await page.getByRole("button", { name: "Generate artwork…" }).click();
    const dialog = page.getByRole("dialog", { name: "Generate artwork" });
    const prompt = dialog.getByLabel("Illustration prompt");
    const approve = dialog.getByRole("checkbox");
    const generate = dialog.getByRole("button", { name: "Generate 1 image" });
    expect(await prompt.inputValue()).toBe("A small van");
    await generate.waitFor(poll);
    expect(await generate.isDisabled()).toBe(true);
    await approve.check();
    await prompt.fill("A yellow van");
    expect(await approve.isChecked()).toBe(false);
    await approve.check();
    await dialog.getByRole("button", { name: "High", exact: true }).click();
    expect(await approve.isChecked()).toBe(false);
    expect(await dialog.innerText()).toContain("$0.05268");
    expect(requests).toHaveLength(0);
    await approve.check();
    await generate.click();
    const preview = dialog.getByRole("img", { name: "Generated artwork preview" });
    await preview.waitFor(poll);
    await page.keyboard.press("Escape");
    expect(await dialog.getByRole("button", { name: "Back to project images" }).isDisabled()).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0]).not.toContain('name="reference"');
    const file = join(dir, "assets/imported/van.png");
    expect(existsSync(file)).toBe(false);
    await dialog.getByLabel("Image name").fill("van");
    await dialog.getByRole("button", { name: "Save & reuse" }).click();
    await dialog.getByRole("img", { name: "Selected reference" }).waitFor(poll);
    expect(existsSync(file)).toBe(true);
    await prompt.fill("The same van arriving at a house");
    expect(await generate.isDisabled()).toBe(true);
    await approve.check();
    await generate.click();
    await preview.waitFor(poll);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toContain('name="reference"');
    await dialog.getByRole("button", { name: "Discard" }).click();
    expect(await approve.isChecked()).toBe(false);
    await dialog.getByRole("button", { name: "Back to project images" }).click();
    await page.getByRole("button", { name: "Back to brief" }).click();
    const brief = await panel.getByRole("textbox", { name: "Message to Claude Code" }).inputValue();
    expect(brief.match(/assets\/imported\/van\.png/g)).toHaveLength(1);
    expect(readFileSync(projectFile, "utf8")).toBe(before);
    await page.getByRole("button", { name: "Project images", exact: true }).click();
    await page.route("**/api/artwork", (route) => route.fulfill({ json: { available: false } }));
    await page.getByRole("button", { name: "Generate artwork…" }).click();
    await dialog.getByText("To enable generation", { exact: false }).waitFor(poll);
    expect(await generate.count()).toBe(0);
    expect(await dialog.getByRole("button", { name: "Copy prompt" }).count()).toBe(1);
    await page.close();
  });

  it("offers comparison only for the selected agent and keeps the brief when switching", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    onTestFinished(() => page.close());
    await offerClaudeComparison(page);
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    await page.waitForSelector("canvas");
    await page.getByRole("button", { name: "Agent panel", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Agent", exact: true });
    const picker = panel.getByRole("button", { name: "Agent", exact: true });
    const compare = panel.getByRole("checkbox", { name: /Compare concepts first/ });
    await panel.getByRole("button", { name: "Make it sell" }).click();
    expect(await compare.isChecked()).toBe(true);
    await picker.click();
    await page.getByRole("menuitemradio", { name: /Codex/ }).click();
    expect(await compare.count()).toBe(0);
    expect(await panel.getByRole("button", { name: "Send", exact: true }).isEnabled()).toBe(true);
    expect(await panel.getByRole("textbox", { name: "Message to Codex" }).inputValue()).toContain("for its destination");
    await panel.getByRole("button", { name: "Make it sell" }).click();
    expect(await compare.count()).toBe(0);
    await picker.click();
    await page.getByRole("menuitemradio", { name: /Claude Code/ }).click();
    expect(await compare.isChecked()).toBe(true);
  });

  it("offers the critic after Keep changes, keeps the project untouched, and applies its findings through the composer", async () => {
    writeFileSync(join(binDir, "release"), "");
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await enablePitchFixture(page);
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    await page.waitForSelector("canvas");
    await page.getByRole("button", { name: "Agent panel", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Agent", exact: true });
    const composer = panel.getByRole("textbox", { name: "Message to Claude Code" });
    await expect.poll(() => panel.getByRole("button", { name: "Agent", exact: true }).textContent(), poll).toContain("Claude Code");

    await panel.getByRole("group", { name: "Suggestions" }).getByRole("button", { name: "Make it sell" }).click();
    expect(await composer.inputValue()).toContain("for its destination");
    const planning = panel.getByRole("checkbox", { name: /Compare concepts first/ });
    expect(await planning.isChecked()).toBe(true);
    await planning.uncheck();
    expect(await panel.getByRole("button", { name: "Send", exact: true }).isEnabled()).toBe(true);
    await planning.check();
    const before = readFileSync(projectFile, "utf8");
    await composer.press("Enter");
    const detail = panel.getByRole("button", { name: "In detail" });
    await detail.waitFor(poll);
    expect(readFileSync(projectFile, "utf8")).toBe(before);
    await detail.click();
    const concepts = page.getByRole("dialog", { name: "Choose a creative direction" });
    expect(await concepts.getByRole("radio", { name: "In detail" }).isChecked()).toBe(true);
    await concepts.getByRole("button", { name: "Captures only" }).click();
    expect(await composer.inputValue()).toContain("Fill the slide with the delivery window.");
    expect(await composer.inputValue()).not.toContain("In motion");
    await composer.press("Enter");
    const review = panel.getByRole("region", { name: "Agent run review" });
    await review.waitFor(poll);
    await review.getByRole("button", { name: "Keep changes" }).click();

    const offer = panel.getByRole("region", { name: "Critic review" });
    await offer.waitFor(poll);
    const kept = readFileSync(projectFile, "utf8");
    await offer.getByRole("button", { name: "Run critic" }).click();
    const apply = panel.getByRole("button", { name: "Apply findings" });
    await apply.waitFor(poll);
    expect(await offer.count()).toBe(0);
    expect(readFileSync(projectFile, "utf8")).toBe(kept);
    expect(await panel.getByRole("region", { name: "Agent run review" }).count()).toBe(0);
    const args = JSON.parse(readFileSync(join(binDir, "runs.log"), "utf8").trim().split("\n").at(-1)!) as string[];
    expect(args[args.indexOf("--append-system-prompt") + 1]).toContain("This run is read-only");

    await apply.click();
    expect(await composer.inputValue()).toMatch(/^Apply these critic findings[^]*\[major\] Slide 1 \(hero\)/);
    await page.close();
  });

  it.runIf(canCompare)("shows the load error when the project file breaks during a comparison", async () => {
    const hold = join(binDir, "hold-concepts");
    writeFileSync(hold, "");
    const good = readFileSync(projectFile, "utf8");
    onTestFinished(() => {
      rmSync(hold, { force: true });
      writeFileSync(projectFile, good);
    });
    const runs = () => (existsSync(join(binDir, "runs.log")) ? readFileSync(join(binDir, "runs.log"), "utf8").trim().split("\n").length : 0);
    const runsBefore = runs();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    await page.waitForSelector("canvas");
    await page.getByRole("button", { name: "Agent panel", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Agent", exact: true });
    await panel.getByRole("button", { name: "Make it sell" }).click();
    await panel.getByRole("button", { name: "Compare", exact: true }).click();
    await expect.poll(runs, poll).toBe(runsBefore + 1);

    writeFileSync(projectFile, "{");
    rmSync(hold);
    await page.getByText("Project file is not valid JSON", { exact: false }).waitFor(poll);

    writeFileSync(projectFile, good);
    await page.getByRole("button", { name: "Retry" }).click();
    await page.waitForSelector("canvas");
    await page.close();
  });

  const probes = [304, 500, 404, 200, "timeout", "stalled reload", "failed reload"] as const;
  it.each(probes)("preserves Undo and releases saves after an interrupted comparison (%s)", async (status) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const saved = readFileSync(projectFile);
    onTestFinished(async () => {
      await page.close();
      writeFileSync(projectFile, saved);
    });
    if (!canCompare) await offerClaudeComparison(page);
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    await page.waitForSelector("canvas");
    const before = screenCount(projectFile);
    await duplicateScreen(page);
    await expect.poll(() => screenCount(projectFile), poll).toBe(before + 1);
    await page.getByRole("button", { name: "Agent panel", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Agent", exact: true });
    const composer = panel.getByRole("textbox", { name: "Message to Claude Code" });
    let interrupted = false;
    let checkedProjectId: string | undefined;
    let reloads = 0;
    const changed = status === 200 || status === "stalled reload" || status === "failed reload";
    await page.route("**/api/project", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const headers = route.request().headers();
      // Let one background poll retry the same stalled full load.
      const retry = status === "stalled reload" && reloads === 1;
      if (interrupted && headers["if-none-match"] && ((!checkedProjectId && headers["x-project-id"]) || retry)) {
        checkedProjectId ??= headers["x-project-id"]!;
        if (status === "timeout") return;
        // The probe saw a change, but the file is back at the loaded revision by the full GET.
        if (changed) return route.fulfill({
          status: 200,
          headers: { "x-project-id": checkedProjectId, etag: '"temporary"' },
          json: {},
        });
        return route.fulfill({ status });
      }
      if (!headers["if-none-match"]) {
        reloads += 1;
        if (checkedProjectId && status === "stalled reload") return;
        if (checkedProjectId && status === "failed reload") return route.fulfill({ status: 503 });
      }
      return route.continue();
    });
    await page.route("**/api/agents/session", (route) => {
      interrupted = true;
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: "" });
    });
    await panel.getByRole("button", { name: "Make it sell" }).click();
    await panel.getByRole("button", { name: "Compare", exact: true }).click();

    await panel.getByText("The connection to the agent run was lost.").waitFor(poll);
    await expect.poll(async () => checkedProjectId && await composer.isVisible() && await composer.isEnabled(), poll).toBe(true);
    if (status === "stalled reload") await expect.poll(() => reloads, poll).toBe(2);
    await page.getByRole("button", { name: "Undo", exact: true }).click(poll);
    await expect.poll(() => screenCount(projectFile), poll).toBe(before);
    expect(reloads).toBe(status === "stalled reload" ? 2 : changed ? 1 : 0);
  });

  it("keeps the new project's pending save when the old comparison check arrives", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    onTestFinished(() => page.close());
    if (!canCompare) await offerClaudeComparison(page);
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    await page.waitForSelector("canvas");
    // Projects and back first, so history can leave the editor without unloading the page. The rail
    // blocks Projects during a run, but the browser's own navigation does not.
    await page.getByRole("button", { name: "Projects", exact: true }).click();
    await page.getByRole("button", { name: "New project" }).waitFor(poll);
    await page.goBack();
    await page.waitForSelector("canvas");
    await page.getByRole("button", { name: "Agent panel", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Agent", exact: true });
    await page.route("**/api/agents/session", (route) => route.fulfill({
      status: 200, contentType: "text/event-stream", body: "",
    }));
    let answer: (() => Promise<void>) | null = null;
    let reloads = 0;
    await page.route("**/api/project", async (route) => {
      const request = route.request();
      if (request.method() !== "GET") return route.continue();
      if (!request.headers()["if-none-match"]) reloads += 1;
      if (request.headers()["if-none-match"] && request.headers()["x-project-id"] && !answer) {
        answer = () => route.fulfill({
          status: 404, headers: { "x-project-id": request.headers()["x-project-id"]! }, json: { error: "gone" },
        });
        return;
      }
      return route.continue();
    });
    await panel.getByRole("button", { name: "Make it sell" }).click();
    await panel.getByRole("button", { name: "Compare", exact: true }).click();
    await expect.poll(() => answer !== null, poll).toBe(true);
    await page.goForward();
    await page.getByRole("button", { name: "New project" }).click(poll);
    const dialog = page.getByRole("dialog", { name: "Create a managed project" });
    await dialog.getByLabel("Project name").fill("After comparison");
    await dialog.getByRole("button", { name: "Create project", exact: true }).click();
    await page.waitForURL(/\/editor\/project_[^/?]+$/, poll);
    await page.waitForSelector("canvas");
    const id = new URL(page.url()).pathname.split("/").at(-1)!;
    const project = join(dataRoot, "projects", id, "app-store-screenshots.json");
    const before = screenCount(project);
    const initialLoads = reloads;
    await duplicateScreen(page);
    await answer!();

    await expect.poll(() => screenCount(project), poll).toBe(before + 1);
    expect(reloads).toBe(initialLoads);
    expect(await page.getByRole("button", { name: "Undo", exact: true }).isEnabled()).toBe(true);
  });

  it("returns a refused comparison to the composer, where it can be sent as an edit", async () => {
    writeFileSync(join(binDir, "release"), "");
    // Earlier tests keep the rename the fake agent makes; undo it here so this edit changes something.
    const kept = readFileSync(projectFile, "utf8");
    writeFileSync(projectFile, kept.replaceAll('"Agent Hero"', '"Hero"'));
    onTestFinished(() => {
      writeFileSync(projectFile, kept);
    });
    const runs = () => (existsSync(join(binDir, "runs.log")) ? readFileSync(join(binDir, "runs.log"), "utf8").trim().split("\n").length : 0);
    const runsBefore = runs();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    if (!canCompare) await offerClaudeComparison(page);
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    await page.waitForSelector("canvas");
    await page.getByRole("button", { name: "Agent panel", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Agent", exact: true });
    await page.route("**/api/agents/session", (route) => route.fulfill({
      status: 409,
      json: { code: "comparison-unavailable", error: "Comparing concepts needs a read-only run." },
    }), { times: 1 });
    await panel.getByRole("button", { name: "Make it sell" }).click();
    const attach = async (name: string) => {
      await panel.locator('input[type="file"]').setInputFiles({ name, mimeType: "image/png", buffer: Buffer.from(PNG_BASE64, "base64") });
      await panel.getByRole("button", { name: `Remove ${name}` }).waitFor(poll);
    };
    await attach("original.png");
    await panel.getByRole("button", { name: "Compare", exact: true }).click();
    await panel.getByText("Comparing concepts needs a read-only run", { exact: false }).waitFor(poll);
    expect(runs()).toBe(runsBefore);

    const composer = panel.getByRole("textbox", { name: "Message to Claude Code" });
    await composer.fill("Next request");
    await attach("next.png");
    page.once("dialog", (dialog) => void dialog.dismiss());
    await panel.getByRole("button", { name: "Retry" }).click();
    expect(await composer.inputValue()).toBe("Next request");
    expect(await panel.getByRole("button", { name: "Remove next.png" }).isVisible()).toBe(true);

    page.once("dialog", (dialog) => void dialog.accept());
    await panel.getByRole("button", { name: "Retry" }).click();
    await panel.getByRole("button", { name: "Remove original.png" }).waitFor(poll);
    expect(await panel.getByRole("button", { name: "Remove next.png" }).count()).toBe(0);
    const planning = panel.getByRole("checkbox", { name: /Compare concepts first/ });
    expect(await planning.isChecked()).toBe(true);
    await planning.uncheck(poll);
    expect(await composer.inputValue()).toContain("for its destination");
    await panel.getByRole("button", { name: "Send", exact: true }).click();
    const review = panel.getByRole("region", { name: "Agent run review" });
    await review.waitFor(poll);
    expect(runs()).toBe(runsBefore + 1);
    await review.getByRole("button", { name: "Undo run" }).click();
    await review.waitFor({ state: "detached" });
    await page.close();
  });

  it("hands a concept to Codex only on Send and resets generation after one edit", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await enablePitchFixture(page);
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    await page.waitForSelector("canvas");
    await page.getByRole("button", { name: "Agent panel", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Agent", exact: true });
    await panel.getByRole("button", { name: "Make it sell" }).click();
    await panel.getByRole("button", { name: "Compare", exact: true }).click();
    await panel.getByRole("button", { name: "In motion" }).click();
    const dialog = page.getByRole("dialog", { name: "Choose a creative direction" });
    await dialog.getByRole("button", { name: "Illustrate with Codex" }).click();
    const toggle = panel.getByRole("checkbox", { name: /Illustrate with Codex/ });
    expect(await toggle.isChecked()).toBe(true);
    const composer = panel.getByRole("textbox", { name: "Message to Codex" });
    expect(await panel.getByRole("region", { name: "Use Codex at your own risk" }).count()).toBe(0);
    expect(await composer.inputValue()).toContain("A small van");
    const argv = join(binDir, "codex-args.json");
    expect(existsSync(argv)).toBe(false);
    await composer.press("Enter");
    await panel.getByText(/No changes to the/).waitFor(poll);
    const args = JSON.parse(readFileSync(argv, "utf8")) as string[];
    expect(args[args.indexOf("image_generation") - 1]).toBe("--enable");
    expect(await toggle.isChecked()).toBe(false);
    await page.close();
  });
});
