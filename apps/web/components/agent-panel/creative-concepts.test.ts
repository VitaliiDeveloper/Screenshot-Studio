// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { createAgentTurn } from "@web/components/agent-panel-model";
import { conceptDraft, parseConcepts } from "./creative-concepts";

const ideas = `## Dinner party
A big tomato chef introduces the recipe.
**Palette:** #abc123 #334455 #ccffee
Artwork: A chef with a wooden spoon.

### Time to cook
Let the eight-minute timer fill the screen.
Palette: invalid url(example) #ff8800
Artwork: none`;

describe("creative directions", () => {
  it("uses only the selected idea and preserves the user's brief", () => {
    const [party, timer] = parseConcepts(ideas);
    expect(party).toEqual({
      title: "Dinner party", idea: "A big tomato chef introduces the recipe.",
      artwork: "A chef with a wooden spoon.", palette: ["#abc123", "#334455", "#ccffee"],
    });
    expect(timer?.palette).toEqual(["#ff8800"]);
    expect(timer?.artwork).toBe("");
    const turn = createAgentTurn(1, "Agent", "Three screens in the supplied order", [], "concepts");
    const draft = conceptDraft(turn, timer!, "captures");
    expect(draft).toContain(turn.message);
    expect(draft).toContain("captures alone");
    expect(draft).not.toContain("tomato");
    const illustrated = conceptDraft(turn, party!, "codex");
    expect(illustrated).toContain(party!.artwork);
    expect(illustrated).toContain(turn.message);
    expect(illustrated).not.toContain("timer");
    expect(conceptDraft(turn, party!, "project")).toContain("editable image layers");
    expect(conceptDraft(turn, party!, "generate")).toContain("only the illustrations I approve");
  });

  it("keeps an ambiguous reply as plain text", () => {
    expect(parseConcepts("Some prose")).toEqual([]);
    expect(parseConcepts("## First\nDescription\n## Empty")).toEqual([]);
    expect(parseConcepts(ideas + "\n" + ideas)).toEqual([]);
  });

  it("keeps a closing recommendation out of the selected brief", () => {
    const reply = ideas + "\n\nI recommend the first concept. " + "More background. ".repeat(120);
    expect(parseConcepts(reply)).toEqual(parseConcepts(ideas));
  });
});
