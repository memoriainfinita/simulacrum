// SPDX-License-Identifier: GPL-3.0-or-later
// Version 2: "read" moves from each Conversation item to the conversation
// (readWhen). A conversation with any item marked read shows them read once
// sent; one without, never. Walks the whole document, so conversations kept
// in the trash (inside a screen, a scene or a device) are rewritten too.
// Input logs are unaffected.
import type { Json, Migration } from './migrate.ts';

type Obj = { [key: string]: Json };

const isObj = (x: Json): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);

function conversation(el: Obj, items: Json[]): Obj {
  const anyRead = items.some((i) => isObj(i) && i['read'] === true);
  return {
    ...el,
    readWhen: anyRead ? 'sent' : 'never',
    items: items.map((i) => {
      if (!isObj(i)) return i;
      const { read: _read, ...rest } = i;
      return rest;
    }),
  };
}

function walk(x: Json): Json {
  if (Array.isArray(x)) return x.map(walk);
  if (!isObj(x)) return x;
  const out: Obj = {};
  for (const [k, v] of Object.entries(x)) out[k] = walk(v);
  const items = out['items'];
  return out['type'] === 'conversation' && Array.isArray(items) && !('readWhen' in out) ? conversation(out, items) : out;
}

export const v1to2: Migration = {
  from: 1,
  to: 2,
  project: (doc) => walk(doc) as Obj,
};
