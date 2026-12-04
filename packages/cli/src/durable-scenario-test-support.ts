// SPDX-License-Identifier: Apache-2.0

/**
 * Timeout for CLI test scenarios that chain locked, fsync'd project or bundle writes. Each one runs
 * well under a second idle, but takes several seconds on Windows while the full suite saturates disk
 * and CPU.
 */
export const DURABLE_SCENARIO_TIMEOUT_MS = 20_000;
