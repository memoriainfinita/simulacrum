// SPDX-License-Identifier: GPL-3.0-or-later
import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { flowMap } from '../src/analysis/map.ts';
import { ruleKey, ruleNotices } from '../src/analysis/rules.ts';
import type { EditResult } from '../src/edit/history.ts';
import { remove, update } from '../src/edit/ops.ts';
import { actionAt, connectScreens, moveRule, removeAction } from '../src/edit/rules.ts';
import { applyPatches } from '../src/edit/tx.ts';
import { ProjectSchema, type Project } from '../src/model/schema.ts';
import { marta } from './helpers.ts';

function ok(r: EditResult) {
  if (r.status !== 'ok') throw new Error(`refused: ${JSON.stringify(r.notice)}`);
  const parsed = v.safeParse(ProjectSchema, r.change.project);
  if (!parsed.success) throw new Error(`invalid project: ${JSON.stringify(parsed.issues[0]?.path?.map((p) => p.key))}`);
  return r.change;
}
const refused = (r: EditResult) => (r.status === 'refused' ? r.notice.code : 'ok');
const phone = (p: Project) => p.scenes[0]!.participants.find((x) => x.deviceId === 'dev-phone')!;
const screen = (p: Project, id: string) => phone(p).screens.find((s) => s.id === id)!;
const at = { sceneId: 'scene-1', deviceId: 'dev-phone' };

describe('connecting screens', () => {
  it('adds a rule with Ir a pantalla on the screen, one step, and the map draws it', () => {
    const p = marta();
    const c = ok(connectScreens(p, { ...at, screenId: 's-lock' }, 's-chat', { type: 'swipe', direction: 'up' }, 'r-new'));
    expect(screen(c.project, 's-lock').rules).toEqual([{ id: 'r-new', event: { type: 'swipe', direction: 'up' }, actions: [{ type: 'goTo', screenId: 's-chat' }] }]);
    expect(c.label).toEqual({ code: 'connect', params: { from: 'Bloqueo', to: 'Chat' } });
    const edge = flowMap(phone(c.project)).edges.find((e) => e.ruleId === 'r-new')!;
    expect(edge).toMatchObject({ from: 's-lock', to: 's-chat', actionPath: [0] });
    expect(applyPatches(c.project, c.inverse)).toEqual(p);
  });

  it('puts the rule on an element when one is given', () => {
    const c = ok(connectScreens(marta(), { ...at, screenId: 's-call', elementId: 'e-caller' }, 's-chat', { type: 'tap' }, 'r-new'));
    expect(screen(c.project, 's-call').elements.find((e) => e.id === 'e-caller')!.rules.map((r) => r.id)).toEqual(['r-new']);
  });

  it('refuses an event the engine never delivers there', () => {
    // Screen shown goes to the screen, never to an element; scene time lives on the device.
    expect(refused(connectScreens(marta(), { ...at, screenId: 's-call', elementId: 'e-accept' }, 's-chat', { type: 'screenShown' }, 'r-new'))).toBe('ruleLevelRefused');
    expect(refused(connectScreens(marta(), { ...at, screenId: 's-call' }, 's-chat', { type: 'sceneTime', atUs: 0 }, 'r-new'))).toBe('ruleLevelRefused');
    expect(refused(connectScreens(marta(), { ...at, screenId: 's-call' }, 's-gone', { type: 'tap' }, 'r-new'))).toBe('notFound');
  });
});

describe('moving a rule', () => {
  const accept = { kind: 'rule' as const, ...at, screenId: 's-call', elementId: 'e-accept', ruleId: 'r-accept' };

  it('takes it from an element to its screen, and back with undo', () => {
    const p = marta();
    const c = ok(moveRule(p, accept, { screenId: 's-call' }));
    expect(screen(c.project, 's-call').elements.find((e) => e.id === 'e-accept')!.rules).toEqual([]);
    expect(screen(c.project, 's-call').rules.map((r) => r.id)).toEqual(['r-missed', 'r-accept']);
    expect(c.label.code).toBe('moveRule');
    expect(applyPatches(c.project, c.inverse)).toEqual(p);
  });

  it('refuses a place where its event never fires', () => {
    // Time on screen lives on the screen: not on the device.
    expect(refused(moveRule(marta(), { kind: 'rule', ...at, screenId: 's-call', ruleId: 'r-missed' }, {}))).toBe('ruleLevelRefused');
  });

  it('to the same place is no change', () => {
    const c = ok(moveRule(marta(), accept, { screenId: 's-call', elementId: 'e-accept' }));
    expect(c.patches).toEqual([]);
  });
});

describe('removing one action', () => {
  const missed = { kind: 'rule' as const, ...at, screenId: 's-call', ruleId: 'r-missed' };

  it('takes the Ir a pantalla out and keeps the rest of the rule', () => {
    const p = marta();
    const goTo = flowMap(phone(p)).edges.find((e) => e.ruleId === 'r-missed' && e.from === 's-call')!;
    expect(actionAt(screen(p, 's-call').rules[0]!.actions, goTo.actionPath)?.type).toBe('goTo');
    const c = ok(removeAction(p, missed, goTo.actionPath));
    expect(screen(c.project, 's-call').rules[0]!.actions.map((a) => a.type)).toEqual(['stopSound', 'notify']);
    expect(c.label).toEqual({ code: 'removeAction', params: { id: 'r-missed', type: 'goTo' } });
  });

  it('removes a nested action by its path', () => {
    const p = marta();
    const r = screen(p, 's-call').rules[0]!;
    r.actions.push({ type: 'if', condition: { type: 'compare', variableId: 'v-answered', op: 'eq', value: true }, then: [], else: [{ type: 'back' }, { type: 'closePopup' }] });
    const c = ok(removeAction(p, missed, [3, 'else', 0]));
    expect(actionAt(screen(c.project, 's-call').rules[0]!.actions, [3, 'else', 0])?.type).toBe('closePopup');
  });

  it('removes the rule when that action was all of it', () => {
    const p = ok(connectScreens(marta(), { ...at, screenId: 's-lock' }, 's-chat', { type: 'tap' }, 'r-new')).project;
    const c = ok(removeAction(p, { kind: 'rule', ...at, screenId: 's-lock', ruleId: 'r-new' }, [0]));
    expect(screen(c.project, 's-lock').rules).toEqual([]);
    expect(c.label.code).toBe('remove');
  });
});

describe('notices of each rule', () => {
  it('none on the example', () => {
    const n = ruleNotices(marta());
    expect([...n.entries()].filter(([, list]) => list.some((x) => x.code !== 'backMayLeave' && x.code !== 'vibrateUnsupported'))).toEqual([]);
  });

  it('a screen, a variable and an option that are gone, and an event the device lacks', () => {
    let p = marta();
    p = ok(remove(p, { kind: 'variable', sceneId: 'scene-1', id: 'v-answered' })).project;
    const n = ruleNotices(p);
    expect(n.get(ruleKey('scene-1', 'dev-phone', 'r-accept'))?.map((x) => x.code)).toContain('brokenReference');
    const q = marta();
    q.scenes[0]!.participants.find((x) => x.deviceId === 'dev-laptop')!.screens[0]!.rules.push({ id: 'r-swipe', event: { type: 'swipe', direction: 'up' }, actions: [{ type: 'vibrate', patternUs: [200_000] }] });
    const m = ruleNotices(q).get(ruleKey('scene-1', 'dev-laptop', 'r-swipe'))!.map((x) => x.code);
    expect(m).toEqual(expect.arrayContaining(['eventNotForDevice', 'vibrateUnsupported']));
  });

  it('Volver informs that it may leave the app', () => {
    const p = ok(update(marta(), { kind: 'rule', ...at, screenId: 's-battery', elementId: 'e-ok', ruleId: 'r-ok' }, {})).project;
    phone(p).rules.push({ id: 'r-back', event: { type: 'back' }, actions: [{ type: 'back' }] });
    expect(ruleNotices(p).get(ruleKey('scene-1', 'dev-phone', 'r-back'))?.map((x) => x.code)).toEqual(['backMayLeave']);
  });
});
