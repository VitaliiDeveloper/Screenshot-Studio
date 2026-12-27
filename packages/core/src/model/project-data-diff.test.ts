// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { diffProjectData, formatProjectDataChanges } from "./project-data-diff.js";

describe("diffProjectData", () => {
  it("lists removed, changed, and added fields in document order", () => {
    const before = { meta: { title: "App", schemaVersion: 0 }, layouts: [{ id: "a" }, { id: "b" }] };
    const after = { meta: { schemaVersion: 1, name: "App" }, layouts: [{ id: "a", mode: "isolated" }], fonts: [] };

    const changes = diffProjectData(before, after);

    expect(changes).toEqual([
      { kind: "removed", path: "meta.title", before: "App" },
      { kind: "changed", path: "meta.schemaVersion", before: 0, after: 1 },
      { kind: "added", path: "meta.name", after: "App" },
      { kind: "added", path: "layouts[0].mode", after: "isolated" },
      { kind: "removed", path: "layouts[1]", before: { id: "b" } },
      { kind: "added", path: "fonts", after: [] },
    ]);
    expect(formatProjectDataChanges(changes)).toEqual([
      '- meta.title: "App"',
      "~ meta.schemaVersion: 0 -> 1",
      '+ meta.name: "App"',
      '+ layouts[0].mode: "isolated"',
      '- layouts[1]: {"id":"b"}',
      "+ fonts: []",
    ]);
  });

  it("reports nothing for equal documents and quotes keys that are not identifiers", () => {
    expect(diffProjectData({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toEqual([]);
    expect(diffProjectData({ "x-y": 1 }, { "x-y": 2 })).toEqual([
      { kind: "changed", path: '["x-y"]', before: 1, after: 2 },
    ]);
    expect(diffProjectData(1, 2)).toEqual([{ kind: "changed", path: "(root)", before: 1, after: 2 }]);
  });
});
