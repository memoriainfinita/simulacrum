// SPDX-License-Identifier: GPL-3.0-or-later
// Version 5 (blocks 13 and 14): a project's system may carry its own pack
// (`pack` in the system's entry); the slate's size becomes the side of the
// corner code as a share of the short side (it was a multiplier of the text);
// tracking and calibration take their final shape. No version before 5 wrote
// tracking or calibration, so any found are dropped. Walks the whole document,
// so scenes and devices kept in the trash are rewritten too. Input logs are
// unaffected.
import type { Json, Migration } from './migrate.ts';

type Obj = { [key: string]: Json };

const isObj = (x: Json | undefined): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);

function walk(x: Json): Json {
  if (Array.isArray(x)) return x.map(walk);
  if (!isObj(x)) return x;
  const out: Obj = {};
  for (const [k, v] of Object.entries(x)) out[k] = walk(v);
  const slate = out['slate'];
  if (Array.isArray(out['participants']) && isObj(slate)) out['slate'] = { ...slate, size: 0.25 };
  if (isObj(out['profile']) && isObj(out['simulation'])) {
    delete out['tracking'];
    delete out['calibration'];
  }
  return out;
}

export const v4to5: Migration = {
  from: 4,
  to: 5,
  project: (doc) => walk(doc) as Obj,
};
