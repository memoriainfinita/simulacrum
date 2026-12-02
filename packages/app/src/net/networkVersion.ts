// SPDX-License-Identifier: GPL-3.0-or-later
// The version of a project the other devices last had from this browser,
// sent as central or received as operator (board AV). When this browser joins
// as operator, what it holds of the project and is neither this version nor
// the one arriving was changed here and never sent: it is kept as a copy.
const key = (id: string) => `simulacrum-received-${id}`;

export function readNetworkVersion(projectId: string): string | null {
  try {
    return localStorage.getItem(key(projectId));
  } catch {
    return null;
  }
}

export function writeNetworkVersion(projectId: string, hash: string): void {
  try {
    localStorage.setItem(key(projectId), hash);
  } catch {
    // Without storage the next visit may keep one copy too many: nothing is lost.
  }
}
