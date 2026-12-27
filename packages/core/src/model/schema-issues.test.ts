// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, it, expect } from "vitest";
import {
  parseProject,
  Project,
  ProjectValidationError,
  readableProjectError,
} from "./index.js";
import { setRawFonts, validProject } from "./schema-test-fixtures.js";

describe("Project validation issue contracts", () => {
  const cases = [
    {
      category: "screen variants",
      mutate(project: ReturnType<typeof validProject>) {
        project.layouts[0]!.screens.push({
          ...structuredClone(project.layouts[0]!.screens[0]!),
          id: "s2",
          variantOf: "s1",
        } as never);
      },
      expected: [{
        message: "variantOf requires storeTargetId",
        path: ["layouts", 0, "screens", 1],
      }],
    },
    {
      category: "locale direction",
      mutate(project: ReturnType<typeof validProject>) {
        project.layouts[0]!.screens.push({
          ...structuredClone(project.layouts[0]!.screens[0]!),
          id: "s2",
          direction: "rtl",
        } as never);
      },
      expected: [{
        message: 'all screens in locale "en" must use direction "ltr"',
        path: ["layouts", 0, "screens", 1, "direction"],
      }],
    },
    {
      category: "element ids",
      mutate(project: ReturnType<typeof validProject>) {
        project.layouts[0]!.screens[0]!.elements.push({
          ...structuredClone(project.layouts[0]!.screens[0]!.elements[0]!),
          id: "t1",
        });
      },
      expected: [{
        message: 'duplicate element id within screen: "t1"',
        path: ["layouts", 0, "screens", 0, "elements", 1, "id"],
      }],
    },
    {
      category: "font identities",
      mutate(project: ReturnType<typeof validProject>) {
        setRawFonts(project, [
          { family: "Inter", source: "uploaded", path: "assets/fonts/inter-a.ttf", weight: 400 },
          { family: "Inter", source: "google", path: "assets/fonts/inter-b.ttf", weight: 400 },
        ]);
      },
      expected: [{
        message: 'duplicate font family and weight: "Inter" 400',
        path: ["fonts", 1],
      }],
    },
  ];

  it.each(cases)("preserves $category issue messages and paths", ({ mutate, expected }) => {
    const project = validProject();
    mutate(project);

    const result = Project.safeParse(project);
    expect(result.success).toBe(false);
    if (result.success) throw new Error("expected project validation to fail");

    expect(result.error.issues.map(({ message, path }) => ({ message, path }))).toEqual(expected);
  });

  it("preserves issue order across project validators", () => {
    const project = validProject();
    project.layouts[0]!.screens.push({
      ...structuredClone(project.layouts[0]!.screens[0]!),
      id: "s2",
      variantOf: "s1",
      direction: "rtl",
    } as never);
    project.layouts[0]!.screens[0]!.elements.push({
      ...structuredClone(project.layouts[0]!.screens[0]!.elements[0]!),
      id: "t1",
    });
    setRawFonts(project, [
      { family: "Inter", source: "uploaded", path: "assets/fonts/inter-a.ttf", weight: 400 },
      { family: "Inter", source: "google", path: "assets/fonts/inter-b.ttf", weight: 400 },
    ]);

    const result = Project.safeParse(project);
    expect(result.success).toBe(false);
    if (result.success) throw new Error("expected project validation to fail");

    expect(result.error.issues.map(({ message, path }) => ({ message, path }))).toEqual([
      {
        message: "variantOf requires storeTargetId",
        path: ["layouts", 0, "screens", 1],
      },
      {
        message: 'all screens in locale "en" must use direction "ltr"',
        path: ["layouts", 0, "screens", 1, "direction"],
      },
      {
        message: 'duplicate element id within screen: "t1"',
        path: ["layouts", 0, "screens", 0, "elements", 1, "id"],
      },
      {
        message: 'duplicate font family and weight: "Inter" 400',
        path: ["fonts", 1],
      },
    ]);
  });
});

describe("readableProjectError", () => {
  it("formats a raw schema failure with the issue list parseProject reports", () => {
    const invalid = { ...validProject(), preferredExportLayoutId: 42 };
    const raw = Project.safeParse(invalid).error!;
    const expected = (() => {
      try { parseProject(invalid); } catch (error) { return error as ProjectValidationError; }
      throw new Error("expected parseProject to throw");
    })();

    const readable = readableProjectError(raw) as ProjectValidationError;

    expect(readable).toBeInstanceOf(ProjectValidationError);
    expect(readable.issues).toBe(expected.issues);
    expect(readable.message).toBe(`Schema validation failed:\n${expected.issues}`);
  });

  it("returns any other error unchanged", () => {
    const other = new Error("not a schema failure");
    expect(readableProjectError(other)).toBe(other);
  });
});
