// SPDX-License-Identifier: Apache-2.0
import { register } from "tsx/esm/api";
import { createHash } from "node:crypto";
import { cpSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { PNG } from "pngjs";
register();
const { Project } = await import("../packages/core/src/model/schema.ts");
import { tasks, exportName } from "./tasks.mjs";

const documentName = "app-store-screenshots.json";
const notes = "Approved. Keep this review note.\n";

function source(task) {
  return fileURLToPath(new URL('../examples/' + task.example, import.meta.url));
}

export function baseline(task) {
  const project = JSON.parse(readFileSync(join(source(task), documentName), "utf8"));
  task.prepare?.(project);
  Project.parse(project);
  return project;
}

export function setup(task, directory) {
  const project = baseline(task);
  mkdirSync(directory);
  cpSync(join(source(task), "assets"), join(directory, "assets"), { recursive: true });
  writeFileSync(join(directory, documentName), JSON.stringify(project, null, 2) + "\n");
  if (task.id === "resume-export") {
    mkdirSync(join(directory, "export"));
    writeFileSync(join(directory, "export/review.txt"), notes);
  }
  return task.prompt + " Change only what was requested in this project. Preserve all unrelated files and fields.";
}

function files(directory, prefix = "", result = {}) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (path === documentName) continue;
    if (entry.isDirectory()) files(join(directory, entry.name), path + "/", result);
    else result[path] = entry.isFile() ? createHash("sha256").update(readFileSync(join(directory, entry.name))).digest("hex") : null;
  }
  return result;
}

function exportReady(directory) {
  try {
    const { width, height, data } = PNG.sync.read(readFileSync(join(directory, exportName)));
    if (width !== 1920 || height !== 1080) return false;
    const colors = new Set();
    for (let offset = 0; offset < data.length; offset += 4) {
      if (data[offset + 3] !== 255) return false;
      if (colors.size < 256) colors.add(data.readUInt32BE(offset));
    }
    return colors.size === 256;
  } catch {
    return false;
  }
}

export function field(project, path) {
  const [id, ...keys] = path.split(".");
  const key = keys.pop();
  const { screens } = project.layouts[0];
  const elements = screens.flatMap(screen => screen.elements);
  const objects = [...project.layouts, ...screens, ...elements, ...elements.flatMap(element => element.children ?? [])];
  let owner = id === "meta" ? project.meta : objects.find(object => object.id === id);
  for (const segment of keys) owner = owner?.[segment];
  return { owner, key };
}

export function check(task, directory) {
  const original = baseline(task);
  const expectedFiles = files(join(source(task), "assets"), "assets/");
  if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) throw new Error("Expected a project directory");
  const actualFiles = files(directory);
  let outcome = true;
  if (task.id === "resume-export") {
    expectedFiles["export/review.txt"] = createHash("sha256").update(notes).digest("hex");
    outcome = !!actualFiles[exportName] && exportReady(directory);
    delete actualFiles[exportName];
  }
  const changedFiles = [...new Set([...Object.keys(expectedFiles), ...Object.keys(actualFiles)])]
    .filter(path => expectedFiles[path] !== actualFiles[path]);
  const path = join(directory, documentName);
  let actual;
  try {
    if (!lstatSync(path).isFile()) throw new Error();
    actual = JSON.parse(readFileSync(path, "utf8"));
    Project.parse(actual);
  } catch {
    return { success: false, outcome: false, collateral: null, changedFiles, error: "Missing or invalid project" };
  }
  for (const [name, value] of Object.entries(task.changes)) {
    const { owner, key } = field(actual, name);
    if (!owner || owner[key] !== value) outcome = false;
    if (owner && typeof owner === "object") owner[key] = field(original, name).owner[key];
  }
  const collateral = changedFiles.length > 0 || !isDeepStrictEqual(actual, original);
  return { success: outcome && !collateral, outcome, collateral, changedFiles };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, id, directory, seconds, usd] = process.argv.slice(2);
  const task = tasks.find(candidate => candidate.id === id);
  if (command === "list") {
    for (const item of tasks) console.log(item.id, item.prompt);
  } else if (command === "setup" && task && directory) {
    console.log(setup(task, directory));
  } else if (command === "check" && task && directory && [seconds, usd].every(value => value?.trim() && Number.isFinite(Number(value)) && Number(value) >= 0)) {
    const score = check(task, directory);
    console.log(JSON.stringify({ id, seconds: Number(seconds), usd: Number(usd), ...score }));
    if (!score.success) process.exitCode = 1;
  } else {
    console.error("Expected list | setup <id> <new-directory> | check <id> <directory> <seconds> <usd>");
    process.exitCode = 2;
  }
}
