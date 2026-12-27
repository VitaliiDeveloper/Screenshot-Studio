// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
export function comparePortable(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function portablePathKey(path: string): string {
  return path.normalize("NFC").toLowerCase();
}
