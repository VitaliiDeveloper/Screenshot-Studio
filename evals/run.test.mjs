// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PNG } from "pngjs";
import { baseline, check, field, setup } from "./run.mjs";
import { exportName, tasks } from "./tasks.mjs";

test("the benchmark has 30 independent prompts", () => {
  assert.equal(tasks.length, 30);
  assert.equal(new Set(tasks.map(task => task.id)).size, 30);
  assert.equal(new Set(tasks.map(task => task.prompt)).size, 30);
});

for (const task of tasks) {
  test(task.id, context => {
    const root = mkdtempSync(join(tmpdir(), "agent-task-"));
    context.after(() => rmSync(root, { recursive: true, force: true }));
    const directory = join(root, "project");
    setup(task, directory);
    const reference = PNG.sync.write(new PNG({ width: 2, height: 2, fill: true }));
    const score = () => check(task, directory, () => reference);
    assert.equal(score().outcome, false);
    const project = baseline(task);
    const save = () => writeFileSync(join(directory, "app-store-screenshots.json"), JSON.stringify(project));
    for (const [name, value] of Object.entries(task.changes)) {
      const { owner, key } = field(project, name);
      assert.notEqual(owner[key], value, name);
      owner[key] = value;
    }
    if (task.id === "resume-export") {
      const path = join(directory, exportName);
      writeFileSync(path, "truncated");
      assert.equal(score().success, false);
      const image = new PNG({ width: 2, height: 2 });
      image.data.fill(255);
      writeFileSync(path, PNG.sync.write(image, { colorType: 2 }));
      assert.equal(score().success, false);
      writeFileSync(path, reference);
    }
    save();
    assert.equal(score().success, true);
    mkdirSync(join(directory, "extra"));
    assert.deepEqual(score().changedFiles, ["extra/"]);
    rmSync(join(directory, "extra"), { recursive: true });
    project.meta.name += " extra";
    save();
    assert.equal(score().success, false);
    writeFileSync(join(directory, "unrelated.txt"), "extra");
    assert.deepEqual(score().changedFiles, ["unrelated.txt"]);
  });
}
