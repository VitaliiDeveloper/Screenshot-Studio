// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile } from "node:fs/promises";
import { describe, it, expect } from "vitest";
import {
  parseProject,
  Project,
  ProjectValidationError,
  setPublishing,
} from "./index.js";
import { validProject } from "./schema-test-fixtures.js";

describe("publishing identifiers", () => {
  it("accepts app identifiers for every store and omits nothing on parse", () => {
    const project = {
      ...validProject(),
      publishing: { apple: { appId: "1234567890" }, google: { packageName: "com.example.app_2" }, microsoft: { storeId: "9NBLGGH4R315" } },
    };
    expect(parseProject(project).publishing).toEqual(project.publishing);
    expect(parseProject({ ...validProject(), publishing: {} }).publishing).toEqual({});
  });

  it.each([
    ["an unknown store", { amazon: { appId: "1" } }],
    ["a credential next to the identifier", { google: { packageName: "com.example.app", serviceAccount: "key.json" } }],
    ["a package name that is a path", { google: { packageName: "com.example/../edits" } }],
    ["a single-segment package name", { google: { packageName: "example" } }],
    ["a non-numeric Apple app id", { apple: { appId: "com.example.app" } }],
    ["a lowercase Microsoft Store ID", { microsoft: { storeId: "9nblggh4r315" } }],
    ["a Microsoft Store ID of the wrong length", { microsoft: { storeId: "9NBLGGH4R31" } }],
    ["a Microsoft Store ID that is a path", { microsoft: { storeId: "9NBLGG/../12" } }],
    ["a Microsoft client secret next to the Store ID", { microsoft: { storeId: "9NBLGGH4R315", clientSecret: "s" } }],
  ])("rejects %s", (_case, publishing) => {
    expect(() => parseProject({ ...validProject(), publishing })).toThrow(ProjectValidationError);
  });

  it("parses the tracked publishing fixture with every store", async () => {
    const raw = await readFile(new URL("../../../../fixtures/publishing/app-store-screenshots.json", import.meta.url), "utf8");
    expect(Project.parse(JSON.parse(raw)).publishing).toEqual({
      apple: { appId: "1234567890" },
      google: { packageName: "com.example.screenshots" },
      microsoft: { storeId: "9NBLGGH4R315" },
    });
  });

  it("sets, clears and drops the block through setPublishing", () => {
    const base = Project.parse(validProject());
    const google = setPublishing(base, { google: { packageName: "com.example.app" } });
    expect(google.publishing).toEqual({ google: { packageName: "com.example.app" } });
    expect(setPublishing(google, { google: { packageName: "com.example.app" } })).toBe(google);
    const both = setPublishing(google, { apple: { appId: "42" } });
    expect(both.publishing).toEqual({ google: { packageName: "com.example.app" }, apple: { appId: "42" } });
    const cleared = setPublishing(setPublishing(both, { google: null }), { apple: null });
    expect(cleared).toEqual(base);
    expect("publishing" in cleared).toBe(false);
    expect(() => setPublishing(base, { google: { packageName: "bad" } })).toThrow();
  });

  it("sets and clears the Microsoft Store ID independently of the other stores", () => {
    const base = Project.parse(validProject());
    const google = setPublishing(base, { google: { packageName: "com.example.app" } });
    const both = setPublishing(google, { microsoft: { storeId: "9NBLGGH4R315" } });
    expect(both.publishing).toEqual({ google: { packageName: "com.example.app" }, microsoft: { storeId: "9NBLGGH4R315" } });
    expect(setPublishing(both, { microsoft: null })).toEqual(google);
    expect(() => setPublishing(base, { microsoft: { storeId: "app-1" } })).toThrow(/Microsoft Store ID must be the 12-character Store ID/);
  });
});
