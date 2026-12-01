// SPDX-License-Identifier: GPL-3.0-or-later
// Version 4 (block 10, board AE): each scene says whether its devices record
// what the actor does ("Registrar lo que hace el actor"), on by default as
// the actor did until now, and a take can go to the trash. Walks the whole
// document, so scenes kept in the trash are rewritten too. Input logs are
// unaffected.
import type { Json, Migration } from './migrate.ts';

type Obj = { [key: string]: Json };

const isObj = (x: Json | undefined): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);

function walk(x: Json): Json {
  if (Array.isArray(x)) return x.map(walk);
  if (!isObj(x)) return x;
  const out: Obj = {};
  for (const [k, v] of Object.entries(x)) out[k] = walk(v);
  if (Array.isArray(out['participants']) && Array.isArray(out['takes']) && isObj(out['slate']) && !('recordInputs' in out)) out['recordInputs'] = true;
  return out;
}

export const v3to4: Migration = {
  from: 3,
  to: 4,
  project: (doc) => walk(doc) as Obj,
};
