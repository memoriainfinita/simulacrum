// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { nextWake } from '../src/engine/step.ts';
import { conversationView, fieldText, frameView, renderText } from '../src/engine/view.ts';
import type { Project } from '../src/model/schema.ts';
import { applyOp, createStore } from '../src/vars/store.ts';
import { Driver, marta, phone, laptop, S } from './helpers.ts';

/** The phone has a 0.5 s slate: scene 00:00 is central 0.5 s. */
const Z = 500_000;

describe('take start and time signals', () => {
  it('shows the slate before 00:00 and ignores touches during it', () => {
    const d = new Driver(phone());
    expect(frameView(d.ctx, d.state, 100_000).slate).toBe(true);
    d.tap(100_000, 'e-clock');
    expect(d.of('undefinedTap')).toHaveLength(0);
    d.at(Z);
    expect(d.state.started).toBe(true);
    expect(frameView(d.ctx, d.state, Z).slate).toBe(false);
  });

  it('fires scene time on any screen, with its condition', () => {
    const d = new Driver(phone());
    d.at(Z + 3 * S - 1);
    expect(d.state.screen.id).toBe('s-lock');
    d.at(Z + 3 * S);
    expect(d.state.screen.id).toBe('s-call');
    expect(d.state.sounds.map((s) => s.mediaId)).toEqual(['m-ring']);
    expect(d.state.vars.values['v-count']).toBe(1);
  });

  it('does not ring in a take that starts already answered', () => {
    const d = new Driver(phone(), { takeId: 'take-2' });
    d.at(Z + 10 * S);
    expect(d.state.screen.id).toBe('s-chat');
    expect(d.state.vars.values['v-count']).toBe(0);
  });

  it('counts time on screen from entry and resets it on re-entry', () => {
    const d = new Driver(phone());
    d.at(Z + 3 * S);
    d.at(Z + 23 * S - 1);
    expect(d.state.screen.id).toBe('s-call');
    d.at(Z + 23 * S);
    expect(d.state.screen.id).toBe('s-lock');
    expect(d.state.notification?.action.title).toEqual([{ text: 'Llamada perdida' }]);
    expect(d.state.sounds).toHaveLength(0);
  });

  it('jumps over many signals in one step and fires them in order', () => {
    const d = new Driver(phone());
    d.at(Z + 40 * S);
    const navs = d.of('navigate').map((n) => [n.to, n.atUs]);
    expect(navs).toEqual([
      ['s-call', 3 * S],
      ['s-lock', 23 * S],
      ['s-battery', 30 * S],
    ]);
  });

  it('at the same instant: start of take, then scene time, then time on screen, then input', () => {
    const p = marta();
    const part = p.scenes[0]!.participants[0]!;
    const set = (value: string) => [{ type: 'setVariable' as const, variableId: 'v-log', value }];
    p.scenes[0]!.variables.push({ id: 'v-log', name: 'log', type: 'text', initial: '', showInOperator: false });
    // Already answered: the 3 s ring does not take the phone away from the lock screen.
    p.scenes[0]!.takes[0]!.initial.variables['v-answered'] = true;
    part.screens[0]!.rules.push(
      { id: 'shown', event: { type: 'screenShown' }, actions: set('shown') },
      { id: 'st0', event: { type: 'screenTime', atUs: 0 }, actions: set('screen0') },
      { id: 'st5', event: { type: 'screenTime', atUs: 5 * S }, actions: set('screen5') },
      { id: 'tap', event: { type: 'tap' }, actions: set('tap') },
    );
    part.rules.push(
      { id: 'sc0', event: { type: 'sceneTime', atUs: 0 }, actions: set('scene0') },
      { id: 'sc5', event: { type: 'sceneTime', atUs: 5 * S }, actions: set('scene5') },
    );
    const d = new Driver(phone(p));
    d.at(Z);
    expect(d.of('broadcastVariable').map((b) => b.op.value)).toEqual(['shown', 'scene0', 'screen0']);
    d.tap(Z + 5 * S, 'e-clock');
    expect(d.of('broadcastVariable').map((b) => b.op.value).slice(3)).toEqual(['scene5', 'screen5', 'tap']);
  });

  it('nextWake gives the central instant of the next signal', () => {
    const d = new Driver(phone());
    expect(nextWake(d.ctx, d.state)).toBe(Z);
    d.at(Z);
    expect(nextWake(d.ctx, d.state)).toBe(Z + 3 * S);
  });
});

describe('rules', () => {
  it('runs element, then screen, then device rules, and navigation ends the event', () => {
    const p = marta();
    const call = p.scenes[0]!.participants[0]!.screens[1]!;
    call.rules.push({ id: 'r-screen-tap', event: { type: 'tap' }, actions: [{ type: 'incrementVariable', variableId: 'v-count', by: 10 }] });
    const d = new Driver(phone(p));
    d.at(Z + 3 * S);
    d.tap(Z + 4 * S, 'e-accept');
    // The element rule navigated: the screen rule did not run.
    expect(d.state.vars.values['v-count']).toBe(1);
    expect(d.state.screen.id).toBe('s-chat');
    d.tap(Z + 5 * S, 'e-conv');
    expect(d.state.focus).toBe('e-conv');
  });

  it('runs every matching rule when none navigates', () => {
    const p = marta();
    const lock = p.scenes[0]!.participants[0]!.screens[0]!;
    lock.elements[0]!.rules.push({ id: 'a', event: { type: 'tap' }, actions: [{ type: 'incrementVariable', variableId: 'v-count', by: 1 }] });
    lock.rules.push({ id: 'b', event: { type: 'tap' }, actions: [{ type: 'incrementVariable', variableId: 'v-count', by: 10 }] });
    p.scenes[0]!.participants[0]!.rules.push({ id: 'c', event: { type: 'tap' }, actions: [{ type: 'incrementVariable', variableId: 'v-count', by: 100 }] });
    const d = new Driver(phone(p));
    d.at(Z);
    d.tap(Z + 1, 'e-clock');
    expect(d.state.vars.values['v-count']).toBe(111);
  });

  it('stops chained events at the limit and reports it', () => {
    const p = marta();
    const rules = p.scenes[0]!.participants[0]!.rules;
    rules.push(
      { id: 'loop-a', event: { type: 'variableChanged', variableId: 'v-count' }, actions: [{ type: 'incrementVariable', variableId: 'v-count', by: 1 }] },
    );
    const d = new Driver(phone(p, { chainLimit: 5 }));
    d.at(Z + 3 * S);
    expect(d.of('notice').map((n) => n.notice.code)).toContain('chainLimit');
    expect(d.state.vars.values['v-count']).toBe(1 + 5);
  });

  it('skips an action with a broken reference and reports it', () => {
    const p = marta();
    p.scenes[0]!.participants[0]!.rules.push({ id: 'broken', event: { type: 'sceneTime', atUs: 1 * S }, actions: [{ type: 'goTo', screenId: 'nope' }, { type: 'incrementVariable', variableId: 'v-count', by: 7 }] });
    const d = new Driver(phone(p));
    d.at(Z + 1 * S);
    expect(d.state.screen.id).toBe('s-lock');
    expect(d.state.vars.values['v-count']).toBe(7);
    expect(d.of('notice')[0]?.notice).toEqual({ code: 'brokenReference', params: { kind: 'screen', id: 'nope' } });
  });

  it('gives the undefined-tap response, never vibration on a PC', () => {
    const d = new Driver(phone());
    d.at(Z);
    d.tap(Z + 1, 'e-clock');
    expect(d.of('undefinedTap')).toEqual([{ type: 'undefinedTap', response: 'flash', x: 0, y: 0 }]);
    const pc = new Driver(laptop());
    pc.send(Z + 1, { type: 'pointer', gesture: 'click', target: { kind: 'screen' }, x: 5, y: 5 });
    expect(pc.state.started).toBe(true);
    expect(pc.of('undefinedTap')).toHaveLength(0);
  });

  it('runs a remote command only where its condition holds', () => {
    const d = new Driver(phone());
    d.send(Z + 1 * S, { type: 'command', commandId: 'cmd-hangup' });
    expect(d.of('navigate')).toHaveLength(0);
    d.at(Z + 3 * S);
    d.send(Z + 4 * S, { type: 'command', commandId: 'cmd-hangup' });
    expect(d.state.screen.id).toBe('s-lock');
    expect(d.state.sounds).toHaveLength(0);
  });
});

describe('popup', () => {
  it('opens over the screen, blocks touches below and keeps the time below running', () => {
    const p = marta();
    const rules = p.scenes[0]!.participants[0]!.rules;
    rules.push({ id: 'pop', event: { type: 'sceneTime', atUs: 5 * S }, actions: [{ type: 'goTo', screenId: 's-battery' }] });
    const d = new Driver(phone(p));
    d.at(Z + 5 * S);
    expect(d.state.popup?.id).toBe('s-battery');
    expect(d.state.screen.id).toBe('s-call');
    d.tap(Z + 6 * S, 'e-accept');
    expect(d.state.screen.id).toBe('s-call');
    // r-missed on the call screen still fires under the popup and closes it.
    d.at(Z + 23 * S);
    expect(d.state.screen.id).toBe('s-lock');
    expect(d.state.popup).toBeNull();
  });

  it('closes with Volver without repeating screen shown below', () => {
    const p = marta();
    p.scenes[0]!.participants[0]!.rules.push({ id: 'pop', event: { type: 'sceneTime', atUs: 1 * S }, actions: [{ type: 'goTo', screenId: 's-battery' }] });
    const lock = p.scenes[0]!.participants[0]!.screens[0]!;
    lock.rules.push({ id: 'shown', event: { type: 'screenShown' }, actions: [{ type: 'incrementVariable', variableId: 'v-count', by: 1 }] });
    const d = new Driver(phone(p));
    d.at(Z + 1 * S);
    expect(d.state.vars.values['v-count']).toBe(1);
    d.send(Z + 2 * S, { type: 'back' });
    expect(d.state.popup).toBeNull();
    expect(d.state.vars.values['v-count']).toBe(1);
  });

  it('counts being on X when a popup is over X', () => {
    const p = marta();
    const rules = p.scenes[0]!.participants[0]!.rules;
    rules.push({ id: 'pop', event: { type: 'sceneTime', atUs: 4 * S }, actions: [{ type: 'goTo', screenId: 's-battery' }] });
    const d = new Driver(phone(p));
    d.at(Z + 4 * S);
    d.send(Z + 5 * S, { type: 'command', commandId: 'cmd-hangup' });
    expect(d.state.screen.id).toBe('s-lock');
  });
});

describe('screen state and media', () => {
  it('keeps typed text, scroll and conversation when coming back; time on screen restarts', () => {
    const p = marta();
    const [lock, , chat] = p.scenes[0]!.participants[0]!.screens;
    chat!.rules.push({ id: 'away', event: { type: 'swipe', direction: 'right' }, actions: [{ type: 'goTo', screenId: 's-lock' }] });
    lock!.rules.push({ id: 'back-to-chat', event: { type: 'swipe', direction: 'left' }, actions: [{ type: 'goTo', screenId: 's-chat' }] });
    const d = new Driver(phone(p), { takeId: 'take-2' });
    d.at(Z + 2 * S);
    d.tap(Z + 2 * S, 'e-conv');
    d.key(Z + 2 * S + 1, 'x');
    d.key(Z + 2 * S + 2, 'y');
    d.send(Z + 2 * S + 3, { type: 'scroll', elementId: 'e-conv', offset: 120 });
    expect(fieldText(d.ctx, d.state, 'e-conv')).toBe('Vo');
    d.send(Z + 3 * S, { type: 'swipe', direction: 'right', target: { kind: 'screen' }, x: 0, y: 0 });
    expect(d.state.screen.id).toBe('s-lock');
    expect(d.state.focus).toBeNull();
    d.send(Z + 5 * S, { type: 'swipe', direction: 'left', target: { kind: 'screen' }, x: 0, y: 0 });
    expect(d.state.screen.id).toBe('s-chat');
    expect(fieldText(d.ctx, d.state, 'e-conv')).toBe('Vo');
    const view = conversationView(d.ctx, d.state, 'e-conv', Z + 5 * S);
    expect(view?.scroll).toBe(120);
    expect(view?.items.map((i) => i.id)).toEqual(['i1']);
    expect(frameView(d.ctx, d.state, Z + 6 * S).screenTimeUs).toBe(1 * S);
  });

  it('does not fire swipe inside a conversation or list', () => {
    const p = marta();
    p.scenes[0]!.participants[0]!.screens[2]!.rules.push({ id: 'away', event: { type: 'swipe', direction: 'right' }, actions: [{ type: 'goTo', screenId: 's-lock' }] });
    const d = new Driver(phone(p), { takeId: 'take-2' });
    d.at(Z + 1 * S);
    d.send(Z + 2 * S, { type: 'swipe', direction: 'right', target: { kind: 'element', elementId: 'e-conv' }, x: 0, y: 0 });
    expect(d.state.screen.id).toBe('s-chat');
  });

  it('ends sounds from their duration, not from the player', () => {
    const d = new Driver(phone(), { takeId: 'take-2' });
    d.at(Z);
    expect(d.state.sounds.map((s) => s.mediaId)).toEqual(['m-ping']);
    d.at(Z + 500_000 - 1);
    expect(d.state.sounds).toHaveLength(1);
    d.at(Z + 500_000);
    expect(d.state.sounds).toHaveLength(0);
  });

  it('keeps sounds across screens until stopped', () => {
    const d = new Driver(phone());
    d.at(Z + 3 * S);
    d.tap(Z + 4 * S, 'e-accept');
    expect(d.of('stopSound')).toHaveLength(1);
    expect(d.state.sounds.map((s) => s.mediaId)).toEqual(['m-ping']);
  });

  it('restarts a video when the screen is entered again', () => {
    const p = marta();
    const lock = p.scenes[0]!.participants[0]!.screens[0]!;
    lock.elements.push({ id: 'e-video', type: 'video', frame: { x: 0, y: 0, w: 1, h: 1 }, rules: [], mediaId: 'm-clip', loop: false, autoplay: true });
    const d = new Driver(phone(p));
    d.at(Z + 1 * S);
    expect(d.state.videos[0]?.startedAtUs).toBe(0);
    d.at(Z + 3 * S);
    expect(d.state.videos).toHaveLength(0);
    d.at(Z + 23 * S);
    expect(d.state.videos[0]?.startedAtUs).toBe(23 * S);
  });
});

describe('scripted typing', () => {
  it('advances one letter per key, Backspace undoes a step, Enter sends only when complete', () => {
    const d = new Driver(phone(), { takeId: 'take-2' });
    d.at(Z + 2 * S);
    d.tap(Z + 2 * S, 'e-conv');
    d.key(Z + 2 * S + 1, 'a');
    d.key(Z + 2 * S + 2, 'Backspace');
    expect(fieldText(d.ctx, d.state, 'e-conv')).toBe('');
    d.key(Z + 2 * S + 3, 'Enter');
    expect(d.of('sendMessage')).toHaveLength(0);
    for (let i = 0; i < 'Voy ahora'.length + 3; i++) d.key(Z + 3 * S + i, 'q');
    expect(fieldText(d.ctx, d.state, 'e-conv')).toBe('Voy ahora');
    d.key(Z + 4 * S, 'Enter');
    expect(d.of('sendMessage').map((m) => m.envelope.messageId)).toEqual(['msg-read']);
    expect(conversationView(d.ctx, d.state, 'e-conv', Z + 4 * S)?.items.map((i) => i.id)).toEqual(['i1', 'i2']);
    expect(fieldText(d.ctx, d.state, 'e-conv')).toBe('');
  });

  it('types a word per key on the PC profile', () => {
    const p = marta();
    p.devices[0]!.simulation.scriptedTyping = 'word';
    const d = new Driver(phone(p), { takeId: 'take-2' });
    d.at(Z + 2 * S);
    d.tap(Z + 2 * S, 'e-conv');
    d.key(Z + 2 * S + 1, 'x');
    expect(fieldText(d.ctx, d.state, 'e-conv')).toBe('Voy ');
  });
});

describe('conversation', () => {
  it('shows typing, then the item, timed from the first entry', () => {
    const d = new Driver(phone(), { takeId: 'take-2' });
    d.at(Z + 400_000);
    expect(conversationView(d.ctx, d.state, 'e-conv', Z + 400_000)?.typing).toBe(false);
    d.at(Z + 600_000);
    expect(conversationView(d.ctx, d.state, 'e-conv', Z + 600_000)?.typing).toBe(true);
    d.at(Z + 1 * S);
    const v = conversationView(d.ctx, d.state, 'e-conv', Z + 1 * S);
    expect(v?.typing).toBe(false);
    expect(v?.items.map((i) => i.id)).toEqual(['i1']);
  });

  it('waits for a message when the item says so, also if it arrived earlier', () => {
    const d = new Driver(phone(), { takeId: 'take-2' });
    d.at(Z + 1 * S);
    d.send(Z + 2 * S, { type: 'message', envelope: { messageId: 'msg-arrived', from: 'dev-laptop', to: 'dev-phone', sentAtUs: Z + 2 * S - 1000, seq: 1, run: 0 } });
    d.tap(Z + 3 * S, 'e-conv');
    for (const ch of 'Voy ahora') d.key(Z + 3 * S + 1, ch);
    d.key(Z + 4 * S, 'Enter');
    expect(conversationView(d.ctx, d.state, 'e-conv', Z + 4 * S)?.typing).toBe(true);
    d.at(Z + 4 * S + 800_000);
    expect(conversationView(d.ctx, d.state, 'e-conv', Z + 4 * S + 800_000)?.items.map((i) => i.id)).toEqual(['i1', 'i2', 'i3']);
  });
});

describe('conversation (version 2)', () => {
  type Conv = Extract<Project['scenes'][number]['participants'][number]['screens'][number]['elements'][number], { type: 'conversation' }>;
  const withConv = (edit: (c: Conv) => void) => {
    const p = marta();
    for (const sc of p.scenes[0]!.participants[0]!.screens) for (const e of sc.elements) if (e.id === 'e-conv') edit(e as Conv);
    return p;
  };

  it('brings an item at an instant of the scene, after its typing', () => {
    const p = withConv((c) => {
      c.items = [{ id: 'a', from: 'contact', text: 'Hola', arrival: { after: 'sceneTime', atUs: 3 * S }, typingUs: 500_000 }];
    });
    const d = new Driver(phone(p), { takeId: 'take-2' });
    d.at(Z + 2 * S + 400_000);
    expect(conversationView(d.ctx, d.state, 'e-conv', Z + 2 * S + 400_000)?.typing).toBe(false);
    d.at(Z + 2 * S + 600_000);
    expect(conversationView(d.ctx, d.state, 'e-conv', Z + 2 * S + 600_000)?.typing).toBe(true);
    d.at(Z + 3 * S);
    expect(conversationView(d.ctx, d.state, 'e-conv', Z + 3 * S)?.items.map((i) => i.id)).toEqual(['a']);
  });

  it('shows the actor items read by the conversation rule', () => {
    const read = (readWhen: Conv['readWhen'], to: number) => {
      const d = new Driver(phone(withConv((c) => (c.readWhen = readWhen))), { takeId: 'take-2' });
      d.at(Z + 1 * S);
      d.tap(Z + 1 * S + 1, 'e-conv');
      for (const ch of 'Voy ahora') d.key(Z + 1 * S + 2, ch);
      d.key(Z + 2 * S, 'Enter');
      if (to > 2) d.send(Z + 3 * S, { type: 'message', envelope: { messageId: 'msg-arrived', from: 'dev-laptop', to: 'dev-phone', sentAtUs: Z + 3 * S - 1000, seq: 1, run: 0 } });
      d.at(Z + 5 * S);
      return conversationView(d.ctx, d.state, 'e-conv', Z + 5 * S)!.items.find((i) => i.id === 'i2')!.read;
    };
    expect(read('never', 3)).toBe(false);
    expect(read('sent', 2)).toBe(true);
    expect(read('reply', 2)).toBe(false);
    expect(read('reply', 3)).toBe(true);
  });

  it('fires conversation ended on the element when the last item shows', () => {
    const p = withConv((c) => {
      c.items = [{ id: 'a', from: 'contact', text: 'Hola', arrival: { after: 'previous', delayUs: S }, typingUs: 0 }];
      c.rules.push({ id: 'end', event: { type: 'conversationEnded' }, actions: [{ type: 'setVariable', variableId: 'v-count', value: 42 }] });
    });
    const d = new Driver(phone(p), { takeId: 'take-2' });
    d.at(Z + S - 1);
    expect(d.state.vars.values['v-count']).not.toBe(42);
    d.at(Z + S);
    expect(d.state.vars.values['v-count']).toBe(42);
  });
});

describe('network inputs', () => {
  it('drops a message that arrives more than 2 s late', () => {
    const d = new Driver(phone(), { takeId: 'take-2' });
    d.send(Z + 5 * S, { type: 'message', envelope: { messageId: 'msg-arrived', from: 'dev-laptop', to: 'dev-phone', sentAtUs: Z + 2 * S, seq: 1, run: 0 } });
    expect(d.state.receivedMessages).toEqual([]);
    expect(d.of('notice')[0]?.notice.code).toBe('messageDropped');
  });

  it('fires variable changed for a remote write only when the final value changes', () => {
    const p = marta();
    p.scenes[0]!.participants[0]!.rules.push({ id: 'watch', event: { type: 'variableChanged', variableId: 'v-count' }, actions: [{ type: 'setVariable', variableId: 'v-answered', value: true }] });
    const d = new Driver(phone(p));
    d.send(Z, { type: 'variableOp', op: { variableId: 'v-count', deviceId: 'dev-laptop', atUs: 10, seq: 1, run: 0, kind: 'set', value: 0 } });
    expect(d.state.vars.values['v-answered']).toBe(false);
    d.send(Z + 1, { type: 'variableOp', op: { variableId: 'v-count', deviceId: 'dev-laptop', atUs: 11, seq: 2, run: 0, kind: 'set', value: 4 } });
    expect(d.state.vars.values['v-answered']).toBe(true);
  });

  it('broadcasts scene variables but not system variables', () => {
    const d = new Driver(phone());
    d.at(Z + 30 * S);
    const ops = d.of('broadcastVariable').map((b) => b.op.variableId);
    expect(ops).toContain('v-count');
    expect(ops).not.toContain('system:battery');
  });
});

describe('notification and clock', () => {
  it('replaces the notification, runs its tap rule and hides it after its time', () => {
    const d = new Driver(phone());
    d.at(Z + 23 * S);
    expect(d.state.notification).not.toBeNull();
    d.send(Z + 24 * S, { type: 'pointer', gesture: 'tap', target: { kind: 'notification' }, x: 0, y: 0 });
    expect(d.state.notification).toBeNull();
    expect(d.state.screen.id).toBe('s-call');
    const d2 = new Driver(phone());
    d2.at(Z + 28 * S);
    expect(d2.state.notification).toBeNull();
  });

  it('pauses and continues from the same scene time', () => {
    const d = new Driver(phone(), { autoStart: false });
    d.send(1 * S, { type: 'clock', command: { kind: 'start', atCentralUs: 2 * S } });
    // Starts in the future, after the slate.
    d.at(2 * S + Z + 1 * S);
    d.send(2 * S + Z + 1 * S, { type: 'clock', command: { kind: 'pause', atCentralUs: 2 * S + Z + 1 * S } });
    d.at(100 * S);
    expect(d.state.screen.id).toBe('s-lock');
    d.send(100 * S, { type: 'clock', command: { kind: 'start', atCentralUs: 100 * S } });
    // No slate on continue: 2 more seconds reach scene 3 s.
    d.at(102 * S);
    expect(d.state.screen.id).toBe('s-call');
  });

  it('keeps sequence numbers across a reset so other devices do not drop new writes', () => {
    const d = new Driver(phone());
    d.at(Z + 3 * S);
    const before = d.of('broadcastVariable').map((b) => b.op);
    d.send(Z + 4 * S, { type: 'clock', command: { kind: 'reset', run: 1 } });
    d.at(Z + 4 * S + Z + 3 * S);
    const after = d.of('broadcastVariable').map((b) => b.op).slice(before.length);
    expect(after.length).toBeGreaterThan(0);
    // A device that saw the first writes still applies the new ones.
    let store = createStore({ 'v-count': 0, 'v-answered': false });
    for (const op of before) store = applyOp(store, op).store;
    for (const op of after) {
      const r = applyOp(store, op);
      expect(r.duplicate).toBe(false);
      store = r.store;
    }
  });

  it('a full reset goes back to the initial state of the take, with the new run', () => {
    const d = new Driver(phone());
    d.at(Z + 23 * S);
    d.send(Z + 24 * S, { type: 'clock', command: { kind: 'reset', run: 1 } });
    expect(d.state.screen.id).toBe('s-lock');
    expect(d.state.vars.values['v-count']).toBe(0);
    expect(d.state.notification).toBeNull();
    expect(d.state.history).toEqual([]);
    expect(d.state.run).toBe(1);
    expect(d.state.started).toBe(false);
  });

  it('a full reset can change the take', () => {
    const d = new Driver(phone());
    d.at(Z + 5 * S);
    d.send(Z + 6 * S, { type: 'clock', command: { kind: 'reset', run: 1, takeId: 'take-2' } });
    expect(d.state.takeId).toBe('take-2');
    expect(d.state.vars.values['v-answered']).toBe(true);
  });

  it('restarting one device keeps shared variables and joins the running scene clock', () => {
    const d = new Driver(phone());
    d.at(Z + 30 * S);
    expect(d.state.vars.values['system:battery']).toBe(5);
    d.send(Z + 31 * S, { type: 'restartTake' });
    expect(d.state.screen).toEqual({ id: 's-lock', enteredAtUs: 31 * S });
    expect(d.state.vars.values['v-count']).toBe(1);
    expect(d.state.vars.values['system:battery']).toBe(12);
    expect(d.state.history).toEqual([]);
    expect(d.state.popup).toBeNull();
    expect(d.state.clock.running).toBe(true);
    // Signals already past are not fired again.
    d.at(Z + 40 * S);
    expect(d.state.screen.id).toBe('s-lock');
    expect(d.state.vars.values['v-count']).toBe(1);
  });
});

describe('text markers', () => {
  it('formats time, battery and variables with the fiction locale', () => {
    const p: Project = marta();
    p.scenes[0]!.locale = 'ar-EG';
    const d = new Driver(phone(p));
    d.at(Z + 25 * S);
    const text = renderText(d.ctx, d.state, [{ marker: 'battery' }, { text: ' ' }, { marker: 'sceneTime' }], Z + 25 * S);
    expect(text).toBe('١٢ ٠:٢٥');
    // At 30 s the scene drains the battery to 5.
    d.at(Z + 61 * S);
    expect(renderText(d.ctx, d.state, [{ marker: 'battery' }, { text: ' ' }, { marker: 'sceneTime' }], Z + 61 * S)).toBe('٥ ١:٠١');
    expect(frameView(d.ctx, d.state, Z).direction).toBe('rtl');
  });
});
