#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
// Regenerates docs/graph/graph-data.js. The areas live in scripts/architecture-graph/areas.mjs,
// the import scan in build-graph.mjs, and the committed file format in graph-data.mjs.
import console from "node:console";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { AREAS, RUNTIME_EDGES } from "./architecture-graph/areas.mjs";
import { buildGraph } from "./architecture-graph/build-graph.mjs";
import { renderGraphData } from "./architecture-graph/graph-data.mjs";
import { OUTPUT_PATH, repoRoot } from "./architecture-graph/locations.mjs";

const graph = buildGraph();
const problems = [
  ...graph.unmapped.map((f) => `unmapped: ${f}`),
  ...graph.ambiguous.map((f) => `ambiguous: ${f}`),
  ...graph.unresolved.map((f) => `unresolved import: ${f}`),
];
if (problems.length) {
  console.error("Every source file must belong to exactly one area in scripts/architecture-graph/.");
  for (const line of problems) {
    console.error(`  ${line}`);
  }
  process.exit(1);
}
writeFileSync(join(repoRoot, OUTPUT_PATH), renderGraphData(graph));
const imports = graph.edges.filter((e) => e.kind === "import").length;
console.log(`Wrote ${OUTPUT_PATH}: ${AREAS.length} areas, ${imports} import edges, ${RUNTIME_EDGES.length} runtime edges.`);
