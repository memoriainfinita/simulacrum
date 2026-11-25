// SPDX-License-Identifier: GPL-3.0-or-later
// Copies and restored items with a name already in use get "(2)", "(3)"...

const SUFFIX = /^(.*) \((\d+)\)$/;

export function uniqueName(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(name)) return name;
  const base = SUFFIX.exec(name)?.[1] ?? name;
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})`;
    if (!used.has(candidate)) return candidate;
  }
}
