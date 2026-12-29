// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import console from "node:console";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const exampleProjects = [
  "examples/budget-planner/app-store-screenshots.json",
  "examples/connected-launch/app-store-screenshots.json",
  "examples/parcel-tracker/app-store-screenshots.json",
  "examples/pasta-night/app-store-screenshots.json",
  "examples/rtl-delivery/app-store-screenshots.json",
];
const requiredFiles = [
  "LICENSE",
  "LICENSES/Apache-2.0.txt",
  "NOTICE",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "CHANGELOG.md",
  ".github/PULL_REQUEST_TEMPLATE.md",
  ".github/ISSUE_TEMPLATE/bug_report.yml",
  ".github/ISSUE_TEMPLATE/feature_request.yml",
  ".github/ISSUE_TEMPLATE/config.yml",
  "docs/releasing.md",
  "examples/README.md",
  ...exampleProjects,
  "skills/screenshot-studio/SKILL.md",
];

/** Feature guides the README must link so each capability has one place that explains it. */
const readmeFeatureGuides = [
  "docs/install.md",
  "docs/project-format.md",
  "docs/packs.md",
  "docs/agents.md",
  "docs/upload.md",
  "docs/ci.md",
  "docs/device-frames.md",
  "docs/capture.md",
  "docs/localization.md",
  "docs/typography.md",
  "docs/mcp.md",
  "docs/microsoft-store-upload.md",
  "docs/agents-windows.md",
  "docs/comparison.md",
];

/**
 * Pages outside `docs/` whose `screenshots` commands and flags must exist in the CLI; every
 * `docs/*.md` page is added by `commandCheckedPaths`. The agent guide ships with the CLI and is the
 * workflow contract editor-started agents follow, so a drifted command there fails a run.
 */
const commandCheckedDocs = [
  "README.md",
  "examples/README.md",
  "packages/cli/README.md",
  "packages/cli/src/project-agent-guide.md",
  "skills/screenshot-studio/SKILL.md",
  "skills/screenshot-studio/references/art-direction.md",
  "skills/screenshot-studio/references/critic.md",
  "skills/screenshot-studio/references/translation.md",
];

/** Every page whose documented `screenshots` invocations are checked against the CLI parser. */
export async function commandCheckedPaths(root) {
  const docs = (await readdir(join(root, "docs")))
    .filter((name) => name.endsWith(".md"))
    .sort()
    .map((name) => `docs/${name}`);
  return [...commandCheckedDocs, ...docs];
}

function assertIncludes(source, expected, label) {
  if (!source.includes(expected)) throw new Error(`${label} is missing: ${expected}`);
}

function quotedNames(text) {
  return [...text.matchAll(/"([\w-]+)"/g)].map((match) => match[1]);
}

/**
 * Reads the command and flag tables from `packages/cli/src/command-flags.ts` source, so the docs are
 * checked against the flags the CLI parser actually accepts.
 */
export function parseCommandFlagSpecs(source) {
  const start = source.indexOf("export const COMMAND_FLAG_SPECS = {");
  const end = source.indexOf("} as const", start);
  if (start === -1 || end === -1) throw new Error("Cannot find COMMAND_FLAG_SPECS in command-flags.ts");
  const block = source.slice(source.indexOf("{", start) + 1, end);
  const keys = [...block.matchAll(/^ {2}("?)([\w-]+)\1:\s*\{/gm)];
  const commands = new Map();
  keys.forEach((match, index) => {
    const segment = block.slice(match.index + match[0].length, keys[index + 1]?.index ?? block.length);
    commands.set(match[2], new Set(quotedNames(segment)));
  });
  const launch = source.match(/LAUNCH_FLAG_SPEC: CommandFlagSpec = (\{[^\n]*\});/);
  if (!launch) throw new Error("Cannot find LAUNCH_FLAG_SPEC in command-flags.ts");
  if (commands.size < 10) throw new Error(`Parsed only ${commands.size} commands from command-flags.ts`);
  return { commands, launch: new Set(quotedNames(launch[1])) };
}

function normalizeInvocation(text) {
  return text
    .trim()
    .replace(/^\$\s+/, "")
    .replace(/^npx\s+(?:-y\s+)?@screenshot-studio\/cli\b/, "screenshots")
    .replace(/^ss-studio\b/, "screenshots");
}

function isInvocation(text) {
  return /^screenshots(?:\s|$)/.test(text);
}

/**
 * An inline span written relative to `screenshots`, as the agent guide and the MCP tool tables do
 * (`font apply <family> --locale <l>`): its first word is a CLI command and it passes a flag.
 */
function bareInvocation(text, commands) {
  if (!commands) return undefined;
  const span = text.trim();
  return commands.has(span.split(/\s+/)[0]) && /\s\[?--[\w-]/.test(span) ? `screenshots ${span}` : undefined;
}

/**
 * Every `screenshots` (or `ss-studio`, or `npx @screenshot-studio/cli`) invocation in fenced shell
 * blocks and inline code spans. Fenced lines join `\` continuations and drop trailing `#` comments.
 * With `commands`, inline spans that start with one of those command names and pass a flag count
 * too; fenced lines never do, since a shell line such as `export NAME=value` is not one.
 */
export function documentedInvocations(markdown, commands) {
  const invocations = [];
  let fence;
  let pending = "";
  for (const rawLine of markdown.split(/\r?\n/)) {
    const marker = rawLine.match(/^\s*(`{3,}|~{3,})/);
    if (marker) {
      fence = fence === undefined ? marker[1][0] : marker[1][0] === fence ? undefined : fence;
      pending = "";
      continue;
    }
    if (fence !== undefined) {
      const line = pending + rawLine;
      if (/\\\s*$/.test(line)) {
        pending = line.replace(/\\\s*$/, " ");
        continue;
      }
      pending = "";
      const command = line.replace(/\s#.*$/, "");
      for (const segment of command.split(/&&|\|\||;|\s\|\s/)) {
        const invocation = normalizeInvocation(segment);
        if (isInvocation(invocation)) invocations.push(invocation);
      }
      continue;
    }
    for (const span of rawLine.matchAll(/`([^`]+)`/g)) {
      const invocation = normalizeInvocation(span[1]);
      const bare = isInvocation(invocation) ? invocation : bareInvocation(span[1], commands);
      if (bare) invocations.push(bare);
    }
  }
  return invocations;
}

const GLOBAL_FLAGS = new Set(["help", "version"]);

/** Returns why a documented invocation would be rejected by the CLI parser, or undefined. */
export function invocationProblem(invocation, specs) {
  const tokens = invocation.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  const command = tokens[1];
  if (command === undefined || /^[<[]/.test(command)) return undefined;
  let allowed;
  let rest = tokens.slice(1);
  if (command.startsWith("--") || /^(?:\.|\/|~|[A-Za-z]:[\\/])/.test(command)) {
    allowed = specs.launch;
  } else {
    allowed = specs.commands.get(command);
    if (!allowed) return `unknown command "${command}"`;
    rest = tokens.slice(2);
  }
  for (const raw of rest) {
    if (raw === "--" || raw === ">" || raw.startsWith(">")) break;
    // `[--built-in|--pack]` lists alternatives; a Markdown table cell escapes the bar as `\|`.
    for (const alternative of raw.replace(/^[[(]+/, "").replace(/[\]),.]+$/, "").split(/\\?\|/)) {
      const token = alternative.replace(/^[[(]+/, "").replace(/[\]),.]+$/, "");
      if (!token.startsWith("--") || token === "--" || token.includes("<")) continue;
      const flag = token.slice(2).split("=")[0];
      if (!GLOBAL_FLAGS.has(flag) && !allowed.has(flag)) {
        return command.startsWith("--") || allowed === specs.launch
          ? `unknown option --${flag} for the editor launch`
          : `unknown option --${flag} for "${command}"`;
      }
    }
  }
  return undefined;
}

/** Heading anchors as GitHub renders them, plus explicit `id`/`name` anchors. */
export function markdownAnchors(markdown) {
  const anchors = new Set();
  const seen = new Map();
  let fence;
  for (const line of markdown.split(/\r?\n/)) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker) {
      fence = fence === undefined ? marker[1][0] : marker[1][0] === fence ? undefined : fence;
      continue;
    }
    if (fence !== undefined) continue;
    for (const explicit of line.matchAll(/\b(?:id|name)="([^"]+)"/g)) anchors.add(explicit[1]);
    const heading = line.match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
    if (!heading) continue;
    const text = heading[1].replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*]/g, "");
    const base = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replace(/ /g, "-");
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }
  return anchors;
}

/** Relative link and image targets outside fenced code. */
export function relativeLinkTargets(markdown) {
  const targets = [];
  let fence;
  for (const line of markdown.split(/\r?\n/)) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker) {
      fence = fence === undefined ? marker[1][0] : marker[1][0] === fence ? undefined : fence;
      continue;
    }
    if (fence !== undefined) continue;
    const prose = line.replace(/`[^`]*`/g, "");
    const found = [
      ...[...prose.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map((match) => match[1]),
      ...[...prose.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)].map((match) => match[1]),
      ...[...prose.matchAll(/<source\b[^>]*\bsrcset="([^"\s,]+)"/g)].map((match) => match[1]),
    ];
    for (const target of found) {
      if (!/^[a-z][a-z0-9+.-]*:/i.test(target)) targets.push(target);
    }
  }
  return targets;
}

/** Returns a problem for each relative link of `path` whose file or heading anchor is missing. */
export async function linkProblems(root, path, markdown) {
  const problems = [];
  const anchorCache = new Map();
  const anchorsOf = async (file) => {
    if (!anchorCache.has(file)) anchorCache.set(file, markdownAnchors(await readFile(file, "utf8")));
    return anchorCache.get(file);
  };
  for (const target of relativeLinkTargets(markdown)) {
    const [rawPath, anchor] = target.split("#");
    const file = rawPath ? resolve(root, dirname(path), decodeURIComponent(rawPath)) : resolve(root, path);
    const info = await stat(file).catch(() => undefined);
    if (!info) {
      problems.push(`${path} links a missing file: ${target}`);
      continue;
    }
    if (anchor && info.isFile() && file.endsWith(".md") && !(await anchorsOf(file)).has(anchor)) {
      problems.push(`${path} links a missing heading: ${target}`);
    }
  }
  return problems;
}

async function main() {
  const schemaSource = await readFile(join(repoRoot, "packages/core/src/model/schema.ts"), "utf8");
  const schemaVersionMatch = schemaSource.match(/export const SCHEMA_VERSION = (\d+);/);
  if (!schemaVersionMatch) throw new Error("Cannot resolve the enforced schema version");
  const currentSchemaVersion = Number(schemaVersionMatch[1]);
  const { version } = JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8"));
  const candidateArchive = `screenshot-studio-cli-${version}.tgz`;

  for (const path of requiredFiles) {
    const info = await stat(join(repoRoot, path));
    if (!info.isFile() || info.size === 0) throw new Error(`Required community file is empty: ${path}`);
  }

  const readme = await readFile(join(repoRoot, "README.md"), "utf8");
  assertIncludes(readme, "npm install --global @screenshot-studio/cli", "README npm install");
  assertIncludes(readme, "source-available editor", "README product positioning");
  assertIncludes(readme, "product marketing screenshots", "README product category");
  assertIncludes(readme, "docs/agents.md#make-a-landing-page-image", "README Web example");
  assertIncludes(readme, "Microsoft Store", "README Microsoft Store support");
  assertIncludes(readme, "## Features", "README feature list");
  assertIncludes(readme, `strict schema v${currentSchemaVersion}`, "README current schema status");
  assertIncludes(readme, "packages/cli/README.md", "README link to the CLI reference");
  for (const guide of readmeFeatureGuides) assertIncludes(readme, `](${guide}`, "README feature guide link");
  if (readme.indexOf("## Quick start") > readme.indexOf("## Features")) {
    throw new Error("README must lead with the quick start, before the feature list");
  }
  for (const legacyDoc of [
    "docs/roadmap.md",
    "docs/vision.md",
    "docs/release-readiness.md",
    "docs/phase9-closure.md",
  ]) {
    if (readme.includes(legacyDoc)) throw new Error(`README still links legacy documentation: ${legacyDoc}`);
  }

  // The README stays a short overview; setup, platform, and source-build details live on the pages it links.
  const install = await readFile(join(repoRoot, "docs/install.md"), "utf8");
  assertIncludes(install, "## Platform support", "install guide platform support");
  assertIncludes(install, "Windows 11 24H2", "install guide Windows Agent panel requirement");
  const contributing = await readFile(join(repoRoot, "CONTRIBUTING.md"), "utf8");
  assertIncludes(contributing, "https://github.com/VitaliiDeveloper/Screenshot-Studio.git", "CONTRIBUTING source install");
  assertIncludes(contributing, ".\\run.ps1", "CONTRIBUTING PowerShell source scripts");
  assertIncludes(contributing, candidateArchive, "CONTRIBUTING candidate artifact");

  const examplesReadme = await readFile(join(repoRoot, "examples/README.md"), "utf8");
  const examplesSchemaVersion = examplesReadme.match(/\bstrict v(\d+) documents\b/i);
  if (!examplesSchemaVersion || Number(examplesSchemaVersion[1]) !== currentSchemaVersion) {
    throw new Error(`Examples README must describe the current strict v${currentSchemaVersion} schema`);
  }
  if (/\b(?:post-)?phase\s+\d/i.test(examplesReadme)) {
    throw new Error("Examples README still uses a numbered phase model");
  }

  for (const path of [
    "README.md",
    "AGENTS.md",
    "RULES.md",
    "docs/architecture.md",
    "docs/editor.md",
    "docs/testing.md",
    "docs/releasing.md",
  ]) {
    const source = await readFile(join(repoRoot, path), "utf8");
    if (/\b(?:post-)?phase\s+\d/i.test(source)) {
      throw new Error(`Current contract documentation still uses a numbered phase model: ${path}`);
    }
  }

  const security = await readFile(join(repoRoot, "SECURITY.md"), "utf8");
  assertIncludes(security, "security/advisories/new", "private vulnerability reporting");
  assertIncludes(security, "Current `main` branch", "current supported security surface");

  const releasing = await readFile(join(repoRoot, "docs/releasing.md"), "utf8");
  assertIncludes(releasing, "requires explicit owner authorization", "release authorization boundary");
  assertIncludes(releasing, candidateArchive, "release candidate artifact");
  assertIncludes(releasing, "--pack-destination ../../../artifacts", "release artifact destination");
  assertIncludes(releasing, "SHA-512 SRI", "release integrity algorithm");
  assertIncludes(
    releasing,
    `npm publish ./artifacts/${candidateArchive} --access public --dry-run --json`,
    "release exact-artifact integrity dry run",
  );

  // The export and screen contract lives in the CLI reference, which ships inside the npm package.
  const cliReadme = await readFile(join(repoRoot, "packages/cli/README.md"), "utf8");
  for (const [expected, label] of [
    ["Microsoft Store", "CLI README Microsoft Store support"],
    ["--store-specs <path>", "CLI README store-spec override"],
    ["persisted `storeTargetId`", "CLI README single-target precedence"],
    ["explicit persisted variants", "CLI README bundle variant behavior"],
    ["screen rm <id> --cascade", "CLI README screen cascade behavior"],
    ["## Capture from a Simulator or device", "CLI README capture reference"],
    ["## Translation jobs", "CLI README translate reference"],
    ["## MCP server", "CLI README MCP reference"],
    ["## Upload to the Microsoft Store", "CLI README Microsoft Store upload reference"],
    ["element bezel <screen> <bezel-image>", "CLI README bezel reference"],
    ["asset import <file> [--width <px>]", "CLI README SVG asset import reference"],
    ["store-key save --store microsoft --credentials <path>", "CLI README Microsoft store key"],
    ["--microsoft-store-id", "CLI README Microsoft Store ID"],
    ["FAT32", "CLI README Windows key folder refusal"],
  ]) {
    assertIncludes(cliReadme, expected, label);
  }
  const packagedRelativeLinks = relativeLinkTargets(cliReadme).filter((target) => !target.startsWith("#"));
  if (packagedRelativeLinks.length > 0) {
    throw new Error(`CLI README ships on npm and must not use repository-relative links: ${packagedRelativeLinks.join(", ")}`);
  }

  const skill = await readFile(join(repoRoot, "skills/screenshot-studio/SKILL.md"), "utf8");
  assertIncludes(skill, "Microsoft Store", "skill Microsoft Store support");
  assertIncludes(skill, "references/translation.md", "skill translation reference");
  assertIncludes(skill, "screenshots mcp", "skill MCP server");
  assertIncludes(skill, "Never run `screenshots upload`", "skill human-only upload boundary");

  const notice = await readFile(join(repoRoot, "NOTICE"), "utf8");
  assertIncludes(notice, "Copyright 2026 Vitalii Lavreniuk", "NOTICE copyright");
  const license = await readFile(join(repoRoot, "LICENSE"), "utf8");
  const editorReadme = await readFile(join(repoRoot, "packages/editor/README.md"), "utf8");
  for (const [path, content] of [
    ["LICENSE", license],
    ["NOTICE", notice],
    ["README.md", readme],
    ["CLI README", cliReadme],
    ["Editor README", editorReadme],
    ["CONTRIBUTING.md", contributing],
    ["SKILL.md", skill],
  ]) {
    assertIncludes(content, "Screenshot Studio Community License 1.0", `${path} license`);
  }

  for (const path of exampleProjects) {
    const project = JSON.parse(await readFile(join(repoRoot, path), "utf8"));
    if (project.meta?.schemaVersion !== currentSchemaVersion) {
      throw new Error(`Example is not authored as v${currentSchemaVersion}: ${path}`);
    }
  }

  const specs = parseCommandFlagSpecs(await readFile(join(repoRoot, "packages/cli/src/command-flags.ts"), "utf8"));
  const problems = [];
  let invocationCount = 0;
  const commandChecked = await commandCheckedPaths(repoRoot);
  for (const path of commandChecked) {
    const invocations = documentedInvocations(await readFile(join(repoRoot, path), "utf8"), specs.commands);
    invocationCount += invocations.length;
    for (const invocation of invocations) {
      const problem = invocationProblem(invocation, specs);
      if (problem) problems.push(`${path}: ${problem} in \`${invocation}\``);
    }
  }

  const docs = (await readdir(join(repoRoot, "docs"))).filter((name) => name.endsWith(".md")).map((name) => `docs/${name}`);
  const references = (await readdir(join(repoRoot, "skills/screenshot-studio/references"))).map(
    (name) => `skills/screenshot-studio/references/${name}`,
  );
  const linkChecked = ["README.md", "CHANGELOG.md", "CONTRIBUTING.md", "SECURITY.md", "examples/README.md", "packages/cli/README.md", "skills/screenshot-studio/SKILL.md", ...references, ...docs];
  for (const path of linkChecked) {
    problems.push(...(await linkProblems(repoRoot, path, await readFile(join(repoRoot, path), "utf8"))));
  }
  if (problems.length > 0) throw new Error(`Documentation problems:\n${problems.join("\n")}`);

  console.log(
    `Verified ${requiredFiles.length} community surfaces, ${invocationCount} documented commands in ${commandChecked.length} pages, and links in ${linkChecked.length} pages.`,
  );
  process.exitCode = 0;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invokedPath === fileURLToPath(import.meta.url)) await main();
