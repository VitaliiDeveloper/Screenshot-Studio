// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
// A dependency-free leaf: every local-only route (the /render host and the editor's API guards)
// shares this one rule without pulling in project storage.

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** DNS rebinding reaches the loopback server under a foreign Host; local-only routes reject it. */
export function isLoopbackHost(host: string | null): boolean {
  try {
    return host !== null && LOOPBACK_HOSTS.has(new URL(`http://${host}`).hostname);
  } catch {
    // A Host header that does not parse names no loopback host.
    return false;
  }
}
