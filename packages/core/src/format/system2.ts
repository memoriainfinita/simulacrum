// SPDX-License-Identifier: GPL-3.0-or-later
// System pack version 2 (block 13): a font may cover the script `emoji`.
// Nothing older uses it, so the document stays as it is; the version goes up
// so that an app that predates it says "newer" instead of "broken".
import type { Migration } from './migrate.ts';

export const system1to2: Migration = {
  from: 1,
  to: 2,
  project: (doc) => doc,
};
