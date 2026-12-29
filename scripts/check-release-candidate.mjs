// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPaths = [
  "package.json",
  "packages/core/package.json",
  "packages/cli/package.json",
  "packages/editor/package.json",
  "apps/web/package.json",
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function readJson(path) {
  return JSON.parse(await readFile(join(repoRoot, path), "utf8"));
}

const manifests = await Promise.all(manifestPaths.map(readJson));
const rootManifest = manifests[0];
const cliManifest = manifests[2];
const editorManifest = manifests[3];
const version = rootManifest.version;
assert(/^\d+\.\d+\.\d+$/.test(version) && version !== "0.0.0", `Invalid candidate version ${version}`);
for (const [index, manifest] of manifests.entries()) {
  assert(manifest.version === version, `${manifestPaths[index]} version differs from ${version}`);
  assert(manifest.private === true, `${manifestPaths[index]} must remain a private workspace package`);
  assert(manifest.license === "SEE LICENSE IN LICENSE", `${manifestPaths[index]} license drifted`);
}

const expectedRepository = "git+https://github.com/VitaliiDeveloper/Screenshot-Studio.git";
assert(cliManifest.repository?.url === expectedRepository, "CLI repository metadata drifted");
assert(cliManifest.repository?.directory === "packages/cli", "CLI repository directory drifted");
assert(cliManifest.homepage === "https://github.com/VitaliiDeveloper/Screenshot-Studio#readme", "CLI homepage drifted");
assert(cliManifest.bugs?.url === "https://github.com/VitaliiDeveloper/Screenshot-Studio/issues", "CLI bugs URL drifted");
assert(cliManifest.publishConfig?.access === "public", "CLI public-scope metadata drifted");
assert(Array.isArray(cliManifest.keywords) && cliManifest.keywords.length >= 5, "CLI keywords are incomplete");
assert(cliManifest.description.includes("Microsoft Store"), "CLI description omits Microsoft Store");
assert(cliManifest.keywords.includes("microsoft-store"), "CLI keywords omit Microsoft Store");
assert(editorManifest.name === "@screenshot-studio/editor", "Editor package name drifted");
assert(editorManifest.repository?.url === expectedRepository, "Editor repository metadata drifted");
assert(editorManifest.repository?.directory === "packages/editor", "Editor repository directory drifted");
for (const field of ["homepage", "bugs", "publishConfig", "license"]) {
  assert(JSON.stringify(editorManifest[field]) === JSON.stringify(cliManifest[field]), `Editor ${field} differs from the CLI`);
}
for (const [name, dependency] of Object.entries({
  playwright: cliManifest.dependencies?.playwright,
  sharp: cliManifest.dependencies?.sharp,
})) {
  assert(/^\d+\.\d+\.\d+$/.test(dependency), `${name} must be pinned in the candidate`);
}

const packedManifest = await readJson("packages/cli/package/package.json");
assert(packedManifest.name === "@screenshot-studio/cli", "Packed package name drifted");
assert(packedManifest.version === version, "Packed version differs from workspace candidate");
assert(packedManifest.private === undefined, "Packed candidate must not inherit workspace private metadata");
for (const field of ["description", "repository", "homepage", "bugs", "keywords", "publishConfig", "license"]) {
  assert(JSON.stringify(packedManifest[field]) === JSON.stringify(cliManifest[field]), `Packed ${field} drifted`);
}

const packedEditorManifest = await readJson("packages/editor/package/package.json");
assert(packedEditorManifest.name === "@screenshot-studio/editor", "Packed editor name drifted");
assert(packedEditorManifest.version === version, "Packed editor version differs from workspace candidate");
assert(packedEditorManifest.private === undefined, "Packed editor must not inherit workspace private metadata");
for (const field of ["description", "repository", "homepage", "bugs", "keywords", "publishConfig", "license"]) {
  assert(
    JSON.stringify(packedEditorManifest[field]) === JSON.stringify(editorManifest[field]),
    `Packed editor ${field} drifted`,
  );
}

for (const filename of ["LICENSE", "NOTICE"]) {
  const original = await readFile(join(repoRoot, filename), "utf8");
  for (const directory of ["packages/cli/package", "packages/editor/package"]) {
    const packaged = await readFile(join(repoRoot, directory, filename), "utf8");
    assert(packaged === original, `${directory}/${filename} differs from the repository`);
  }
}

const archiveName = `screenshot-studio-cli-${version}.tgz`;
const editorArchiveName = `screenshot-studio-editor-${version}.tgz`;
const documents = {
  "CONTRIBUTING.md": await readFile(join(repoRoot, "CONTRIBUTING.md"), "utf8"),
  "SECURITY.md": await readFile(join(repoRoot, "SECURITY.md"), "utf8"),
  "docs/releasing.md": await readFile(join(repoRoot, "docs/releasing.md"), "utf8"),
};
assert(documents["CONTRIBUTING.md"].includes(archiveName), "CONTRIBUTING candidate filename drifted");
assert(documents["SECURITY.md"].includes("| Current `main` branch | Yes |"), "Security support table drifted");
assert(documents["docs/releasing.md"].includes(archiveName), "Release guide candidate filename drifted");
assert(documents["docs/releasing.md"].includes(editorArchiveName), "Release guide editor filename drifted");
assert(
  documents["docs/releasing.md"].includes(
    `npm publish ./artifacts/${editorArchiveName} --access public --dry-run --json`,
  ),
  "Release guide must inspect the exact editor tarball with npm publish --dry-run --json",
);
assert(documents["docs/releasing.md"].includes("requires explicit owner authorization"), "Release authorization boundary is missing");
assert(
  documents["docs/releasing.md"].includes("--pack-destination ../../../artifacts"),
  "Release guide artifact destination drifted",
);
assert(documents["docs/releasing.md"].includes("SHA-512 SRI"), "Release guide must require SHA-512 SRI");
assert(
  documents["docs/releasing.md"].includes(
    `npm publish ./artifacts/${archiveName} --access public --dry-run --json`,
  ),
  "Release guide must inspect the exact tarball with npm publish --dry-run --json",
);

process.stdout.write(`Verified release candidate ${version}, CLI and editor package metadata, pinned runtime dependencies, and public docs.\n`);
