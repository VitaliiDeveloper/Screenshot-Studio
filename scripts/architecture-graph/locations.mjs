// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const OUTPUT_PATH = "docs/graph/graph-data.js";
export const REGENERATE_COMMAND = "pnpm graph:architecture";
export const BLOB_URL = "https://github.com/VitaliiDeveloper/Screenshot-Studio/blob/main/";
export const ARCHITECTURE_DOC = "docs/architecture.md";
