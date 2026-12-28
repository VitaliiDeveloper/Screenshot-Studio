// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { DEFAULT_STORE_SPECS, findStoreTarget } from "@screenshot-studio/core/export";
import {
  Project,
  ensureStoreTargetVariant,
  setOutputFamilyScreenSetMode,
} from "@screenshot-studio/core/model";
import { file, sampleProject } from "./capture-import-test-fixtures.js";
import {
  applyCaptureImportPlan,
  assertCaptureImportConfirmation,
  discoverCaptureImport,
  planCaptureImport,
} from "./index.js";

describe("planCaptureImport", () => {
  it("uses runtime catalog labels in discovery summaries and generated screen names", () => {
    const specs = structuredClone(DEFAULT_STORE_SPECS);
    Object.assign(specs.platforms.apple, { label: "Custom Store" });
    Object.assign(specs.platforms.apple.families.iphone, { label: "Custom Phone" });
    const discovery = discoverCaptureImport({
      files: [file("apple/iphone/fr/02.png")],
      specs,
    });
    const plan = planCaptureImport({
      project: sampleProject(),
      layoutId: "default",
      destinationKind: "current-project",
      discovery,
      specs,
    });

    expect(discovery.summary.platforms).toEqual([{ id: "Custom Store", count: 1 }]);
    expect(discovery.summary.devices).toEqual([{ id: "Custom Store · Custom Phone", count: 1 }]);
    expect(plan.project.layouts[0]!.screens.at(-1)!.name).toBe("Custom Store · Custom Phone · fr · 02");
  });

  it("inherits Sync sizes for a new locale only when its sibling locales use it", () => {
    const source = sampleProject();
    const synchronized = setOutputFamilyScreenSetMode(
      source, "default", source.layouts[0]!.screens[0]!.id, "synchronized",
    );
    const discovery = discoverCaptureImport({ files: [file("apple/iphone/fr/01.png")] });
    const plan = (project: typeof source) => planCaptureImport({
      project, layoutId: "default", destinationKind: "current-project", discovery,
    });

    expect(plan(synchronized).project.layouts[0]!.screenSetPolicies).toContainEqual({
      platform: "apple", device: "iphone", locale: "fr", mode: "synchronized",
    });
    expect(plan(source).project.layouts[0]!.screenSetPolicies).toBeUndefined();
  });

  it("accepts only the exact server-planned confirmation fingerprint", () => {
    const plan = planCaptureImport({
      project: sampleProject(),
      layoutId: "default",
      destinationKind: "current-project",
      discovery: discoverCaptureImport({ files: [file("apple/iphone/en/01.png")] }),
    });

    expect(() => assertCaptureImportConfirmation(plan, plan.confirmationFingerprint)).not.toThrow();
    expect(() => assertCaptureImportConfirmation(plan, "0".repeat(64))).toThrow(/preview changed/i);
    expect(() => assertCaptureImportConfirmation(plan, undefined)).toThrow(/preview changed/i);
  });

  it("confirms a re-planned preview that adds exact-size variants to a synchronized family", () => {
    const synchronized = setOutputFamilyScreenSetMode(sampleProject(), "default", "apple-iphone-en-01", "synchronized");
    const target = findStoreTarget(DEFAULT_STORE_SPECS, "apple", "iphone", "6.5");
    const project = ensureStoreTargetVariant(synchronized, "default", "apple-iphone-en-01", target).project;
    const discovery = discoverCaptureImport({ files: [file("apple/iphone/en/home.png")] });
    const plan = () => planCaptureImport({
      project, layoutId: "default", destinationKind: "current-project", discovery,
    });

    const preview = plan();
    const replanned = plan();

    expect(replanned.project.layouts[0]!.screens.filter(({ variantOf }) => variantOf === "apple-iphone-en-home"))
      .toHaveLength(1);
    expect(() => assertCaptureImportConfirmation(replanned, preview.confirmationFingerprint)).not.toThrow();
    expect(() => applyCaptureImportPlan(project, replanned)).not.toThrow();
  });

  it("previews the explicit receiver with deterministic fresh IDs, paths, and a strict Project", () => {
    const project = sampleProject();
    const discovery = discoverCaptureImport({
      files: [
        file("apple/iphone/en/01.png"),
        file("apple/iphone/fr/02.png"),
        file("assets/icons/product.png", new Uint8Array([1, 2, 3])),
      ],
    });

    const first = planCaptureImport({
      project,
      layoutId: "default",
      destinationKind: "current-project",
      discovery,
    });
    const repeated = planCaptureImport({
      project: structuredClone(project),
      layoutId: "default",
      destinationKind: "current-project",
      discovery,
    });

    expect(first.receiving).toEqual({
      kind: "current-project",
      projectName: "Import Project",
      layoutId: "default",
      layoutName: "Feature campaign",
    });
    expect(first.summary).toEqual(discovery.summary);
    expect(first.screens.map(({ sourcePath, screenId, elementId, resourcePath }) => ({
      sourcePath,
      screenId,
      elementId,
      resourcePath,
    }))).toEqual([
      {
        sourcePath: "apple/iphone/en/01.png",
        screenId: "apple-iphone-en-01-2",
        elementId: "apple-iphone-en-01-2-screenshot",
        resourcePath: expect.stringMatching(/^assets\/imports\/apple-iphone-en-01-[0-9a-f]{12}\.png$/),
      },
      {
        sourcePath: "apple/iphone/fr/02.png",
        screenId: "apple-iphone-fr-02",
        elementId: "apple-iphone-fr-02-screenshot",
        resourcePath: expect.stringMatching(/^assets\/imports\/apple-iphone-fr-02-[0-9a-f]{12}\.png$/),
      },
    ]);
    expect(first.resources.map(({ sourcePath, destinationPath }) => ({
      sourcePath,
      destinationPath,
    }))).toEqual([
      {
        sourcePath: "apple/iphone/en/01.png",
        destinationPath: first.screens[0]!.resourcePath,
      },
      {
        sourcePath: "apple/iphone/fr/02.png",
        destinationPath: first.screens[1]!.resourcePath,
      },
      {
        sourcePath: "assets/icons/product.png",
        destinationPath: "assets/icons/product.png",
      },
    ]);
    expect(first.confirmationFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(repeated).toEqual(first);
    expect(Project.parse(first.project)).toEqual(first.project);
    expect(first.project.layouts[0]!.screens).toHaveLength(3);
    expect(first.canApply).toBe(true);
  });

  it("disables apply when a related asset collides with a generated capture resource", () => {
    const project = sampleProject();
    const captureOnly = discoverCaptureImport({ files: [file("apple/iphone/fr/02.png")] });
    const generatedPath = `assets/imports/apple-iphone-fr-02-${captureOnly.captures[0]!.digest.slice(0, 12)}.png`;
    const discovery = discoverCaptureImport({
      files: [
        file("apple/iphone/fr/02.png"),
        file(generatedPath, new Uint8Array([1, 2, 3])),
      ],
    });

    const plan = planCaptureImport({
      project,
      layoutId: "default",
      destinationKind: "current-project",
      discovery,
    });

    expect(plan.canApply).toBe(false);
    expect(plan.invalidEntries).toMatchObject([{
      code: "destination-conflict",
      path: generatedPath,
    }]);
  });

  it("detects case-folded destination collisions on portable filesystems", () => {
    const project = sampleProject();
    const captureOnly = discoverCaptureImport({ files: [file("apple/iphone/fr/02.png")] });
    const generatedName = `apple-iphone-fr-02-${captureOnly.captures[0]!.digest.slice(0, 12)}.png`;
    const conflictingPath = `assets/IMPORTS/${generatedName}`;
    const discovery = discoverCaptureImport({
      files: [
        file("apple/iphone/fr/02.png"),
        file(conflictingPath, new Uint8Array([1, 2, 3])),
      ],
    });

    const plan = planCaptureImport({
      project,
      layoutId: "default",
      destinationKind: "current-project",
      discovery,
    });

    expect(plan.canApply).toBe(false);
    expect(plan.invalidEntries).toMatchObject([{
      code: "destination-conflict",
      path: conflictingPath,
    }]);
  });

  it("keeps invalid entries visible but disables application", () => {
    const plan = planCaptureImport({
      project: sampleProject(),
      layoutId: "default",
      destinationKind: "new-project",
      discovery: discoverCaptureImport({
        files: [file("apple/iphone/en/01.png", new Uint8Array([1, 2, 3]))],
      }),
    });

    expect(plan.receiving).toMatchObject({ kind: "new-project", projectName: "Import Project" });
    expect(plan.invalidEntries).toHaveLength(1);
    expect(plan.canApply).toBe(false);
  });

  it("rejects applying a preview to a changed Project or a preview with invalid entries", () => {
    const project = sampleProject();
    const validPlan = planCaptureImport({
      project,
      layoutId: "default",
      destinationKind: "current-project",
      discovery: discoverCaptureImport({ files: [file("apple/iphone/fr/02.png")] }),
    });
    const changed = structuredClone(project);
    changed.meta.name = "Changed";

    expect(() => applyCaptureImportPlan(changed, validPlan)).toThrow(/project changed/i);

    const invalidPlan = planCaptureImport({
      project,
      layoutId: "default",
      destinationKind: "current-project",
      discovery: discoverCaptureImport({
        files: [file("apple/iphone/en/01.png", new Uint8Array([1, 2, 3]))],
      }),
    });
    expect(() => applyCaptureImportPlan(project, invalidPlan)).toThrow(/invalid entries/i);
  });

  it("returns the planned strict Project and exact resource publications without mutating inputs", () => {
    const project = sampleProject();
    const original = structuredClone(project);
    const discovery = discoverCaptureImport({ files: [file("android/phone/es/03.png")] });
    const plan = planCaptureImport({
      project,
      layoutId: "default",
      destinationKind: "current-project",
      discovery,
    });

    const applied = applyCaptureImportPlan(project, plan);

    expect(project).toEqual(original);
    expect(applied.project).toEqual(plan.project);
    expect(applied.resources).toEqual(plan.resources);
    expect(Project.parse(applied.project)).toEqual(applied.project);
  });

  it("rejects a preview whose planned Project or resource bytes were changed after planning", () => {
    const project = sampleProject();
    const plan = planCaptureImport({
      project,
      layoutId: "default",
      destinationKind: "current-project",
      discovery: discoverCaptureImport({ files: [file("android/phone/es/03.png")] }),
    });
    const changedProject = structuredClone(plan);
    changedProject.project.meta.name = "Tampered";
    const changedResource = structuredClone(plan);
    const changedBytes = changedResource.resources[0]!.bytes;
    changedBytes[0] = (changedBytes[0] ?? 0) ^ 0xff;

    expect(() => applyCaptureImportPlan(project, changedProject)).toThrow(/preview changed/i);
    expect(() => applyCaptureImportPlan(project, changedResource)).toThrow(/preview changed/i);
  });
});
