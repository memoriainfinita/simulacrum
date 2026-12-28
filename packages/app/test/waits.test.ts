// SPDX-License-Identifier: GPL-3.0-or-later
// What a preview waits for (2026-12-28), read on the built-in example.
import { describe, expect, it } from 'vitest';
import { loadProject, type DeviceState, type Project } from '@simulacrum/core';
import example from '../src/example/this-is-not-a-test.json';
import { waitsOf } from '../src/editor/waits.ts';

const loaded = loadProject(example);
if (loaded.status !== 'ok') throw new Error('example');
const project: Project = loaded.value;
const scene = project.scenes[0]!;
const part = (deviceId: string) => scene.participants.find((p) => p.deviceId === deviceId)!;

/** The fields waitsOf reads, on a screen with nothing revealed yet. */
const on = (screenId: string, extra: Partial<DeviceState> = {}) => ({ screen: { id: screenId, enteredAtUs: 0 }, popup: null, notification: null, screenStates: {}, ...extra }) as unknown as DeviceState;

describe('waitsOf', () => {
  it('the TV waits only for the operator’s alert', () => {
    expect(waitsOf(part('dev-tv'), scene, on('s-tv-show'))).toEqual([{ kind: 'variable', name: 'emergency alert' }]);
  });

  it('Leo’s chat waits for typing and for a touch on Call, not for every message the device can receive', () => {
    const waits = waitsOf(part('dev-leo'), scene, on('s-leo-chat'));
    expect(waits.some((w) => w.kind === 'typing')).toBe(true);
    expect(waits).toContainEqual(expect.objectContaining({ kind: 'touch', target: 'Call' }));
    expect(waits.some((w) => w.kind === 'message')).toBe(false);
  });

  it('a notification on screen waits for its touch first', () => {
    const state = on('s-maya-lock', { notification: {} as DeviceState['notification'] });
    expect(waitsOf(part('dev-maya'), scene, state)[0]).toEqual({ kind: 'notification' });
  });

  it('a popup is read instead of the screen under it', () => {
    const under = waitsOf(part('dev-maya'), scene, on('s-maya-lock'));
    const over = waitsOf(part('dev-maya'), scene, on('s-maya-lock', { popup: { id: 's-maya-alert', enteredAtUs: 0 } }));
    expect(over).not.toEqual(under);
  });
});
