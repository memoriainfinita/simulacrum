// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { applyOp, createStore, validValue, type VarOp, type VarStore } from '../src/vars/store.ts';

const op = (deviceId: string, atUs: number, seq: number, kind: 'set' | 'increment', value: number | string | boolean, variableId = 'n'): VarOp => ({
  variableId,
  deviceId,
  atUs,
  seq,
  run: 0,
  kind,
  value,
});

const applyAll = (store: VarStore, ops: VarOp[]) => ops.reduce((s, o) => applyOp(s, o).store, store);

describe('variables as operations', () => {
  it('keeps the last write', () => {
    const s = applyAll(createStore({ n: 0 }), [op('a', 10, 1, 'set', 5), op('b', 20, 1, 'set', 7), op('a', 15, 2, 'set', 6)]);
    expect(s.values['n']).toBe(7);
  });

  it('adds increments made apart from each other', () => {
    const s = applyAll(createStore({ n: 0 }), [op('a', 10, 1, 'increment', 1), op('b', 10, 1, 'increment', 1)]);
    expect(s.values['n']).toBe(2);
  });

  it('reaches the same value whatever order operations arrive in', () => {
    const ops = [op('a', 10, 1, 'increment', 1), op('b', 12, 1, 'set', 10), op('a', 15, 2, 'increment', 3), op('c', 12, 1, 'increment', 2)];
    const orders = [ops, [...ops].reverse(), [ops[2]!, ops[0]!, ops[3]!, ops[1]!]];
    const finals = orders.map((o) => applyAll(createStore({ n: 0 }), o).values['n']);
    expect(new Set(finals)).toEqual(new Set([15]));
  });

  it('breaks ties at the same instant by device id', () => {
    const s = applyAll(createStore({ n: 0 }), [op('b', 10, 1, 'set', 2), op('a', 10, 1, 'set', 1)]);
    expect(s.values['n']).toBe(2);
  });

  it('ignores repeated deliveries and reports whether the value changed', () => {
    const first = applyOp(createStore({ n: 0 }), op('a', 1, 1, 'set', 3));
    expect(first.changed).toBe(true);
    const again = applyOp(first.store, op('a', 1, 1, 'set', 3));
    expect(again).toMatchObject({ duplicate: true, changed: false });
    // A late write that loses changes nothing.
    const late = applyOp(first.store, op('b', 0, 1, 'set', 9));
    expect(late.changed).toBe(false);
    expect(late.store.values['n']).toBe(3);
  });

  it('drops what comes before the last write and still reaches the same value in any order', () => {
    const ops = [op('a', 1, 1, 'increment', 1), op('a', 2, 2, 'set', 4), op('b', 3, 1, 'increment', 2), op('a', 4, 3, 'set', 10), op('b', 5, 2, 'increment', 1)];
    const orders = [ops, [...ops].reverse(), [ops[3]!, ops[0]!, ops[4]!, ops[2]!, ops[1]!]];
    for (const o of orders) {
      const s = applyAll(createStore({ n: 0 }), o);
      expect(s.values['n']).toBe(11);
      expect(s.ops['n']!.map((x) => x.seq)).toEqual([3, 2]);
    }
    // A late repeat of a dropped operation changes nothing.
    const s = applyAll(createStore({ n: 0 }), ops);
    expect(applyOp(s, ops[2]!)).toMatchObject({ changed: false, store: s });
  });

  it('checks values against the variable type', () => {
    expect(validValue({ type: 'option', options: ['a', 'b'] }, 'b')).toBe(true);
    expect(validValue({ type: 'option', options: ['a', 'b'] }, 'c')).toBe(false);
    expect(validValue({ type: 'number' }, Number.NaN)).toBe(false);
    expect(validValue({ type: 'boolean' }, 'true')).toBe(false);
  });
});
