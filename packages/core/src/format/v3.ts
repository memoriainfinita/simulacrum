// SPDX-License-Identifier: GPL-3.0-or-later
// Version 3 (block 9, boards AH and AM): a device's simulation settings gain
// the size of the hidden-gesture corner, the length of the flash on an
// undefined tap, scripted typing on or off and the delay before the clock
// starts without an operator; the fiction gains the network operator. The
// defaults are what the actor did until now. Walks the whole document, so
// devices and scenes kept in the trash are rewritten too. Input logs are
// unaffected.
import type { Json, Migration } from './migrate.ts';

type Obj = { [key: string]: Json };

const isObj = (x: Json | undefined): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);

function walk(x: Json): Json {
  if (Array.isArray(x)) return x.map(walk);
  if (!isObj(x)) return x;
  const out: Obj = {};
  for (const [k, v] of Object.entries(x)) out[k] = walk(v);
  const gesture = out['hiddenGesture'];
  if (isObj(gesture) && 'undefinedTap' in out) {
    if (!('sizePx' in gesture)) out['hiddenGesture'] = { ...gesture, sizePx: 64 };
    if (!('flashUs' in out)) out['flashUs'] = 120_000;
    if (!('scripted' in out)) out['scripted'] = true;
    if (!('autoStartDelayUs' in out)) out['autoStartDelayUs'] = 0;
  }
  if ((out['mode'] === 'fixed' || out['mode'] === 'running') && typeof out['start'] === 'string' && 'battery' in out && !('carrier' in out)) {
    out['carrier'] = '';
  }
  return out;
}

export const v2to3: Migration = {
  from: 2,
  to: 3,
  project: (doc) => walk(doc) as Obj,
};
