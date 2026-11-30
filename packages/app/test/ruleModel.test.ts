// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { loadProject, type Action, type Project } from '@simulacrum/core';
import example from '../../core/fixtures/v1/llamada-de-marta.json';
import {
  actionChoices,
  defaultAction,
  defaultEvent,
  eventChoices,
  listAt,
  moved,
  parseClock,
  parsePattern,
  patternText,
  placesFor,
  replaceAction,
  replaceList,
  segmentsToText,
  textToSegments,
  type RuleContext,
} from '../src/editor/ruleModel.ts';

const project = (): Project => {
  const r = loadProject(example);
  if (r.status !== 'ok') throw new Error('fixture');
  return r.value;
};
const ctxFor = (p: Project, deviceId: string): RuleContext => {
  const scene = p.scenes[0]!;
  return { project: p, scene, participant: scene.participants.find((x) => x.deviceId === deviceId)!, device: p.devices.find((d) => d.id === deviceId)! };
};
const ids = <T extends { id: string }>(list: T[]) => list.map((x) => x.id);

describe('event choices', () => {
  it('a phone screen offers touch and Volver, no mouse, and screen time', () => {
    const c = ctxFor(project(), 'dev-phone');
    const screen = c.participant.screens.find((s) => s.id === 's-call')!;
    const got = ids(eventChoices(c, { screen }));
    expect(got).toEqual(expect.arrayContaining(['tap', 'swipe', 'back', 'screenTime', 'screenShown', 'remoteCommand']));
    expect(got).not.toContain('click');
    expect(got).not.toContain('sceneTime');
    // No field or conversation on that screen: nothing sends text there.
    expect(got).not.toContain('textSent');
    const chat = c.participant.screens.find((s) => s.id === 's-chat')!;
    expect(ids(eventChoices(c, { screen: chat }))).toContain('textSent');
  });

  it('the device level has scene time and not screen time; a PC has mouse and keys', () => {
    expect(ids(eventChoices(ctxFor(project(), 'dev-phone'), {}))).toEqual(expect.arrayContaining(['sceneTime', 'back']));
    expect(ids(eventChoices(ctxFor(project(), 'dev-phone'), {}))).not.toContain('screenTime');
    const pc = ids(eventChoices(ctxFor(project(), 'dev-laptop'), { screenId: 's-desk', elementId: 'e-send' }));
    expect(pc).toEqual(expect.arrayContaining(['click', 'hoverEnter']));
    expect(pc).not.toContain('tap');
    expect(pc).not.toContain('key');
  });

  it('marks what has nothing to point to', () => {
    const p = project();
    p.scenes[0]!.commands = [];
    const cmd = eventChoices(ctxFor(p, 'dev-phone'), {}).find((x) => x.id === 'remoteCommand')!;
    expect(cmd.disabled).toBe('noCommands');
  });

  it('places of an event on a screen: the screen and the elements that take it', () => {
    const c = ctxFor(project(), 'dev-phone');
    const call = c.participant.screens.find((s) => s.id === 's-call')!;
    expect(placesFor('tap', call)).toEqual([{ screenId: 's-call' }, { screenId: 's-call', elementId: 'e-caller' }, { screenId: 's-call', elementId: 'e-accept' }]);
    expect(placesFor('screenShown', call)).toEqual([{ screenId: 's-call' }]);
    expect(placesFor('sceneTime', call)).toEqual([]);
  });
});

describe('defaults', () => {
  it('events start pointing to the first thing of their kind', () => {
    const c = ctxFor(project(), 'dev-phone');
    expect(defaultEvent('remoteCommand', c)).toEqual({ type: 'remoteCommand', commandId: 'cmd-hangup' });
    expect(defaultEvent('messageReceived', c)).toEqual({ type: 'messageReceived', messageId: 'msg-arrived' });
    expect(defaultEvent('screenTime', c)).toEqual({ type: 'screenTime', atUs: 3_000_000 });
  });

  it('actions too, and Ir a pantalla skips the screen the rule is on', () => {
    const c = ctxFor(project(), 'dev-phone');
    expect(defaultAction('goTo', c, 's-lock')).toEqual({ type: 'goTo', screenId: 's-call' });
    expect(defaultAction('incrementVariable', c, null)).toEqual({ type: 'incrementVariable', variableId: 'v-count', by: 1 });
    expect(defaultAction('sendMessage', c, null)).toEqual({ type: 'sendMessage', messageId: 'msg-read' });
    expect(defaultAction('setVariable', c, null)).toEqual({ type: 'setVariable', variableId: 'v-answered', value: false });
    const laptop = ctxFor(project(), 'dev-laptop');
    expect(actionChoices(laptop).find((x) => x.id === 'playVideo')!.disabled).toBe('noVideos');
  });
});

describe('nested action lists', () => {
  const actions: Action[] = [
    { type: 'back' },
    { type: 'if', condition: { type: 'onScreen', screenId: 's-lock' }, then: [{ type: 'closePopup' }], else: [] },
  ];

  it('reads and replaces a list by its path, leaving the rest as it was', () => {
    expect(listAt(actions, [1, 'then'])).toEqual([{ type: 'closePopup' }]);
    expect(listAt(actions, [0, 'then'])).toBeUndefined();
    const next = replaceList(actions, [1, 'else'], [{ type: 'back' }]);
    expect(listAt(next, [1, 'else'])).toEqual([{ type: 'back' }]);
    expect(next[0]).toBe(actions[0]);
    expect(actions[1]).toMatchObject({ else: [] });
  });

  it('replaces one action and moves items within the list', () => {
    const next = replaceAction(actions, [1, 'then', 0], { type: 'stopSound' });
    expect(listAt(next, [1, 'then'])).toEqual([{ type: 'stopSound' }]);
    expect(moved(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moved(['a', 'b', 'c'], 2, 5)).toEqual(['a', 'b', 'c']);
  });
});

describe('texts with markers', () => {
  const markers = { time: 'hora', battery: 'batería' };
  const vars = [{ id: 'v-count', name: 'intentos' }];

  it('go both ways, and an unknown name stays as text', () => {
    const segs = textToSegments('{Hora} · {intentos} llamadas {nada}', markers, vars);
    expect(segs).toEqual([{ marker: 'time' }, { text: ' · ' }, { variable: 'v-count' }, { text: ' llamadas {nada}' }]);
    expect(segmentsToText(segs, markers, (id) => vars.find((v) => v.id === id)!.name)).toBe('{hora} · {intentos} llamadas {nada}');
  });
});

describe('numbers typed by hand', () => {
  it('reads mm:ss and seconds', () => {
    expect(parseClock('00:30')).toBe(30_000_000);
    expect(parseClock('1:05.5')).toBe(65_500_000);
    expect(parseClock('2,5')).toBe(2_500_000);
    expect(parseClock('1:75')).toBeNull();
    expect(parseClock('x')).toBeNull();
  });

  it('reads a vibration pattern in milliseconds', () => {
    expect(parsePattern('200, 100 200')).toEqual([200_000, 100_000, 200_000]);
    expect(parsePattern('200, a')).toBeNull();
    expect(patternText([200_000, 100_000])).toBe('200, 100');
  });
});
