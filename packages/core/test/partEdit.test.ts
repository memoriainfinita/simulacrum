// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/v1/llamada-de-marta.json' with { type: 'json' };
import { loadProject } from '../src/format/load.ts';
import { projectChain } from '../src/format/versions.ts';
import type { Project } from '../src/model/schema.ts';
import type { SystemPack } from '../src/model/system.ts';
import { addComponent, addPart, freeComponentId, movePart, partPath, removePart, setComponentFields, setPartContent, setPartStyle } from '../src/edit/part.ts';
import { applyPatches } from '../src/edit/tx.ts';
import type { EditResult } from '../src/edit/history.ts';
import { structuredCloneJson } from './helpers.ts';

const own: SystemPack = {
  formatVersion: 2,
  id: 'sys-own',
  name: 'Propio',
  author: '',
  license: 'GPL-3.0-or-later',
  deviceTypes: ['phone'],
  scripts: ['latin'],
  fonts: [],
  tokens: {
    color: { background: '#000', surface: '#111', text: '#fff', accent: '#b183f0', danger: '#f44', success: '#4f4' },
    typography: {},
    shape: { card: '16' },
    motion: { transition: { type: 'none' } },
  },
  components: [
    {
      id: 'notification',
      role: 'notification',
      deviceTypes: ['phone'],
      root: {
        id: 'card',
        kind: 'box',
        style: { background: { token: 'color.surface' } },
        children: [
          { id: 'title', kind: 'text', text: { slot: 'title' } },
          { id: 'row', kind: 'box', children: [{ id: 'bell', kind: 'icon', icon: 'bell' }] },
        ],
      },
    },
  ],
};

function project(): Project {
  const r = loadProject(fixture);
  if (r.status !== 'ok') throw new Error('fixture');
  const p = structuredCloneJson(r.value) as Project;
  p.systems[0] = { ...p.systems[0]!, pack: own };
  return p;
}

const sid = (p: Project) => p.systems[0]!.id;
const root = (r: EditResult) => (r.status === 'ok' ? r.change.project.systems[0]!.pack!.components[0]!.root : null);
const undoes = (p: Project, r: EditResult) => r.status === 'ok' && expect(applyPatches(r.change.project, r.change.inverse)).toEqual(p);

describe('part edits', () => {
  it('sets a style at rest, and what a state changes over it, and takes it back', () => {
    const p = project();
    const rest = setPartStyle(p, sid(p), 'notification', 'title', 'rest', 'color', { token: 'color.accent' });
    expect(root(rest)!.children![0]!.style).toEqual({ color: { token: 'color.accent' } });
    undoes(p, rest);
    const pressed = setPartStyle(p, sid(p), 'notification', 'card', 'pressed', 'background', '#222');
    expect(root(pressed)!.states).toEqual({ pressed: { background: '#222' } });
    const back = setPartStyle((pressed as { change: { project: Project } }).change.project, sid(p), 'notification', 'card', 'pressed', 'background', undefined);
    expect(root(back)!.states).toBeUndefined();
  });

  it('refuses a value that could not go into CSS, and a built-in pack', () => {
    const p = project();
    expect(setPartStyle(p, sid(p), 'notification', 'card', 'rest', 'background', 'url(x)')).toMatchObject({ status: 'refused', notice: { code: 'unsafeValue' } });
    const q = project();
    delete q.systems[0]!.pack;
    expect(setPartStyle(q, sid(q), 'notification', 'card', 'rest', 'gap', 4)).toMatchObject({ status: 'refused', notice: { code: 'packNotEditable' } });
  });

  it('changes what a part shows', () => {
    const p = project();
    const r = setPartContent(p, sid(p), 'notification', 'title', { text: 'Hola' });
    expect(root(r)!.children![0]!.text).toBe('Hola');
    expect(setPartContent(p, sid(p), 'notification', 'bell', { icon: 'nope' as never }).status).toBe('refused');
  });

  it('adds a part inside a box only, with an id of its own', () => {
    const p = project();
    const r = addPart(p, sid(p), 'notification', 'row', { id: 'body', kind: 'text', text: { slot: 'text' } }, 0);
    expect(root(r)!.children![1]!.children!.map((c) => c.id)).toEqual(['body', 'bell']);
    undoes(p, r);
    expect(addPart(p, sid(p), 'notification', 'title', { id: 'x', kind: 'text' })).toMatchObject({ status: 'refused' });
    expect(addPart(p, sid(p), 'notification', 'row', { id: 'bell', kind: 'text' })).toMatchObject({ status: 'refused', notice: { code: 'duplicateId' } });
  });

  it('removes a part, never the root', () => {
    const p = project();
    const r = removePart(p, sid(p), 'notification', 'row');
    expect(root(r)!.children!.map((c) => c.id)).toEqual(['title']);
    undoes(p, r);
    expect(removePart(p, sid(p), 'notification', 'card').status).toBe('refused');
  });

  it('moves a part: reorders, nests and takes out, never into itself', () => {
    const p = project();
    const reorder = movePart(p, sid(p), 'notification', 'row', 'card', 0);
    expect(root(reorder)!.children!.map((c) => c.id)).toEqual(['row', 'title']);
    undoes(p, reorder);
    const nest = movePart(p, sid(p), 'notification', 'title', 'row', 1);
    expect(partPath(root(nest)!, 'title')!.path).toEqual(['root', 'children', 0, 'children', 1]);
    const out = movePart(p, sid(p), 'notification', 'bell', 'card', 2);
    expect(root(out)!.children!.map((c) => c.id)).toEqual(['title', 'row', 'bell']);
    expect(movePart(p, sid(p), 'notification', 'row', 'row', 0).status).toBe('refused');
    expect(movePart(p, sid(p), 'notification', 'card', 'row', 0).status).toBe('refused');
  });

  it('changes the component data and adds a missing role', () => {
    const p = project();
    const r = setComponentFields(p, sid(p), 'notification', { enter: { from: 'top', durationUs: 200_000 }, deviceTypes: ['phone', 'tablet'] });
    expect(r.status === 'ok' && r.change.project.systems[0]!.pack!.components[0]).toMatchObject({ enter: { from: 'top' }, deviceTypes: ['phone', 'tablet'] });
    const add = addComponent(p, sid(p), { id: 'dialog', role: 'dialog', deviceTypes: ['phone'], root: { id: 'root', kind: 'box' } });
    expect(add.status === 'ok' && add.change.project.systems[0]!.pack!.components.map((c) => c.role)).toEqual(['notification', 'dialog']);
    expect(addComponent(p, sid(p), { id: 'notification-2', role: 'notification', deviceTypes: ['phone'], root: { id: 'r', kind: 'box' } }).status).toBe('refused');
    expect(addComponent(p, sid(p), { id: 'notification', role: 'notification', deviceTypes: ['pc'], root: { id: 'r', kind: 'box' } }).status).toBe('refused');
  });

  it('a role may have one component per device type, each edited by its id', () => {
    const p = project();
    expect(freeComponentId(p.systems[0]!.pack!, 'notification')).toBe('notification-2');
    const add = addComponent(p, sid(p), { id: 'notification-2', role: 'notification', deviceTypes: ['pc'], root: { id: 'root', kind: 'box' } });
    expect(add.status).toBe('ok');
    const q = (add as { change: { project: Project } }).change.project;
    const r = setPartStyle(q, sid(q), 'notification-2', 'root', 'rest', 'background', '#123456');
    const comps = (r as { change: { project: Project } }).change.project.systems[0]!.pack!.components;
    expect(comps[1]!.root.style).toEqual({ background: '#123456' });
    expect(comps[0]!.root.style).toEqual(p.systems[0]!.pack!.components[0]!.root.style);
    // Both for the phone would leave the phone two notifications.
    expect(setComponentFields(q, sid(q), 'notification-2', { deviceTypes: ['pc', 'phone'] }).status).toBe('refused');
  });

  it('new style values: one-sided borders, letter spacing, tabular figures, sizes from a shape role', () => {
    const p = project();
    const steps: [Parameters<typeof setPartStyle>[5], Parameters<typeof setPartStyle>[6]][] = [
      ['borderWidth', [0, 0, 1, 0]],
      ['letterSpacing', 1.5],
      ['numerals', 'tabular'],
      ['width', { token: 'shape.card' }],
    ];
    let q = p;
    for (const [key, value] of steps) {
      const r = setPartStyle(q, sid(q), 'notification', 'title', 'rest', key, value);
      expect(r.status, key).toBe('ok');
      q = (r as { change: { project: Project } }).change.project;
    }
    expect(q.systems[0]!.pack!.components[0]!.root.children![0]!.style).toMatchObject({ borderWidth: [0, 0, 1, 0], letterSpacing: 1.5, numerals: 'tabular', width: { token: 'shape.card' } });
  });

  it('a component written without an id gets one from its role when the project is read', () => {
    const p = project();
    const doc = JSON.parse(JSON.stringify(p));
    delete doc.systems[0].pack.components[0].id;
    doc.systems[0].pack.components.push({ role: 'notification', deviceTypes: ['pc'], root: { id: 'r', kind: 'box' } });
    const r = loadProject(doc, projectChain);
    expect(r.status === 'ok' && r.value.systems[0]!.pack!.components.map((c) => c.id)).toEqual(['notification', 'notification-2']);
  });
});
