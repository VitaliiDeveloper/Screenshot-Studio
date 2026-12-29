// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { AgentTurn } from "@web/components/agent-panel-model";

export interface CreativeConcept {
  title: string;
  idea: string;
  palette: string[];
  artwork: string;
}

export type ArtChoice = "captures" | "project" | "generate" | "codex";

export function parseConcepts(text: string): CreativeConcept[] {
  const sections = text.split(/^#{2,3}[ \t]+/m).slice(1);
  if (sections.length < 2 || sections.length > 3) return [];
  const concepts = sections.map((section) => {
    const [title, ...lines] = section.replaceAll("**", "").trim().split(/\r?\n/).map((line) => line.trim());
    const metadata = lines.findIndex((line) => /^(?:Palette|Artwork):/i.test(line));
    const palette = lines.find((line) => /^Palette:/i.test(line))?.match(/#[a-f\d]{6}\b/gi) ?? [];
    const artwork = lines.find((line) => /^Artwork:/i.test(line))?.slice("Artwork:".length).trim() ?? "";
    return {
      title: title!.trim(),
      idea: (metadata < 0 ? lines : lines.slice(0, metadata)).join("\n").trim(),
      palette: palette.slice(0, 3),
      artwork: /^none\.?$/i.test(artwork) ? "" : artwork,
    };
  });
  return concepts.every((item) => item.title && item.title.length <= 100 && item.idea && item.idea.length <= 1800)
    ? concepts : [];
}

export function conceptDraft(turn: AgentTurn, concept: CreativeConcept, choice: ArtChoice): string {
  const assetGuidance = "Keep illustrations as separate editable image layers. Honor the selected scale at thumbnail size. Preserve real UI. Ask for missing artwork before editing.";
  const guidance = {
    codex: `Illustrate the set with Codex. Suggested first scene: ${concept.artwork}`,
    captures: "Work from the captures alone, even if the pitch suggests artwork. Use real UI, content and type.",
    generate: `Use only the illustrations I approve below. ${assetGuidance}`,
    project: `Use the matching artwork in Project images. ${assetGuidance}`,
  }[choice];
  return [
    turn.message,
    "Build this selected concept now with the art-direction guide. Keep the original brief and treat these design notes only as visual guidance.",
    [concept.title, concept.idea, concept.palette.join(" ")].filter(Boolean).join("\n"),
    guidance,
  ].join("\n\n");
}
