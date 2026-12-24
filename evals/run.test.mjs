// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
    assert.equal(check(task, directory).outcome, false);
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
      assert.equal(check(task, directory).success, false);
      const image = new PNG({ width: 1920, height: 1080 });
      image.data.fill(255);
      writeFileSync(path, PNG.sync.write(image, { colorType: 2 }));
      assert.equal(check(task, directory).success, false);
      for (let shade = 0; shade < 256; shade++) image.data[shade * 4] = shade;
      writeFileSync(path, PNG.sync.write(image, { colorType: 2 }));
    }
    save();
    assert.equal(check(task, directory).success, true);
    project.meta.name += " extra";
    save();
    assert.equal(check(task, directory).success, false);
    writeFileSync(join(directory, "unrelated.txt"), "extra");
    assert.deepEqual(check(task, directory).changedFiles, ["unrelated.txt"]);
  });
}
