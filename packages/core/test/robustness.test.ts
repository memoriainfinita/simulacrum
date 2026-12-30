// SPDX-License-Identifier: GPL-3.0-or-later
// Regressions found in the review of 2026-11-25.
import { describe, expect, it } from 'vitest';
import { ANY_SCREEN, flowMap } from '../src/analysis/map.ts';
import { deriveSceneTimeline, seekScene } from '../src/analysis/scene.ts';
import { seek } from '../src/engine/seek.ts';
import { conversationView, fieldText, frameView, renderText } from '../src/engine/view.ts';
import { loadProject } from '../src/format/load.ts';
import { checkIntegrity } from '../src/format/integrity.ts';
import type { Action, Project } from '../src/model/schema.ts';
import { createContext } from '../src/engine/context.ts';
import { flowFingerprint, flowMatches } from '../src/log/fingerprint.ts';
import { projectForActor } from '../src/protocol/control.ts';
import { projectChain } from '../src/format/versions.ts';
import { nextWake } from '../src/engine/step.ts';
import { deriveTimeline } from '../src/analysis/timeline.ts';
import { Driver, laptop, marta, phone, S } from './helpers.ts';

const Z = 500_000;
const logVar = (p: Project) => p.scenes[0]!.variables.push({ id: 'v-log', name: 'log', type: 'text', initial: '', showInOperator: false });
const setLog = (value: string) => [{ type: 'setVariable' as const, variableId: 'v-log', value }];
const envelope = (seq: number, run = 0) => ({ messageId: 'msg-arrived', from: 'dev-laptop', to: 'dev-phone', sentAtUs: 0, seq, run });

describe('chains through timers', () => {
  it('stops a sound of zero length that replays itself at the chain limit', () => {
    const p = marta();
    p.media.push({ id: 'm-zero', name: 'cero', kind: 'sound', file: 'assets/cero.ogg', durationUs: 0 });
    const part = p.scenes[0]!.participants[0]!;
    part.rules.push({ id: 'again', event: { type: 'mediaEnded', mediaId: 'm-zero' }, actions: [{ type: 'playSound', mediaId: 'm-zero', loop: false }] });
    part.screens[0]!.rules.push({ id: 'first', event: { type: 'screenShown' }, actions: [{ type: 'playSound', mediaId: 'm-zero', loop: false }] });
    const d = new Driver(phone(p, { chainLimit: 8 }));
    d.at(Z);
    expect(d.of('notice').map((n) => n.notice.code)).toContain('chainLimit');
    expect(d.of('playSound').length).toBeLessThanOrEqual(10);
  });
});

describe('timeline', () => {
  it('shows a sound that starts and ends at the same instant', () => {
    const p = marta();
    p.media.push({ id: 'm-zero', name: 'cero', kind: 'sound', file: 'assets/cero.ogg', durationUs: 0 });
    p.scenes[0]!.participants[0]!.screens[0]!.rules.push({ id: 'first', event: { type: 'screenShown' }, actions: [{ type: 'playSound', mediaId: 'm-zero', loop: false }] });
    const t = deriveTimeline(phone(p), 'take-1', 10 * S);
    expect(t.sounds[0]).toEqual({ mediaId: 'm-zero', fromUs: 0, toUs: 0 });
  });
});

describe('scene clock', () => {
  it('pauses at a future instant, at the same scene time on every device', () => {
    const d = new Driver(phone(), { autoStart: false });
    d.send(0, { type: 'clock', command: { kind: 'start', atCentralUs: 1 * S } });
    const zero = 1 * S + Z;
    d.send(zero + 1_900_000, { type: 'clock', command: { kind: 'pause', atCentralUs: zero + 2 * S } });
    expect(d.state.clock.running).toBe(true);
    d.at(zero + 5 * S);
    expect(d.state.clock.running).toBe(false);
    expect(frameView(d.ctx, d.state, zero + 5 * S).sceneUs).toBe(2 * S);
    d.send(20 * S, { type: 'clock', command: { kind: 'start', atCentralUs: 20 * S } });
    d.at(21 * S);
    expect(d.state.screen.id).toBe('s-call');
  });

  it('a pause that arrives late stops on arrival, says so, and loses no signal', () => {
    const d = new Driver(phone(), { autoStart: false });
    d.send(0, { type: 'clock', command: { kind: 'start', atCentralUs: 1 * S } });
    const zero = 1 * S + Z;
    d.send(zero + 2 * S, { type: 'clock', command: { kind: 'pause', atCentralUs: zero + 1_970_000 } });
    expect(d.of('notice').map((n) => n.notice.code)).toContain('clockCommandLate');
    expect(frameView(d.ctx, d.state, zero + 3 * S).sceneUs).toBe(2 * S);
    d.send(20 * S, { type: 'clock', command: { kind: 'start', atCentralUs: 20 * S } });
    d.at(21 * S);
    expect(d.state.screen).toEqual({ id: 's-call', enteredAtUs: 3 * S });
  });
});

describe('one 00:00 for the scene', () => {
  it('devices with and without slate reach 00:00 together and hear each other from the start', () => {
    const p = marta();
    p.scenes[0]!.participants.find((x) => x.deviceId === 'dev-laptop')!.rules.push({
      id: 'early',
      event: { type: 'sceneTime', atUs: 200_000 },
      actions: [{ type: 'sendMessage', messageId: 'msg-arrived' }],
    });
    const ph = new Driver(phone(p), { autoStart: false });
    const pc = new Driver(laptop(p), { autoStart: false });
    for (const d of [ph, pc]) d.send(0, { type: 'clock', command: { kind: 'start', atCentralUs: 1 * S } });
    expect(nextWake(ph.ctx, ph.state)).toBe(nextWake(pc.ctx, pc.state));
    // In the pre-roll: only the phone draws the slate; the laptop shows its idle screen.
    expect(frameView(ph.ctx, ph.state, 1_200_000)).toMatchObject({ preRoll: true, slate: true });
    expect(frameView(pc.ctx, pc.state, 1_200_000)).toMatchObject({ preRoll: true, slate: false });
    const sent = pc.at(1 * S + Z + 200_000).find((e) => e.type === 'sendMessage');
    if (sent?.type !== 'sendMessage') throw new Error('no message');
    ph.send(sent.envelope.sentAtUs + 1000, { type: 'message', envelope: sent.envelope });
    expect(ph.state.receivedMessages).toEqual(['msg-arrived']);
  });
});

describe('before 00:00', () => {
  it('ignores touches, commands and messages, keeps variables without rules, and starts on the start screen', () => {
    const p = marta();
    p.scenes[0]!.participants[0]!.rules.push({ id: 'w', event: { type: 'variableChanged', variableId: 'v-answered' }, actions: [{ type: 'incrementVariable', variableId: 'v-count', by: 1 }] });
    const d = new Driver(phone(p), { autoStart: false });
    d.send(1 * S, { type: 'clock', command: { kind: 'start', atCentralUs: 5 * S } });
    d.tap(2 * S, 'e-clock');
    d.send(2 * S, { type: 'command', commandId: 'cmd-hangup' });
    d.send(2 * S, { type: 'message', envelope: { ...envelope(1), sentAtUs: 2 * S } });
    d.send(2 * S, { type: 'variableOp', op: { variableId: 'v-answered', deviceId: 'dev-laptop', atUs: 2 * S, seq: 1, run: 0, kind: 'set', value: true } });
    expect(d.of('undefinedTap')).toHaveLength(0);
    expect(d.of('notice').map((n) => n.notice.params['reason'])).toContain('beforeStart');
    expect(d.state.vars.values['v-answered']).toBe(true);
    expect(d.state.vars.values['v-count']).toBe(0);
    d.at(5 * S + Z);
    expect(d.state.started).toBe(true);
    expect(d.state.screen).toEqual({ id: 's-lock', enteredAtUs: 0 });
  });
});

describe('rules and focus', () => {
  it('does not run the rules of a screen left in the same rule', () => {
    const p = marta();
    logVar(p);
    const call = p.scenes[0]!.participants[0]!.screens[1]!;
    call.elements[0]!.rules.push({ id: 'stale', event: { type: 'variableChanged', variableId: 'v-answered' }, actions: setLog('stale') });
    const d = new Driver(phone(p));
    d.at(Z + 3 * S);
    d.tap(Z + 4 * S, 'e-accept');
    expect(d.state.screen.id).toBe('s-chat');
    expect(d.state.vars.values['v-log']).toBe('');
  });

  it('releases the focus when something else is touched, so key rules fire again', () => {
    const p = marta();
    logVar(p);
    p.scenes[0]!.participants[0]!.screens[2]!.rules.push({ id: 'q', event: { type: 'key', combo: { key: 'q', ctrl: false, alt: false, shift: false, meta: false } }, actions: setLog('q') });
    const d = new Driver(phone(p), { takeId: 'take-2' });
    d.at(Z + 2 * S);
    d.tap(Z + 2 * S, 'e-conv');
    expect(d.state.focus).toBe('e-conv');
    d.send(Z + 3 * S, { type: 'pointer', gesture: 'tap', target: { kind: 'screen' }, x: 0, y: 0 });
    expect(d.state.focus).toBeNull();
    d.key(Z + 4 * S, 'q');
    expect(d.state.vars.values['v-log']).toBe('q');
  });

  it('a focused field keeps every key, Escape included', () => {
    const p = marta();
    logVar(p);
    p.scenes[0]!.participants[0]!.screens[2]!.rules.push({ id: 'esc', event: { type: 'key', combo: { key: 'Escape', ctrl: false, alt: false, shift: false, meta: false } }, actions: setLog('esc') });
    const d = new Driver(phone(p), { takeId: 'take-2' });
    d.at(Z + 2 * S);
    d.tap(Z + 2 * S, 'e-conv');
    d.key(Z + 3 * S, 'Escape');
    expect(d.state.vars.values['v-log']).toBe('');
    expect(d.state.focus).toBe('e-conv');
  });

  it('a key rule with modifiers and a physical key matches the key, whatever the layout writes', () => {
    const p = marta();
    const combo = { key: '@', code: 'Digit2', ctrl: false, alt: false, shift: true, meta: false };
    p.scenes[0]!.participants[0]!.rules.push({ id: 'k', event: { type: 'key', combo }, actions: [{ type: 'incrementVariable', variableId: 'v-count', by: 1 }] });
    const d = new Driver(phone(p));
    d.at(Z);
    d.send(Z + 1, { type: 'key', key: '"', code: 'Digit2', ctrl: false, alt: false, shift: true, meta: false });
    expect(d.state.vars.values['v-count']).toBe(1);
    d.send(Z + 2, { type: 'key', key: '@', code: 'KeyQ', ctrl: false, alt: false, shift: true, meta: false });
    expect(d.state.vars.values['v-count']).toBe(1);
  });

  it('going to the screen already shown adds no step to go back through', () => {
    const p = marta();
    p.scenes[0]!.participants[0]!.screens[0]!.elements[0]!.rules.push({ id: 'same', event: { type: 'tap' }, actions: [{ type: 'goTo', screenId: 's-lock' }] });
    const d = new Driver(phone(p));
    d.at(Z);
    d.tap(Z + 1, 'e-clock');
    expect(d.state.screen.id).toBe('s-lock');
    expect(d.state.history).toEqual([]);
  });

  it('"volver" with nowhere to go does not end the event', () => {
    const p = marta();
    const part = p.scenes[0]!.participants[0]!;
    part.screens[0]!.elements[0]!.rules.push({ id: 'b', event: { type: 'tap' }, actions: [{ type: 'back' }] });
    part.rules.push({ id: 'c', event: { type: 'tap' }, actions: [{ type: 'incrementVariable', variableId: 'v-count', by: 1 }] });
    const d = new Driver(phone(p));
    d.at(Z);
    d.tap(Z + 1, 'e-clock');
    expect(d.state.vars.values['v-count']).toBe(1);
  });
});

describe('messages', () => {
  it('ignores the same envelope delivered twice', () => {
    const p = marta();
    p.scenes[0]!.participants[0]!.rules.push({ id: 'got', event: { type: 'messageReceived', messageId: 'msg-arrived' }, actions: [{ type: 'incrementVariable', variableId: 'v-count', by: 1 }] });
    const d = new Driver(phone(p), { takeId: 'take-2' });
    d.at(Z + 1 * S);
    d.send(Z + 2 * S, { type: 'message', envelope: { ...envelope(7), sentAtUs: Z + 2 * S } });
    d.send(Z + 2 * S + 10, { type: 'message', envelope: { ...envelope(7), sentAtUs: Z + 2 * S } });
    expect(d.state.vars.values['v-count']).toBe(1);
  });

  it('drops messages and variable writes from another run of the take', () => {
    const d = new Driver(phone(), { takeId: 'take-2' });
    d.at(Z + 1 * S);
    d.send(Z + 2 * S, { type: 'message', envelope: { ...envelope(1, 3), sentAtUs: Z + 2 * S } });
    d.send(Z + 2 * S, { type: 'variableOp', op: { variableId: 'v-count', deviceId: 'dev-laptop', atUs: Z + 2 * S, seq: 1, run: 3, kind: 'set', value: 9 } });
    expect(d.state.receivedMessages).toEqual([]);
    expect(d.state.vars.values['v-count']).toBe(0);
    expect(d.of('notice').filter((n) => n.notice.code === 'otherRun')).toHaveLength(2);
  });
});

describe('conversation', () => {
  it('a contact reply that waits for the actor text comes after it', () => {
    const p = marta();
    const conv = p.scenes[0]!.participants[0]!.screens[2]!.elements[0]!;
    if (conv.type !== 'conversation') throw new Error('fixture');
    conv.items[2]!.arrival = { after: 'textSent' };
    const d = new Driver(phone(p), { takeId: 'take-2' });
    d.at(Z + 2 * S);
    d.tap(Z + 2 * S, 'e-conv');
    for (const ch of 'Voy ahora') d.key(Z + 3 * S, ch);
    d.key(Z + 4 * S, 'Enter');
    expect(conversationView(d.ctx, d.state, 'e-conv', Z + 4 * S + 1)?.typing).toBe(true);
    d.at(Z + 4 * S + 800_000);
    expect(conversationView(d.ctx, d.state, 'e-conv', Z + 4 * S + 800_000)?.items.map((i) => i.id)).toEqual(['i1', 'i2', 'i3']);
  });
});

describe('view', () => {
  it('time on screen inside a popup counts from the popup', () => {
    const d = new Driver(phone());
    d.at(Z + 33 * S);
    expect(d.state.popup?.id).toBe('s-battery');
    expect(renderText(d.ctx, d.state, [{ marker: 'screenTime' }], Z + 33 * S, 's-battery')).toBe('0:03');
    expect(renderText(d.ctx, d.state, [{ marker: 'screenTime' }], Z + 33 * S, 's-lock')).toBe('0:10');
    expect(frameView(d.ctx, d.state, Z + 33 * S).popupTimeUs).toBe(3 * S);
  });

  it('seek gives the effects that put the output at the instant', () => {
    const r = seek(phone(), 'take-1', 10 * S);
    expect(r.effects).toEqual([{ type: 'playSound', key: 1, mediaId: 'm-ring', offsetUs: 7 * S, loop: true }]);
  });
});

describe('integrity', () => {
  const codes = (p: Project) => checkIntegrity(p).map((n) => `${n.code}:${n.params['variableId'] ?? n.params['mediaId'] ?? n.params['event'] ?? n.params['screenId'] ?? ''}`);

  it('the example has no notices', () => {
    expect(checkIntegrity(marta())).toEqual([]);
  });

  it('checks values against the variable type', () => {
    const p = marta();
    const scene = p.scenes[0]!;
    scene.variables[1]!.initial = 'x';
    scene.variables.push({ id: 'v-mood', name: 'ánimo', type: 'option', initial: 'a', showInOperator: false });
    scene.takes[0]!.initial.variables['v-answered'] = 3;
    scene.participants[0]!.rules.push(
      { id: 'bad-set', event: { type: 'sceneTime', atUs: 1 }, actions: [{ type: 'setVariable', variableId: 'v-count', value: 'many' }] },
      { id: 'bad-cmp', event: { type: 'sceneTime', atUs: 2 }, condition: { type: 'compare', variableId: 'v-answered', op: 'lt', value: 1 }, actions: [] },
    );
    expect(codes(p)).toEqual(expect.arrayContaining(['invalidValue:v-count', 'invalidValue:v-mood', 'invalidValue:v-answered']));
    expect(codes(p).filter((c) => c === 'invalidValue:v-count')).toHaveLength(2);
    expect(codes(p).filter((c) => c === 'invalidValue:v-answered')).toHaveLength(2);
  });

  it('flags overlay start screens, media of the wrong kind and events that never reach a rule', () => {
    const p = marta();
    const part = p.scenes[0]!.participants[0]!;
    p.scenes[0]!.takes[1]!.initial.startScreens['dev-phone'] = 's-battery';
    // The call component's icon must be an image.
    const caller = part.screens[1]!.elements[0]!;
    if (caller.type !== 'system') throw new Error('fixture');
    caller.iconMediaId = 'm-ring';
    part.screens[0]!.elements[0]!.rules.push({ id: 'el-shown', event: { type: 'screenShown' }, actions: [] });
    part.rules.push({ id: 'pc-only', event: { type: 'click' }, actions: [] });
    expect(codes(p)).toEqual(expect.arrayContaining(['overlayStartScreen:s-battery', 'mediaKindMismatch:m-ring', 'ruleNeverFires:screenShown', 'eventNotForDevice:click']));
  });

  it('the actor slice keeps only its own start screens', () => {
    const p = marta();
    p.scenes[0]!.takes[0]!.initial.startScreens['dev-laptop'] = 's-desk';
    const slice = projectForActor(p, 'dev-phone', ['scene-1']);
    expect(slice.scenes[0]!.takes[0]!.initial.startScreens).toEqual({});
    const loaded = loadProject(JSON.parse(JSON.stringify(slice)), projectChain, { actorSlice: true });
    expect(loaded.status === 'ok' && loaded.notices).toEqual([]);
  });
});

describe('flow map', () => {
  it('draws a notification tap from any screen', () => {
    const map = flowMap(marta().scenes[0]!.participants[0]!);
    expect(map.edges.find((e) => e.ruleId === 'r-missed' && e.to === 's-call')?.from).toBe(ANY_SCREEN);
  });
});

describe('whole scene', () => {
  const withTimedMessage = () => {
    const p = marta();
    p.scenes[0]!.participants.find((x) => x.deviceId === 'dev-laptop')!.rules.push({
      id: 'arrive',
      event: { type: 'sceneTime', atUs: 5 * S },
      actions: [{ type: 'sendMessage', messageId: 'msg-arrived' }],
    });
    return p;
  };

  it('derives every device and the variables track', () => {
    const t = deriveSceneTimeline(withTimedMessage(), 'scene-1', 'take-1', 60 * S);
    expect(Object.keys(t.devices).sort()).toEqual(['dev-laptop', 'dev-phone']);
    expect(t.devices['dev-phone']!.screens[1]).toEqual({ screenId: 's-call', overlay: false, fromUs: 3 * S, toUs: 23 * S });
    expect(t.variables).toEqual([{ variableId: 'v-count', value: 1, atUs: 3 * S, deviceId: 'dev-phone' }]);
  });

  it('seeking the scene carries what other devices sent by time', () => {
    const r = seekScene(withTimedMessage(), 'scene-1', 'take-1', 10 * S);
    expect(r['dev-phone']!.state.receivedMessages).toEqual(['msg-arrived']);
    expect(r['dev-laptop']!.state.vars.values['v-count']).toBe(1);
    expect(r['dev-phone']!.state.clock.running).toBe(false);
    expect(r['dev-phone']!.effects).toEqual([{ type: 'playSound', key: 1, mediaId: 'm-ring', offsetUs: 7 * S, loop: true }]);
  });
});

describe('system variables stay in their range (2026-12-29)', () => {
  const after = (actions: Action[]) => {
    const p = marta();
    p.scenes[0]!.participants[0]!.rules.push({ id: 'r-sys', event: { type: 'key', combo: { key: 'x', ctrl: false, alt: false, shift: false, meta: false } }, actions });
    const d = new Driver(phone(p));
    d.at(S);
    d.key(2 * S, 'x');
    return d.state.vars.values;
  };

  it('a rule that subtracts too much stops at 0, and at the top when it adds', () => {
    expect(after([{ type: 'incrementVariable', variableId: 'system:battery', by: -500 }])['system:battery']).toBe(0);
    expect(after([{ type: 'incrementVariable', variableId: 'system:battery', by: 500 }])['system:battery']).toBe(100);
    expect(after([{ type: 'setVariable', variableId: 'system:signal', value: 9 }])['system:signal']).toBe(4);
    expect(after([{ type: 'setVariable', variableId: 'system:wifi', value: -1 }])['system:wifi']).toBe(0);
  });

  it('counts from the limit afterwards', () => {
    const add = (by: number): Action => ({ type: 'incrementVariable', variableId: 'system:battery', by });
    expect(after([add(-500), add(7)])['system:battery']).toBe(7);
  });
});

describe('free typing in a field (2026-12-29)', () => {
  it('leaves the field empty once sent', () => {
    const p = marta();
    p.devices.find((x) => x.id === 'dev-phone')!.simulation.scripted = false;
    const part = p.scenes[0]!.participants.find((x) => x.deviceId === 'dev-phone')!;
    const start = part.screens.find((x) => x.id === part.startScreenId)!;
    const like = p.scenes[0]!.participants.flatMap((x) => x.screens.flatMap((q) => q.elements)).find((e) => e.type === 'conversation' || e.type === 'field')!;
    start.elements.push({ id: 'e-free', name: 'free', frame: like.frame, rules: [], type: 'field', script: '' } as never);
    const d = new Driver(phone(p));
    d.at(S);
    d.tap(S + 1, 'e-free');
    for (const k of ['h', 'i']) d.key(S + 2, k);
    expect(fieldText(d.ctx, d.state, 'e-free')).toBe('hi');
    d.key(S + 3, 'Enter');
    expect(fieldText(d.ctx, d.state, 'e-free')).toBe('');
  });
});

describe('fingerprint of a real device (2026-12-29)', () => {
  const scene3 = () => {
    const p = marta();
    const scene = p.scenes[0]!;
    // A slate on both devices and a message the phone has no part in.
    scene.slate = { ...scene.slate, enabled: true, deviceIds: scene.participants.map((x) => x.deviceId) };
    scene.messages.push({ id: 'other', name: 'other', from: 'dev-laptop', to: 'dev-tv' });
    scene.takes[0]!.initial.startScreens['dev-laptop'] = 's-desk';
    return p;
  };
  const print = (p: Project) => flowFingerprint(createContext(p, 'scene-1', 'dev-phone'), 'take-1');

  it('is the same from its part of the project as from the whole project', () => {
    const p = scene3();
    expect(print(projectForActor(p, 'dev-phone', ['scene-1']))).toBe(print(p));
  });

  it('does not change with the cutout the device measures, but does with its own slate', () => {
    const p = scene3();
    const before = print(p);
    p.devices.find((x) => x.id === 'dev-phone')!.cutout = { top: 30, right: 0, bottom: 0, left: 0 };
    expect(print(p)).toBe(before);
    p.scenes[0]!.slate.deviceIds = ['dev-laptop'];
    expect(print(p)).not.toBe(before);
  });

  it('a log recorded before, from the whole project or from its part, still matches', () => {
    // Hashes the version before gave for this same scene.
    const ctx = createContext(scene3(), 'scene-1', 'dev-phone');
    for (const flow of ['0dd1d7fd5dc958', '13659d7549b439']) expect(flowMatches(ctx, { takeId: 'take-1', flow })).toBe(true);
    expect(flowMatches(ctx, { takeId: 'take-1', flow: '00000000000000' })).toBe(false);
  });
});
