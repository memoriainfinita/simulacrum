// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { assign, compatibility, guardWhileRunning, takeOverrun, projectForActor, projectForOperator, successionOrder, takeoverView, whoAmI } from '../src/protocol/control.ts';
import { applyReplica, replicaUpdate } from '../src/protocol/replica.ts';
import { parseWire } from '../src/protocol/wire.ts';
import { loadProject } from '../src/format/load.ts';
import { projectChain } from '../src/format/versions.ts';
import { Driver, marta, phone, S } from './helpers.ts';

describe('versions', () => {
  it('warns on a different app with the same format and blocks a device that cannot read it', () => {
    expect(compatibility({ appVersion: '1.0', formatVersion: 1 }, { appVersion: '1.0', formatVersion: 1 })).toEqual({ status: 'same' });
    expect(compatibility({ appVersion: '1.1', formatVersion: 1 }, { appVersion: '1.0', formatVersion: 1 })).toEqual({ status: 'appDiffers' });
    expect(compatibility({ appVersion: '2.0', formatVersion: 2 }, { appVersion: '1.0', formatVersion: 1 })).toEqual({ status: 'remoteMustUpdate' });
  });
});

describe('succession', () => {
  const order = successionOrder([
    { instanceId: 'c', pairedAt: 30 },
    { instanceId: 'a', pairedAt: 10 },
    { instanceId: 'b', pairedAt: 20 },
  ]);

  it('orders operators by pairing', () => {
    expect(order).toEqual(['a', 'b', 'c']);
  });

  it('shows "Tomar el control" only to the next one alive', () => {
    const alive = new Set(['a', 'b', 'c']);
    expect(takeoverView(order, alive, 'a', false)).toEqual({ kind: 'canTakeOver' });
    expect(takeoverView(order, alive, 'b', false)).toEqual({ kind: 'waiting', for: 'a' });
    expect(takeoverView(order, new Set(['b', 'c']), 'b', false)).toEqual({ kind: 'canTakeOver' });
    expect(takeoverView(order, alive, 'a', true)).toEqual({ kind: 'none' });
  });
});

describe('assignment', () => {
  it('moves a device to a new phone and tells the old one', () => {
    let a = assign({}, 'dev-phone', 'phone-1').assignments;
    const r = assign(a, 'dev-phone', 'phone-2');
    expect(r.replaced).toBe('phone-1');
    a = r.assignments;
    expect(whoAmI(a, 'phone-2', null)).toEqual({ deviceId: 'dev-phone' });
    expect(whoAmI(a, 'phone-1', 'dev-phone')).toEqual({ replaced: 'dev-phone' });
    expect(whoAmI(a, 'phone-3', null)).toBeNull();
  });
});

describe('what each device receives', () => {
  it('sends an actor only its part, its media and its system, never the trash', () => {
    const p = marta();
    p.trash.push({ id: 't', kind: 'media', deletedAt: '2026-11-25', origin: {}, item: {} });
    const actor = projectForActor(p, 'dev-laptop', ['scene-1']);
    expect(actor.devices.map((d) => d.id)).toEqual(['dev-laptop']);
    expect(actor.scenes[0]!.participants.map((x) => x.deviceId)).toEqual(['dev-laptop']);
    expect(actor.media).toEqual([]);
    expect(actor.trash).toEqual([]);
    const phoneSlice = projectForActor(p, 'dev-phone', ['scene-1']);
    expect(phoneSlice.media.map((m) => m.id).sort()).toEqual(['m-photo', 'm-ping', 'm-ring']);
    expect(projectForActor(p, 'dev-phone', []).scenes).toEqual([]);
    // The slice loads on the actor without broken references.
    const loaded = loadProject(JSON.parse(JSON.stringify(phoneSlice)), projectChain, { actorSlice: true });
    expect(loaded.status === 'ok' && loaded.notices).toEqual([]);
    expect(projectForOperator(p).trash).toEqual([]);
    expect(projectForOperator(p).scenes).toHaveLength(1);
  });

  it('blocks sending and changing scene while the clock runs', () => {
    expect(guardWhileRunning(true, 'push')?.code).toBe('blockedWhileClockRunning');
    expect(guardWhileRunning(false, 'activateScene')).toBeNull();
  });

  it('warns the operator once a take runs past its duration, without cutting it', () => {
    const take = { id: 'take-1', durationUs: 30 * S };
    expect(takeOverrun(take, 30 * S)).toBeNull();
    expect(takeOverrun(take, 31 * S)).toEqual({ code: 'takeOverrun', params: { takeId: 'take-1', durationUs: 30 * S, overUs: 1 * S } });
    expect(takeOverrun({ id: 'take-2' }, 99 * S)).toBeNull();
  });
});

describe('supervision by replica', () => {
  it('sends the full state first, then only what changed, and asks again on a gap', () => {
    const d = new Driver(phone());
    d.at(1 * S);
    const s0 = d.state;
    const full = replicaUpdate(null, s0, 0);
    d.at(4 * S);
    const delta = replicaUpdate(s0, d.state, 1);
    expect(Object.keys(delta.changes)).toContain('screen');
    expect(Object.keys(delta.changes)).not.toContain('deviceId');
    expect(Object.keys(delta.changes)).not.toContain('vars');
    const copy = applyReplica(applyReplica(null, full), delta);
    expect(copy?.state).toEqual(d.state);
    expect(applyReplica(applyReplica(null, full), { ...delta, seq: 5 })).toBeNull();
  });

  it('sends only the variables that changed', () => {
    const d = new Driver(phone());
    d.at(1 * S);
    const s0 = d.state;
    const before = replicaUpdate(null, s0, 0);
    d.send(2 * S, { type: 'variableOp', op: { variableId: 'v-count', deviceId: 'dev-laptop', atUs: 2 * S, seq: 1, run: 0, kind: 'set', value: 3 } });
    const delta = replicaUpdate(s0, d.state, 1);
    expect(Object.keys(delta.vars?.values ?? {})).toEqual(['v-count']);
    expect(delta.vars?.initial).toBeUndefined();
    expect(applyReplica(applyReplica(null, before), delta)?.state).toEqual(d.state);
  });
});

describe('wire', () => {
  it('accepts known messages and rejects anything else', () => {
    expect(parseWire({ type: 'ping', t0: 1 })).toEqual({ type: 'ping', t0: 1 });
    expect(parseWire({ type: 'ping', t0: 1, extra: true })).toBeNull();
    expect(parseWire({ type: 'format-disk' })).toBeNull();
  });
});
