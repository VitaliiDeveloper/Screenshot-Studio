// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { execFileSync } from "node:child_process";
import { chmod, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import JSZip from "jszip";
import {
  addDirectory,
  isPortableRenderHostPath,
  PACKAGE_LINKS_MANIFEST,
} from "./package-archive.mjs";
import { buildRenderPage } from "../packages/cli/src/render-page-build.mjs";
import {
  BUILT_IN_FONTS_DIRECTORY,
  builtInFontDistributionFiles,
} from "../packages/core/src/fonts/built-in-font-files.mjs";
import { prerenderedBuiltInFontCopies } from "./build-editor-fonts.mjs";
import { pnpmCommand } from "./pnpm-command.mjs";
import {
  CLI_NOTICES_DESCRIPTION,
  EDITOR_NOTICES_DESCRIPTION,
  generateThirdPartyNotices,
} from "./release-audit.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cliRoot = join(repoRoot, "packages", "cli");
const packageRoot = join(cliRoot, "package");
// The editor ships separately so a CLI install that only exports skips the ~50 MB standalone host.
const editorRoot = join(repoRoot, "packages", "editor");
const editorPackageRoot = join(editorRoot, "package");
const webRoot = join(repoRoot, "apps", "web");
const standaloneRoot = join(webRoot, ".next", "standalone");
const expectedServer = join(standaloneRoot, "apps", "web", "server.js");

const [pnpm, webBuildArgs] = pnpmCommand(["--filter", "@screenshot-studio/web", "build"]);
execFileSync(pnpm, webBuildArgs, {
  cwd: repoRoot,
  stdio: "inherit",
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
});

await rm(packageRoot, { recursive: true, force: true });
await rm(editorPackageRoot, { recursive: true, force: true });
await mkdir(join(packageRoot, "dist"), { recursive: true });
await mkdir(join(packageRoot, "runtime"), { recursive: true });
await mkdir(join(editorPackageRoot, "runtime"), { recursive: true });

await build({
  entryPoints: [join(cliRoot, "src", "index.ts")],
  outfile: join(packageRoot, "dist", "index.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: true,
  banner: {
    js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
  },
  external: ["playwright", "sharp"],
});
await chmod(join(packageRoot, "dist", "index.js"), 0o755);
await cp(join(cliRoot, "src", "project-agent-guide.md"), join(packageRoot, "dist", "project-agent-guide.md"));
await cp(join(repoRoot, "store-specs.json"), join(packageRoot, "runtime", "store-specs.json"));
// The editor, MCP server and offline skill installs share the same files beside the store specs.
for (const file of [
  "SKILL.md",
  "agents/openai.yaml",
  "references/art-direction.md",
  "references/critic.md",
  "references/translation.md",
  "scripts/init-project.mjs",
]) {
  await cp(join(repoRoot, "skills", "screenshot-studio", file), join(packageRoot, "runtime", "skills", "screenshot-studio", file));
}

// The CLI's own render host serves the same page bundle the editor's /render-page.js route builds,
// and the built-in fonts that bundle's @font-face rules load, with their licenses and provenance,
// from the same core directory the editor's /fonts route serves.
const renderPage = await buildRenderPage();
await writeFile(join(packageRoot, "runtime", "render-page.js"), renderPage.code);
for (const file of await builtInFontDistributionFiles()) {
  await cp(join(BUILT_IN_FONTS_DIRECTORY, file), join(packageRoot, "runtime", "fonts", file));
}

await readFile(expectedServer);

// The editor host serves the built-in fonts from its prerendered /fonts route output, checked here
// against the CLI render host's response, so the traced copy of the shared font files stays out.
const tracedFontCopies = await prerenderedBuiltInFontCopies({ standaloneRoot, tracingRoot: repoRoot });
const zip = new JSZip();
const archiveOptions = { include: (path) => isPortableRenderHostPath(path) && !tracedFontCopies.has(path) };
const links = await addDirectory(zip, standaloneRoot, "", archiveOptions);
links.push(...await addDirectory(zip, join(webRoot, ".next", "static"), "apps/web/.next/static"));
try {
  links.push(...await addDirectory(zip, join(webRoot, "public"), "apps/web/public"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const portableLinks = links
  .filter((link) => isPortableRenderHostPath(link.path) && isPortableRenderHostPath(link.target))
  .sort((first, second) => first.path.localeCompare(second.path));
zip.file(PACKAGE_LINKS_MANIFEST, `${JSON.stringify({ version: 1, links: portableLinks }, null, 2)}\n`, {
  createFolders: false,
  date: new Date("2000-01-01T00:00:00.000Z"),
});
const webArchivePath = join(editorPackageRoot, "runtime", "web.zip");
await writeFile(webArchivePath, await zip.generateAsync({ type: "nodebuffer", compression: "STORE" }));
await generateThirdPartyNotices({
  sources: {
    sourceMapPath: join(packageRoot, "dist", "index.js.map"),
    inputPaths: renderPage.inputs,
  },
  description: CLI_NOTICES_DESCRIPTION,
  outputPath: join(packageRoot, "THIRD_PARTY_NOTICES.md"),
});
await generateThirdPartyNotices({
  sources: { webArchivePath },
  description: EDITOR_NOTICES_DESCRIPTION,
  outputPath: join(editorPackageRoot, "THIRD_PARTY_NOTICES.md"),
});

const sourceManifest = JSON.parse(await readFile(join(cliRoot, "package.json"), "utf8"));
const manifest = {
  name: sourceManifest.name,
  version: sourceManifest.version,
  description: sourceManifest.description,
  license: sourceManifest.license,
  type: "module",
  repository: sourceManifest.repository,
  homepage: sourceManifest.homepage,
  bugs: sourceManifest.bugs,
  keywords: sourceManifest.keywords,
  publishConfig: sourceManifest.publishConfig,
  bin: { screenshots: "./dist/index.js", "ss-studio": "./dist/index.js" },
  engines: { node: ">=22.13" },
  files: ["dist", "runtime", "README.md", "LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md"],
  dependencies: {
    playwright: sourceManifest.dependencies.playwright,
    sharp: sourceManifest.dependencies.sharp,
  },
};
await writeFile(join(packageRoot, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
await cp(join(cliRoot, "README.md"), join(packageRoot, "README.md"));
await cp(join(repoRoot, "LICENSE"), join(packageRoot, "LICENSE"));
await cp(join(repoRoot, "NOTICE"), join(packageRoot, "NOTICE"));

const editorSourceManifest = JSON.parse(await readFile(join(editorRoot, "package.json"), "utf8"));
if (editorSourceManifest.version !== sourceManifest.version) {
  throw new Error(`Editor version ${editorSourceManifest.version} differs from CLI version ${sourceManifest.version}`);
}
const editorManifest = {
  name: editorSourceManifest.name,
  version: editorSourceManifest.version,
  description: editorSourceManifest.description,
  license: editorSourceManifest.license,
  repository: editorSourceManifest.repository,
  homepage: editorSourceManifest.homepage,
  bugs: editorSourceManifest.bugs,
  keywords: editorSourceManifest.keywords,
  publishConfig: editorSourceManifest.publishConfig,
  engines: { node: ">=22.13" },
  files: ["runtime", "README.md", "LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md"],
};
await writeFile(join(editorPackageRoot, "package.json"), `${JSON.stringify(editorManifest, null, 2)}\n`);
await cp(join(editorRoot, "README.md"), join(editorPackageRoot, "README.md"));
await cp(join(repoRoot, "LICENSE"), join(editorPackageRoot, "LICENSE"));
await cp(join(repoRoot, "NOTICE"), join(editorPackageRoot, "NOTICE"));
