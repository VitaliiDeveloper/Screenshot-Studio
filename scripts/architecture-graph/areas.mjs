// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { ARCHITECTURE_DOC as DOC } from "./locations.mjs";
import { CLI_AREAS, CORE_AREAS } from "./package-areas.mjs";
import { WEB_AREAS } from "./web-areas.mjs";

// Groups are drawn as nested boxes; areas inside them are the graph's nodes.
export const GROUPS = [
  { id: "web", label: "apps/web" },
  { id: "web-pages", label: "Pages", parent: "web" },
  { id: "web-ui", label: "UI components", parent: "web" },
  { id: "web-client", label: "Client state", parent: "web" },
  { id: "web-api", label: "API routes", parent: "web" },
  { id: "web-server", label: "Server lib", parent: "web" },
  { id: "cli", label: "packages/cli" },
  { id: "core", label: "packages/core" },
  { id: "root", label: "Repository root" },
  { id: "external", label: "Outside the repository" },
];

// Every tracked non-test source file must match exactly one area (enforced by the test).
// Keep these areas in step with docs/architecture-map.md. A path ending in "/" matches a folder
// prefix; "*" matches within one path segment.
export const AREAS = [
  ...WEB_AREAS,
  ...CLI_AREAS,
  ...CORE_AREAS,
  {
    id: "root-store-specs",
    group: "root",
    label: "store-specs.json",
    description: "Output destinations, families, and exact sizes.",
    paths: ["store-specs.json"],
    doc: `${DOC}#1-system-shape`,
  },
];

export const EXTERNALS = [
  { id: "ext-agents", label: "Agent CLIs", description: "Claude Code and Codex, installed and signed in by the user." },
  { id: "ext-openai-images", label: "OpenAI Images", description: "Optional paid illustration previews with an approved prompt and optional reference." },
  { id: "ext-google-play", label: "Google Play", description: "androidpublisher v3 API." },
  { id: "ext-app-store", label: "App Store Connect", description: "App Store Connect v1 API." },
  { id: "ext-microsoft-store", label: "Microsoft Store", description: "Microsoft Store submission API." },
];

// Links that no import shows. Each cites a file that implements it; the test checks it exists.
export const RUNTIME_EDGES = [
  { source: "web-clients", target: "web-api", label: "HTTP /api", evidence: "apps/web/lib/clients/project-api-client.ts" },
  { source: "web-state", target: "web-api", label: "HTTP /api", evidence: "apps/web/lib/editor/external-project-changes.ts" },
  { source: "web-editor-route", target: "web-api", label: "HTTP /api", evidence: "apps/web/app/editor/editor-resources.ts" },
  { source: "web-ui-dialogs", target: "web-api", label: "HTTP /api", evidence: "apps/web/components/ExportDialog.tsx" },
  { source: "web-ui-launcher", target: "web-api", label: "HTTP /api", evidence: "apps/web/components/project-launcher/ProjectLauncher.tsx" },
  { source: "cli-host", target: "web-render", label: "Playwright drives /render", evidence: "packages/cli/src/render-driver.ts" },
  { source: "cli-host", target: "web-api-project", label: "POST /api/instance/open", evidence: "packages/cli/src/launch-command.ts" },
  { source: "cli-host", target: "web-agents", label: "render inbox request", evidence: "packages/cli/src/render-through-editor.ts" },
  { source: "web-agents", target: "ext-agents", label: "spawns agent run", evidence: "apps/web/lib/agents/agent-run-process.server.ts" },
  { source: "web-api-resources", target: "ext-openai-images", label: "HTTPS artwork preview", evidence: "apps/web/app/api/artwork/handler.ts" },
  { source: "ext-agents", target: "cli-entry", label: "runs screenshots commands", evidence: "packages/cli/src/project-agent-guide.md" },
  { source: "cli-upload", target: "ext-google-play", label: "HTTPS upload", evidence: "packages/cli/src/google-play-client.ts" },
  { source: "cli-upload", target: "ext-app-store", label: "HTTPS upload", evidence: "packages/cli/src/app-store-connect-client.ts" },
  { source: "cli-upload", target: "ext-microsoft-store", label: "HTTPS upload", evidence: "packages/cli/src/microsoft-store-client.ts" },
];
