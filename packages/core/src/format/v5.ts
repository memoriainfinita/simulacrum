// SPDX-License-Identifier: GPL-3.0-or-later
// Version 5 (block 13): a project's system may carry its own pack (`pack` in
// the system's entry). Nothing older has one, so the document stays as it is;
// the version goes up so that an app that predates it says "newer" instead of
// refusing the project as broken. Input logs are unaffected.
import type { Migration } from './migrate.ts';

export const v4to5: Migration = {
  from: 4,
  to: 5,
  project: (doc) => doc,
};
