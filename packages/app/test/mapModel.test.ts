// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { loadProject, type Project } from '@simulacrum/core';
import example from '../../core/fixtures/v1/llamada-de-marta.json';
import { es } from '../src/i18n.ts';
import { ANY_NODE, mapModel, positionsToSave, STEP_X } from '../src/editor/mapModel.ts';
import { clockTime, describeRule, describeStep, namesFor } from '../src/editor/words.ts';

const project = (): Project => {
  const r = loadProject(example);
  if (r.status !== 'ok') throw new Error('fixture');
  return r.value;
};
const phone = (p: Project) => p.scenes[0]!.participants.find((x) => x.deviceId === 'dev-phone')!;

describe('map model', () => {
  it('has a node per screen, placed in a row when nothing is saved, and the start and overlay marked', () => {
    const p = project();
    const m = mapModel(p, p.scenes[0]!, phone(p), es);
    const screens = m.nodes.filter((n) => n.kind === 'screen');
    expect(screens.map((n) => n.id)).toEqual(['s-lock', 's-call', 's-chat', 's-battery']);
    expect(screens.map((n) => n.x)).toEqual([0, STEP_X, 2 * STEP_X, 3 * STEP_X]);
    expect(screens.every((n) => !n.saved)).toBe(true);
    expect(screens.find((n) => n.id === 's-lock')!.data!.start).toBe(true);
    expect(screens.find((n) => n.id === 's-battery')!.data!.screen.kind).toBe('overlay');
  });

  it('draws arrows with the event, the element and the branch, dashed when conditional', () => {
    const p = project();
    const m = mapModel(p, p.scenes[0]!, phone(p), es);
    const accept = m.edges.find((e) => e.ruleId === 'r-accept')!;
    expect(accept).toMatchObject({ source: 's-call', target: 's-chat', label: 'toque · Aceptar', conditional: false });
    // Device rule with "si está en Llamada": from that screen, dashed.
    const hangup = m.edges.find((e) => e.label === 'orden Colgar')!;
    expect(hangup).toMatchObject({ source: 's-call', target: 's-lock' });
    expect(hangup.conditional).toBe(true);
    // Device rules from any screen start at the "Cualquier pantalla" node.
    expect(m.nodes.some((n) => n.id === ANY_NODE && n.kind === 'any')).toBe(true);
    expect(m.edges.some((e) => e.source === ANY_NODE && e.label === '00:03')).toBe(true);
    expect(new Set(m.edges.map((e) => e.id)).size).toBe(m.edges.length);
  });

  it('puts rules without an arrow as badges, on their screen or on the device', () => {
    const p = project();
    const m = mapModel(p, p.scenes[0]!, phone(p), es);
    const chat = m.nodes.find((n) => n.id === 's-chat')!.data!;
    expect(chat.badges.map((b) => b.text).sort()).toEqual(['al mostrarse', 'texto enviado · Marta'].sort());
    expect(m.deviceBadges.map((b) => b.text)).toEqual(['00:30']);
  });

  it('marks screens the flow never reaches', () => {
    const p = project();
    const part = phone(p);
    part.screens.push({ ...part.screens[0]!, id: 's-lost', name: 'Perdida', rules: [], elements: [] });
    const m = mapModel(p, p.scenes[0]!, part, es);
    expect(m.nodes.find((n) => n.id === 's-lost')!.data!.unreachable).toBe(true);
    expect(m.nodes.find((n) => n.id === 's-chat')!.data!.unreachable).toBe(false);
  });

  it('saves every placed-by-the-map position with the first move, so no other screen jumps', () => {
    const p = project();
    const out = positionsToSave(phone(p), 's-call', { x: 210.4, y: 80.6 });
    expect(out).toEqual([
      { screenId: 's-lock', x: 0, y: 0 },
      { screenId: 's-call', x: 210, y: 81 },
      { screenId: 's-chat', x: 2 * STEP_X, y: 0 },
      { screenId: 's-battery', x: 3 * STEP_X, y: 0 },
    ]);
    const part = phone(p);
    for (const s of part.screens) s.map = { x: 1, y: 2 };
    expect(positionsToSave(part, 's-chat', { x: 5, y: 6 })).toEqual([{ screenId: 's-chat', x: 5, y: 6 }]);
  });
});

describe('rules in words', () => {
  it('reads a rule as when, if and then, with branches indented', () => {
    const p = project();
    const part = phone(p);
    const n = namesFor(p, p.scenes[0]!, part);
    const first = describeRule(part.rules[0]!, es, n);
    expect(first.when).toBe('00:03');
    expect(first.condition).toBe('contestada = no');
    expect(first.actions.map((a) => a.text)).toEqual(['Ir a Llamada', 'Sonar Tono', 'Sumar a intentos 1']);
    const accept = part.screens[1]!.elements.find((e) => e.id === 'e-accept')!;
    expect(describeRule(accept.rules[0]!, es, n, 'e-accept').when).toBe('toque · Aceptar');
    const nested = describeRule(
      { id: 'r', event: { type: 'tap' }, actions: [{ type: 'if', condition: { type: 'onScreen', screenId: 's-chat' }, then: [{ type: 'back' }], else: [{ type: 'closePopup' }] }] },
      es,
      n,
    );
    expect(nested.actions).toEqual([
      { text: 'Si en Chat', depth: 0 },
      { text: 'Volver', depth: 1 },
      { text: 'si no', depth: 0 },
      { text: 'Cerrar la superpuesta', depth: 1 },
    ]);
  });

  it('writes times as the scene clock does', () => {
    expect(clockTime(3_000_000)).toBe('00:03');
    expect(clockTime(65_500_000)).toBe('01:05.5');
  });

  it('names the history steps', () => {
    expect(describeStep({ code: 'rename', params: { name: 'Chat' } }, es)).toBe('Renombrar a Chat');
    expect(describeStep({ code: 'trash', params: { kind: 'screen', name: 'Chat' } }, es)).toBe('Enviar a la papelera pantalla Chat');
    expect(describeStep({ code: 'create', params: { kind: 'screen', id: 'x', name: 'Pantalla' } }, es)).toBe('Crear pantalla Pantalla');
    expect(describeStep({ code: 'unknown', params: {} }, es)).toBe('Cambio');
  });
});
