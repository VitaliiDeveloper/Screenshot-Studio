// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { AGENT_DEFINITIONS } from "./agents.server.js";

// Sources: the VTL-29 spike (15 Oct 2026); Codex was checked again after the license change.
const EXPECTED = {
  "claude-code": ["supported", "https://code.claude.com/docs/en/legal-and-compliance", "2026-10-15"],
  codex: ["at-own-risk", "https://learn.chatgpt.com/docs/app-server", "2026-12-28"],
  agy: ["at-own-risk", "https://antigravity.google/terms", "2026-10-15"],
  "gemini-cli": ["unavailable", "https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli", "2026-10-15"],
} as const;

describe("agent policy table", () => {
  it("carries the VTL-29 level, source and check date of every agent", () => {
    expect(AGENT_DEFINITIONS.map(({ id }) => id)).toEqual(Object.keys(EXPECTED));
    for (const { id, policy } of AGENT_DEFINITIONS) {
      expect([policy.level, policy.sourceUrl, policy.checkedAt]).toEqual(EXPECTED[id as keyof typeof EXPECTED]);
      expect(policy.reason.length).toBeGreaterThan(0);
      expect(policy.consequences.length).toBeGreaterThan(0);
    }
  });

  it("warns about the account, not only the service, for Antigravity", () => {
    const { policy } = AGENT_DEFINITIONS.find(({ id }) => id === "agy")!;
    expect(policy.consequences).toMatch(/Antigravity and Gemini CLI accounts restricted or banned/);
  });
});
