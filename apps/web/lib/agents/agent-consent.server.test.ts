// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { createAgentConsentStore } from "./agent-consent.server.js";
import { AGENT_DEFINITIONS } from "./agents.server.js";

// Windows has no POSIX permission bits (Node reports 0o666), so modes are checked on POSIX only.
const posixModes = process.platform !== "win32";
async function expectMode(path: string, mode: number): Promise<void> {
  if (posixModes) expect((await stat(path)).mode & 0o777).toBe(mode);
}

const agy = AGENT_DEFINITIONS.find(({ id }) => id === "agy")!;
let root: string;

beforeEach(async () => {
  root = await makeTempRoot("agent-consent-");
});

afterEach(removeTempRoots);

describe("agent consent store", () => {
  it("has no consent until it is granted, keeps it across stores, and drops it on revoke", async () => {
    const store = createAgentConsentStore(join(root, "data"));
    expect(await store.isGranted(agy)).toBe(false);

    await store.grant(agy);
    expect(await store.isGranted(agy)).toBe(true);
    expect(await createAgentConsentStore(join(root, "data")).isGranted(agy)).toBe(true);

    await store.revoke(agy.id);
    expect(await createAgentConsentStore(join(root, "data")).isGranted(agy)).toBe(false);
  });

  it("writes one private document and leaves no stage files behind", async () => {
    const store = createAgentConsentStore(join(root, "data"));
    await Promise.all([store.grant(agy), store.grant({ ...agy, id: "other" })]);

    expect((await readdir(join(root, "data")))).toEqual(["agent-consents.json"]);
    await expectMode(join(root, "data", "agent-consents.json"), 0o600);
    expect(JSON.parse(await readFile(join(root, "data", "agent-consents.json"), "utf8")).consents)
      .toEqual({
        agy: { policyCheckedAt: agy.policy.checkedAt, grantedAt: expect.any(String) },
        other: { policyCheckedAt: agy.policy.checkedAt, grantedAt: expect.any(String) },
      });
  });

  it("ignores consent bound to an older policy check", async () => {
    const store = createAgentConsentStore(join(root, "data"));
    await store.grant({ ...agy, policy: { ...agy.policy, checkedAt: "2026-01-01" } });

    expect(await store.isGranted(agy)).toBe(false);
  });
});
