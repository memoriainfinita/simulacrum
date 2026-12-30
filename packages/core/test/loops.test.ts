// SPDX-License-Identifier: GPL-3.0-or-later
// Flows that go round for ever, between devices or on one: every derivation
// ends, and a loop between devices stops at the chain limit as one inside a
// device does (2026-12-29).
import { describe, expect, it } from 'vitest';
import { deriveSceneTimeline, runScene } from '../src/analysis/scene.ts';
import { deriveTimeline, MAX_INSTANTS } from '../src/analysis/timeline.ts';
import type { Effect } from '../src/engine/types.ts';
import type { Action, Project } from '../src/model/schema.ts';
import { marta, phone, S } from './helpers.ts';

/** Phone and laptop answer each other's message at once, from 00:01; `first` runs on the phone. */
function pingPong(answer: { phone: Action[]; laptop: Action[] }): Project {
  const p = marta();
  const scene = p.scenes[0]!;
  const a = scene.participants.find((x) => x.deviceId === 'dev-phone')!;
  const b = scene.participants.find((x) => x.deviceId === 'dev-laptop')!;
  scene.messages.push({ id: 'ping', name: 'ping', from: 'dev-phone', to: 'dev-laptop' }, { id: 'pong', name: 'pong', from: 'dev-laptop', to: 'dev-phone' });
  a.rules.push({ id: 'r1', event: { type: 'sceneTime', atUs: S }, actions: [{ type: 'sendMessage', messageId: 'ping' }] });
  a.rules.push({ id: 'r2', event: { type: 'messageReceived', messageId: 'pong' }, actions: answer.phone });
  b.rules.push({ id: 'r3', event: { type: 'messageReceived', messageId: 'ping' }, actions: answer.laptop });
  return p;
}

function run(p: Project) {
  const effects: Effect[] = [];
  const r = runScene(p, 'scene-1', null, 60 * S, (_d, _before, out) => effects.push(...out));
  return { ...r, sent: effects.filter((e) => e.type === 'sendMessage' && /^p[io]ng$/.test(e.envelope.messageId)).length, limits: effects.filter((e) => e.type === 'notice' && e.notice.code === 'chainLimit').length };
}

describe('loops between devices', () => {
  it('two devices that answer each other stop at the chain limit, with its notice', () => {
    const r = run(pingPong({ phone: [{ type: 'sendMessage', messageId: 'ping' }], laptop: [{ type: 'sendMessage', messageId: 'pong' }] }));
    // The first one leaves at depth 1; the one of depth 33 is dropped on arrival.
    expect(r.sent).toBe(33);
    expect(r.limits).toBe(1);
  });

  it('also through a sound of zero length that answers when it ends', () => {
    const p = pingPong({ phone: [{ type: 'sendMessage', messageId: 'ping' }], laptop: [{ type: 'playSound', mediaId: 'm-zero', loop: false }] });
    p.media.push({ id: 'm-zero', name: 'zero', kind: 'sound', file: 'assets/zero.ogg', durationUs: 0 });
    p.scenes[0]!.participants.find((x) => x.deviceId === 'dev-laptop')!.rules.push({ id: 'r4', event: { type: 'mediaEnded', mediaId: 'm-zero' }, actions: [{ type: 'sendMessage', messageId: 'pong' }] });
    const r = run(p);
    expect(r.sent).toBeGreaterThan(2);
    expect(r.sent).toBeLessThanOrEqual(33);
    expect(r.limits).toBe(1);
  });

  it('also through a shared variable each one adds to when it changes', () => {
    const p = marta();
    const scene = p.scenes[0]!;
    scene.variables.push({ id: 'v-loop', name: 'loop', type: 'number', initial: 0, showInOperator: false });
    const add: Action = { type: 'incrementVariable', variableId: 'v-loop', by: 1 };
    scene.participants[0]!.rules.push({ id: 'r1', event: { type: 'sceneTime', atUs: S }, actions: [add] });
    // Each sets its own value when it changes, so the others see it change again.
    for (const x of scene.participants) x.rules.push({ id: `r-${x.deviceId}`, event: { type: 'variableChanged', variableId: 'v-loop' }, actions: [{ type: 'setVariable', variableId: 'v-loop', value: scene.participants.indexOf(x) }] });
    const effects: Effect[] = [];
    runScene(p, 'scene-1', null, 60 * S, (_d, _b, out) => effects.push(...out));
    expect(effects.filter((e) => e.type === 'broadcastVariable').length).toBeLessThan(200);
  });
});

describe('a flow that goes round every millisecond', () => {
  const spinning = (): Project => {
    const p = marta();
    const part = p.scenes[0]!.participants.find((x) => x.deviceId === 'dev-phone')!;
    const turn = (id: string, to: string) => ({ id, name: id, kind: 'normal' as const, mode: 'build' as const, elements: [], rules: [{ id: `r-${id}`, event: { type: 'screenTime' as const, atUs: 1_000 }, actions: [{ type: 'back' as const }, { type: 'goTo' as const, screenId: to }] }] });
    part.screens.push(turn('s-a', 's-b'), turn('s-b', 's-a'));
    part.startScreenId = 's-a';
    // Nothing else takes it out of the loop.
    part.rules = [];
    return p;
  };

  it('is cut at the limit of instants and says so', () => {
    const p = spinning();
    const one = deriveTimeline(phone(p), null, 600 * S);
    expect(one.truncated).toBe(true);
    expect(one.screens.length).toBeLessThanOrEqual(2 * MAX_INSTANTS + 1);
    expect(deriveSceneTimeline(p, 'scene-1', null, 600 * S).truncated).toBe(true);
  }, 60_000);
});
