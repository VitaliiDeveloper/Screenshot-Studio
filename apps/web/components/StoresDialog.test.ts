// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

Object.assign(globalThis, { React });

const mockEditorState = vi.hoisted(() => ({
  project: {
    meta: { name: "App", schemaVersion: 1 },
    layouts: [],
    publishing: { google: { packageName: "com.example.app" }, microsoft: { storeId: "9NBLGGH4R315" } },
  } as unknown,
}));

vi.mock("zustand", () => ({
  useStore: (_store: unknown, selector: (state: typeof mockEditorState) => unknown) => selector(mockEditorState),
}));

import { CredentialStatusLine, storeIdentifier, storeIdentifierError, storeIdentifierPatch, StoresDialog } from "./StoresDialog.js";

describe("StoresDialog", () => {
  it("validates identifiers with the project schema and lets an empty value clear them", () => {
    expect(storeIdentifierError("google", "com.example.app")).toBeNull();
    expect(storeIdentifierError("google", "")).toBeNull();
    expect(storeIdentifierError("google", "not a package")).toBe("Google Play package name must look like com.example.app");
    expect(storeIdentifierError("apple", "1234567890")).toBeNull();
    expect(storeIdentifierError("apple", "abc")).toBe("Apple app id must be the numeric App Store Connect Apple ID");
    expect(storeIdentifierError("microsoft", "9NBLGGH4R315")).toBeNull();
    expect(storeIdentifierError("microsoft", "")).toBeNull();
    expect(storeIdentifierError("microsoft", "9nblggh4r315")).toContain("12-character Store ID from Partner Center");
  });

  it("saves and removes each store's identifier through the publishing patch", () => {
    expect(storeIdentifierPatch("google", "com.example.app")).toEqual({ google: { packageName: "com.example.app" } });
    expect(storeIdentifierPatch("apple", "")).toEqual({ apple: null });
    expect(storeIdentifierPatch("microsoft", "9NBLGGH4R315")).toEqual({ microsoft: { storeId: "9NBLGGH4R315" } });
    expect(storeIdentifierPatch("microsoft", "")).toEqual({ microsoft: null });
    const project = mockEditorState.project as Parameters<typeof storeIdentifier>[0];
    expect(storeIdentifier(project, "microsoft")).toBe("9NBLGGH4R315");
    expect(storeIdentifier(project, "apple")).toBe("");
  });

  it("shows key status without any key value", () => {
    expect(renderToStaticMarkup(React.createElement(CredentialStatusLine, { status: undefined }))).toContain("Checking key");
    expect(renderToStaticMarkup(React.createElement(CredentialStatusLine, {
      status: { configured: false, updatedAt: null },
    }))).toContain("No key configured");
    expect(renderToStaticMarkup(React.createElement(CredentialStatusLine, {
      status: { configured: true, updatedAt: "2026-10-31T12:00:00.000Z" },
    }))).toContain("Key configured · updated");
  });

  it("lists every store alike, each with its identifier and its key inputs", () => {
    const markup = renderToStaticMarkup(React.createElement(StoresDialog, { onClose: () => undefined }));
    expect(markup).toContain("Google Play");
    expect(markup).toContain("App Store Connect");
    expect(markup).toContain("Microsoft Store");
    expect(markup).toContain('aria-label="Microsoft Store store id"');
    expect(markup).toContain('value="9NBLGGH4R315"');
    expect(markup).toContain('aria-label="Microsoft Store tenant id"');
    expect(markup).toContain('aria-label="Microsoft Store client id"');
    const secret = markup.match(/<input[^>]*aria-label="Microsoft Store client secret"[^>]*>/)?.[0];
    expect(secret).toContain('type="password"');
    expect(secret).toContain('autoComplete="new-password"');
    expect(secret).toContain('value=""');
    expect(markup).toContain('value="com.example.app"');
    expect(markup).toContain('aria-label="Google Play service account key"');
    expect(markup).toContain('accept=".p8"');
    expect(markup).not.toContain("not available yet");
    expect(markup).toContain("never saved in the project");
  });
});
