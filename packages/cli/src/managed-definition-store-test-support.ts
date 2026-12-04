// SPDX-License-Identifier: Apache-2.0
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";
import { DEFINITION_ID, createDefinitionStore } from "./managed-definition-store.js";

/** Shared fixtures for the `createDefinitionStore` tests: a sample "widget" definition kind. */

export class WidgetValidationError extends Error {
  override name = "WidgetValidationError";
}
export class WidgetNotFoundError extends Error {
  override name = "WidgetNotFoundError";
}

interface Widget {
  id: string;
  label: string;
}

function parseWidget(json: string): Widget {
  const value = JSON.parse(json) as Partial<Widget>;
  if (typeof value.id !== "string" || !DEFINITION_ID.test(value.id)) {
    throw new Error("widget id must be a kebab-case slug");
  }
  if (typeof value.label !== "string") throw new Error("widget label must be a string");
  return { id: value.id, label: value.label };
}

export const store = createDefinitionStore<Widget>({
  directoryName: "widgets",
  noun: "Widget",
  parse: parseWidget,
  ValidationError: WidgetValidationError,
  NotFoundError: WidgetNotFoundError,
});

const roots: string[] = [];

export async function cleanupTemporaryDirectories(): Promise<void> {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
}

export async function temporaryDirectory(prefix: string): Promise<string> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  roots.push(directory);
  return directory;
}

export function widgetJson(id: string, label = `Widget ${id}`): string {
  return JSON.stringify({ id, label });
}

/** A project with a canonical path and a `widgets/` directory holding `alpha` and `beta`. */
export async function fixture() {
  const root = await temporaryDirectory("definition-store-");
  const projectPath = join(root, "app-store-screenshots.json");
  await writeFile(projectPath, "{}");
  const widgets = join(root, "widgets");
  await mkdir(widgets);
  await writeFile(join(widgets, "alpha.json"), widgetJson("alpha"));
  await writeFile(join(widgets, "beta.json"), widgetJson("beta"));
  return { root, projectPath, widgets };
}

export async function caught(promise: Promise<unknown>): Promise<Error> {
  const error = await promise.then(() => undefined, (failure: unknown) => failure);
  expect(error).toBeInstanceOf(Error);
  return error as Error;
}

export function errno(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: simulated`), { code });
}
