// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import ts from "typescript";
import { AREAS, EXTERNALS, GROUPS, RUNTIME_EDGES } from "./areas.mjs";
import { BLOB_URL, repoRoot } from "./locations.mjs";

function globToRegExp(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*");
  return new RegExp(pattern.endsWith("/") ? `^${escaped}` : `^${escaped}$`);
}

const matchers = AREAS.map((area) => ({ id: area.id, patterns: area.paths.map(globToRegExp) }));

export function areasOf(file) {
  return matchers.filter((m) => m.patterns.some((p) => p.test(file))).map((m) => m.id);
}

export function isGraphSource(file) {
  return (
    /^(apps\/web|packages)\//.test(file) &&
    /\.(ts|tsx)$/.test(file) &&
    !/\.d\.ts$|\.test\.|test-support|\/fixtures\//.test(file)
  );
}

function trackedFiles(root) {
  return execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\0")
    .filter(Boolean);
}

function resolveSpecifier(from, specifier, tracked, cliExports, coreExports) {
  const candidates = (base) => {
    const stem = base.replace(/\.(m?js|jsx)$/, "");
    return [base, `${stem}.ts`, `${stem}.tsx`, `${stem}/index.ts`, `${stem}/index.tsx`];
  };
  let options = [];
  if (specifier.startsWith(".")) options = candidates(posix.normalize(posix.join(posix.dirname(from), specifier)));
  else if (specifier.startsWith("@web/")) options = candidates(`apps/web/${specifier.slice(5)}`);
  else if (specifier.startsWith("@screenshot-studio/core/")) {
    const target = coreExports[`./${specifier.slice("@screenshot-studio/core/".length)}`];
    if (typeof target === "string") options = [posix.join("packages/core", target)];
  } else if (specifier.startsWith("@screenshot-studio/cli/")) {
    const target = cliExports[`./${specifier.slice("@screenshot-studio/cli/".length)}`];
    if (typeof target === "string") options = [posix.join("packages/cli", target)];
  }
  return options.find((option) => tracked.has(option));
}

export function buildGraph(root = repoRoot) {
  const files = trackedFiles(root);
  const tracked = new Set(files);
  const cliExports = JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf8")).exports ?? {};
  const coreExports = JSON.parse(readFileSync(join(root, "packages/core/package.json"), "utf8")).exports ?? {};
  const sources = files.filter(isGraphSource).sort();
  const unmapped = [];
  const ambiguous = [];
  const unresolved = [];
  const importers = new Map();

  for (const file of sources) {
    const owners = areasOf(file);
    if (owners.length === 0) unmapped.push(file);
    if (owners.length > 1) ambiguous.push(`${file}: ${owners.join(", ")}`);
    if (owners.length !== 1) continue;
    const text = readFileSync(join(root, file), "utf8");
    for (const { fileName } of ts.preProcessFile(text, true, true).importedFiles) {
      const resolved = resolveSpecifier(file, fileName, tracked, cliExports, coreExports);
      if (!resolved) {
        if (/^(\.|@web\/|@screenshot-studio\/)/.test(fileName)) unresolved.push(`${file}: ${fileName}`);
        continue;
      }
      const targets = areasOf(resolved);
      if (targets.length !== 1 || targets[0] === owners[0]) continue;
      const key = `${owners[0]}\u0000${targets[0]}`;
      if (!importers.has(key)) importers.set(key, new Set());
      importers.get(key).add(file);
    }
  }

  const nodes = [
    ...GROUPS.map((g) => ({ id: g.id, label: g.label, kind: "group", ...(g.parent ? { parent: g.parent } : {}) })),
    ...AREAS.map((a) => ({
      id: a.id,
      label: a.label,
      kind: "area",
      parent: a.group,
      description: a.description,
      paths: a.paths,
      doc: `${BLOB_URL}${a.doc}`,
    })),
    ...EXTERNALS.map((e) => ({ id: e.id, label: e.label, kind: "external", parent: "external", description: e.description })),
  ];
  const edges = [
    ...[...importers]
      .map(([key, set]) => {
        const [source, target] = key.split("\u0000");
        return { id: `import:${source}->${target}`, source, target, kind: "import", weight: set.size };
      })
      .sort((a, b) => a.id.localeCompare(b.id)),
    ...RUNTIME_EDGES.map((e) => ({
      id: `runtime:${e.source}->${e.target}`,
      source: e.source,
      target: e.target,
      kind: "runtime",
      label: e.label,
      evidence: e.evidence,
    })),
  ];
  return { nodes, edges, unmapped, ambiguous, unresolved };
}
