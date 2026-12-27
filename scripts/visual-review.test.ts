// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { PNG } from "pngjs";
import { expect, it, onTestFinished } from "vitest";


async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "visual-review-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const base = join(root, "base");
  const head = join(root, "head");
  const report = join(root, "report");
  await mkdir(head);
  function run() {
    execFileSync(process.execPath, ["scripts/visual-review.mjs", base, head, report]);
    return readFile(join(report, "index.html"), "utf8");
  }
  return { base, head, report, run };
}

const small = PNG.sync.write(new PNG({ width: 1, height: 1, fill: true }));
const large = PNG.sync.write(new PNG({ width: 2, height: 3, fill: true }));

it("pairs relative paths and packages only changed, added and removed PNGs", async () => {
  const { base, head, report, run } = await fixture();
  for (const directory of [base, head]) {
    await mkdir(join(directory, "en-US", "phone"), { recursive: true });
    await writeFile(join(directory, "equal.png"), small);
    await writeFile(join(directory, "en-US", "phone", "hero.png"), directory === base ? small : large);
  }
  await writeFile(join(base, "removed.png"), small);
  await writeFile(join(head, "Sam's & Co.png"), large);
  await writeFile(join(head, "other.txt"), "ignored");
  if (process.platform !== "win32") {
    await symlink(join(base, "removed.png"), join(head, "linked.png"));
    await symlink(base, join(head, "linked-folder"));
  }
  const html = await run();
  expect(html).toContain("Changed 1 · Added 1 · Removed 1");
  expect(html).toContain("Changed · en-US/phone/hero.png");
  expect(html).toContain("Removed · removed.png");
  expect(html).toContain("Added · Sam's &amp; Co.png");
  expect(html).not.toMatch(/equal|linked|other.txt|https?:/);
  expect(html).toContain("Before · 1x1");
  expect(html).toContain("After · 2x3");
  const sources = [...html.matchAll(/src="([^"]+)"/g)].map((match) => match[1]);
  expect(sources).toHaveLength(4);
  expect((await readdir(report)).sort()).toEqual([...sources, "index.html"].sort());
  for (const source of sources) {
    expect(await readFile(join(report, source))).toEqual(source.endsWith("Before.png") ? small : large);
  }
});

it("shows the current export when the baseline is absent", async () => {
  const { head, run } = await fixture();
  await writeFile(join(head, "hero.png"), small);
  const html = await run();
  expect(html).toContain("No baseline PNGs available");
  expect(html).toContain("Added · hero.png");
});

it("distinguishes empty exports from identical exports", async () => {
  const empty = await fixture();
  await mkdir(empty.base);
  expect(await empty.run()).toContain("No PNGs exported");
  const identical = await fixture();
  await mkdir(identical.base);
  await writeFile(join(identical.base, "hero.png"), small);
  const repacked = PNG.sync.write(PNG.sync.read(small), { deflateLevel: 0 });
  expect(repacked.equals(small)).toBe(false);
  await writeFile(join(identical.head, "hero.png"), repacked);
  expect(await identical.run()).toContain("No PNG changes");
});
