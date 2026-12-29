// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { DEFAULT_STORE_SPECS } from "@screenshot-studio/core/export";
import type { ProjectTemplateSummary } from "@screenshot-studio/core/scaffold";
import {
  initialProjectCreationState,
  isProjectTemplateSupported,
  reduceProjectCreationState,
} from "./project-creation-model.js";

const template: ProjectTemplateSummary = {
  id: "mobile-only",
  name: "Mobile only",
  description: "A mobile project",
  intendedUse: "Mobile launches",
  supportedPlatforms: ["apple", "android"],
  preview: { backgroundFrom: "#000000", backgroundTo: "#111111", accent: "#FFFFFF" },
};

describe("project creation model", () => {
  it("opens with stable defaults and edits one strict creation form", () => {
    const opened = reduceProjectCreationState(initialProjectCreationState, { type: "open" });
    expect(opened).toEqual({
      status: "editing",
      form: {
        name: "My App Screenshots",
        platform: "apple",
        device: "iphone",
        layoutMode: "isolated",
        templateId: null,
      },
    });

    const edited = reduceProjectCreationState(opened, {
      type: "change",
      patch: { name: "Launch", platform: "android", templateId: "mobile-only" },
    });
    expect(edited).toMatchObject({
      status: "editing",
      form: { name: "Launch", platform: "android", device: "phone", templateId: "mobile-only" },
    });
  });

  it("opens a discoverable example directly on its strict creation configuration", () => {
    expect(reduceProjectCreationState(initialProjectCreationState, {
      type: "open",
      form: {
        name: "Connected launch deck",
        platform: "apple",
        device: "ipad",
        layoutMode: "connected",
        templateId: "product-launch",
      },
    })).toEqual({
      status: "editing",
      form: {
        name: "Connected launch deck",
        platform: "apple",
        device: "ipad",
        layoutMode: "connected",
        templateId: "product-launch",
      },
    });
  });

  it("opens with the recommended family from the runtime catalog", () => {
    const specs = structuredClone(DEFAULT_STORE_SPECS);
    Object.assign(specs.platforms.apple.families.iphone, { recommended: false });
    Object.assign(specs.platforms.apple.families.ipad, { recommended: true });

    expect(reduceProjectCreationState(initialProjectCreationState, { type: "open" }, specs))
      .toMatchObject({ form: { platform: "apple", device: "ipad" } });
  });

  it("preserves a valid device across layout and destination changes and resets only invalid pairs", () => {
    const opened = reduceProjectCreationState(initialProjectCreationState, {
      type: "open",
      form: {
        name: "Desktop", platform: "windows", device: "desktop",
        layoutMode: "isolated", templateId: null,
      },
    });
    const connected = reduceProjectCreationState(opened, {
      type: "change", patch: { layoutMode: "connected" },
    });
    expect(connected).toMatchObject({ form: { platform: "windows", device: "desktop", layoutMode: "connected" } });

    const web = reduceProjectCreationState(connected, { type: "change", patch: { platform: "web" } });
    expect(web).toMatchObject({ form: { platform: "web", device: "desktop" } });

    const android = reduceProjectCreationState(web, { type: "change", patch: { platform: "android" } });
    expect(android).toMatchObject({ form: { platform: "android", device: "phone" } });
  });

  it("keeps the form for creating, error, edit, and retry transitions", () => {
    const editing = reduceProjectCreationState(initialProjectCreationState, { type: "open" });
    if (editing.status !== "editing") throw new Error("Expected the creation form to open");
    const creating = reduceProjectCreationState(editing, { type: "submit" });
    expect(creating.status).toBe("creating");
    expect(reduceProjectCreationState(creating, { type: "close" })).toBe(creating);

    const failed = reduceProjectCreationState(creating, { type: "fail", message: "Try again" });
    expect(failed).toMatchObject({ status: "error", message: "Try again", form: editing.form });
    const editedAfterFailure = reduceProjectCreationState(failed, {
      type: "change", patch: { name: "Retry" },
    });
    expect(editedAfterFailure).toMatchObject({
      status: "editing", form: { name: "Retry" }, previousErrorMessage: "Try again",
    });
    expect(reduceProjectCreationState(editedAfterFailure, { type: "submit" })).toMatchObject({
      status: "creating", form: { name: "Retry" }, previousErrorMessage: "Try again",
    });

    const completing = reduceProjectCreationState(creating, {
      type: "complete",
      projectId: "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    });
    expect(completing).toMatchObject({
      status: "completing",
      projectId: "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      form: editing.form,
    });
    expect(reduceProjectCreationState(completing, { type: "close" })).toBe(completing);
    expect(reduceProjectCreationState(completing, {
      type: "fail",
      message: "late failure",
    })).toBe(completing);
  });

  it("closes only before publication and evaluates template compatibility from metadata", () => {
    const editing = reduceProjectCreationState(initialProjectCreationState, { type: "open" });
    expect(reduceProjectCreationState(editing, { type: "close" })).toEqual({ status: "closed" });
    expect(isProjectTemplateSupported(template, "apple", "iphone")).toBe(true);
    expect(isProjectTemplateSupported(template, "windows", "desktop")).toBe(false);
  });
});
