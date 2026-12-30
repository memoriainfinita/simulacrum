// SPDX-License-Identifier: GPL-3.0-or-later
// Version 6 (2026-12-29): messages and variable writes carry the depth of the
// chain that sent them, so a loop between devices stops as one inside a device
// does. project.json is unaffected; a line of a log recorded before has no
// depth and counts as the start of a chain.
import type { Migration } from './migrate.ts';

export const v5to6: Migration = {
  from: 5,
  to: 6,
  project: (doc) => doc,
};
