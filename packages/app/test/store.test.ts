// SPDX-License-Identifier: GPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { create, loadProject, moveToTrash, update, type Project } from '@simulacrum/core';
import example from '../../core/fixtures/v1/llamada-de-marta.json';
import { createStore, onlyMapPositions, PREVIEW_DELAY_MS, SAVE_DELAY_MS } from '../src/editor/store.ts';

const project = (): Project => {
  const r = loadProject(example);
  if (r.status !== 'ok') throw new Error('fixture');
  return r.value;
};

let n = 0;
const ids = { next: () => `new-${++n}` };
const screenRef = (screenId: string) => ({ kind: 'screen' as const, sceneId: 'scene-1', deviceId: 'dev-phone', screenId });

function setup() {
  const saved: Project[] = [];
  const store = createStore({ project: project(), sceneId: 'scene-1', storage: { saveProject: async (_id, json) => void saved.push(json as Project) }, ids });
  return { store, saved };
}

describe('editor store', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('edits, undoes, redoes and jumps through the history', () => {
    const { store } = setup();
    expect(store.deviceId.value).toBe('dev-phone');
    store.apply(update(store.project.value, screenRef('s-chat'), { name: 'Mensajes' }));
    store.apply(update(store.project.value, screenRef('s-lock'), { name: 'Pantalla bloqueada' }));
    const names = () => store.participant.value!.screens.map((s) => s.name);
    expect(names()).toContain('Mensajes');
    store.undo();
    expect(names()).toContain('Bloqueo');
    store.redo();
    expect(names()).toContain('Pantalla bloqueada');
    store.jumpTo(0);
    expect(names()).toEqual(['Bloqueo', 'Llamada', 'Chat', 'Batería baja']);
    expect(store.history.value.undone.length).toBe(2);
    store.jumpTo(2);
    expect(names()).toContain('Mensajes');
  });

  it('makes one step of the edits of one gesture', () => {
    const { store } = setup();
    for (const name of ['M', 'Me', 'Men']) store.apply(update(store.project.value, screenRef('s-chat'), { name }), 'typing', { code: 'rename', params: { name } });
    expect(store.history.value.done.length).toBe(1);
    expect(store.history.value.done[0]!.label).toEqual({ code: 'rename', params: { name: 'Men' } });
    store.undo();
    expect(store.participant.value!.screens[2]!.name).toBe('Chat');
  });

  it('shows the notice of a refused edit and changes nothing', () => {
    const { store } = setup();
    const before = store.project.value;
    expect(store.apply(moveToTrash(before, screenRef('s-lock'), 't1', '2026-11-26T00:00:00Z'))).toBe(false);
    expect(store.notice.value?.code).toBe('startScreenInUse');
    expect(store.project.value).toBe(before);
    expect(store.history.value.done.length).toBe(0);
  });

  it('drops the selection when what is selected goes away, and on another device', () => {
    const { store } = setup();
    store.select({ kind: 'screen', screenId: 's-chat' });
    store.apply(moveToTrash(store.project.value, screenRef('s-chat'), 't1', '2026-11-26T00:00:00Z'));
    expect(store.selection.value).toBe(null);
    store.undo();
    store.select({ kind: 'screen', screenId: 's-chat' });
    store.setDevice('dev-laptop');
    expect(store.selection.value).toBe(null);
    expect(store.participant.value!.deviceId).toBe('dev-laptop');
  });

  it('tries again what could not be saved, and says when it still cannot', async () => {
    let full = true;
    const saved: Project[] = [];
    const saveProject = async (_id: string, json: unknown) => {
      if (full) throw new DOMException('full', 'QuotaExceededError');
      saved.push(json as Project);
    };
    const store = createStore({ project: project(), sceneId: 'scene-1', storage: { saveProject }, ids });
    store.apply(update(store.project.value, screenRef('s-chat'), { name: 'A' }));
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 10);
    expect(store.saveState.value).toBe('failed');
    expect(await store.flush()).toBe(false);
    full = false;
    expect(await store.flush()).toBe(true);
    expect(store.saveState.value).toBe('saved');
    expect(saved.at(-1)!.scenes[0]!.participants[0]!.screens[2]!.name).toBe('A');
  });

  it('saves a moment after the last change', async () => {
    const { store, saved } = setup();
    store.apply(update(store.project.value, screenRef('s-chat'), { name: 'A' }));
    vi.advanceTimersByTime(SAVE_DELAY_MS - 100);
    store.apply(update(store.project.value, screenRef('s-chat'), { name: 'B' }));
    vi.advanceTimersByTime(SAVE_DELAY_MS - 100);
    expect(saved.length).toBe(0);
    expect(store.saveState.value).toBe('pending');
    await vi.advanceTimersByTimeAsync(200);
    expect(saved.length).toBe(1);
    expect(saved[0]!.scenes[0]!.participants[0]!.screens[2]!.name).toBe('B');
    expect(store.saveState.value).toBe('saved');
  });

  it('saves at once on flush', async () => {
    const { store, saved } = setup();
    store.apply(update(store.project.value, screenRef('s-chat'), { name: 'A' }));
    await store.flush();
    expect(saved.length).toBe(1);
  });

  it('restarts the previews after changes to the flow, not after moves on the map', () => {
    const { store } = setup();
    store.apply(update(store.project.value, screenRef('s-chat'), { map: { x: 3, y: 4 } }));
    vi.advanceTimersByTime(PREVIEW_DELAY_MS + 10);
    expect(store.previewVersion.value).toBe(0);
    store.apply(create(store.project.value, { kind: 'participant', sceneId: 'scene-1', deviceId: 'dev-phone' }, 'screen', { id: 's-new', name: 'Nueva', kind: 'normal', mode: 'build', elements: [], rules: [] }));
    expect(store.previewVersion.value).toBe(0);
    vi.advanceTimersByTime(PREVIEW_DELAY_MS + 10);
    expect(store.previewVersion.value).toBe(1);
  });

  it('tells map moves from other changes by their patches', () => {
    expect(onlyMapPositions([{ op: 'set', path: ['scenes', 0, 'participants', 0, 'screens', 1, 'map'], value: { x: 0, y: 0 } }])).toBe(true);
    expect(onlyMapPositions([{ op: 'set', path: ['scenes', 0, 'participants', 0, 'screens', 1, 'name'], value: 'x' }])).toBe(false);
    expect(onlyMapPositions([])).toBe(false);
  });
});
