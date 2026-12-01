// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { clampFrame, insidePolygon, layerTarget, nearFirst, newElement, pastedFrame, resizeFrame, scalePoints, snapMove, zoneFromPoints } from '../src/editor/screenModel.ts';

const screen = { w: 390, h: 844 };
const words = { text: 'Texto', button: 'Botón', contact: 'Contacto', listItem: 'Elemento' };

describe('new elements', () => {
  it('start at their size, centred where they go, inside the screen', () => {
    const el = newElement({ id: 'a', type: 'button', center: { x: 10, y: 10 }, screen, words });
    expect(el).toMatchObject({ type: 'button', frame: { x: 0, y: 0, w: 160, h: 48 }, label: [{ text: 'Botón' }], rules: [] });
    const conv = newElement({ id: 'b', type: 'conversation', center: { x: 195, y: 422 }, screen, words });
    expect(conv).toMatchObject({ readWhen: 'sent', items: [], frame: { x: 15, y: 182 } });
  });

  it('places a call or a lock screen over the whole screen', () => {
    const el = newElement({ id: 'c', type: 'system', role: 'call', center: { x: 0, y: 0 }, screen, words });
    expect(el.frame).toEqual({ x: 0, y: 0, w: 390, h: 844 });
  });

  it('never grows past the screen', () => {
    expect(clampFrame({ x: -5, y: 900, w: 500, h: 40 }, screen)).toEqual({ x: 0, y: 804, w: 390, h: 40 });
  });
});

describe('guides', () => {
  it('pulls an edge or a centre onto the nearest line and says which', () => {
    const r = snapMove({ x: 193, y: 300, w: 4, h: 10 }, [], screen, 6);
    expect(r.frame.x).toBe(193);
    expect(r.guides.x).toEqual([195]);
    const other = { x: 100, y: 100, w: 50, h: 50 };
    const s = snapMove({ x: 153, y: 400, w: 20, h: 20 }, [other], screen, 6);
    expect(s.frame.x).toBe(150);
    expect(s.guides.x).toEqual([150]);
  });

  it('leaves it where it is when nothing is close', () => {
    const r = snapMove({ x: 60, y: 300, w: 20, h: 20 }, [], screen, 4);
    expect(r).toEqual({ frame: { x: 60, y: 300, w: 20, h: 20 }, guides: { x: [], y: [] } });
  });
});

describe('resizing', () => {
  const f = { x: 100, y: 100, w: 100, h: 50 };
  it('keeps the opposite side and never crosses it', () => {
    expect(resizeFrame(f, 'se', 20, 10)).toEqual({ x: 100, y: 100, w: 120, h: 60 });
    expect(resizeFrame(f, 'nw', 20, 10)).toEqual({ x: 120, y: 110, w: 80, h: 40 });
    expect(resizeFrame(f, 'w', 200, 0)).toEqual({ x: 192, y: 100, w: 8, h: 50 });
  });

  it('keeps the proportion with Mayús', () => {
    expect(resizeFrame(f, 'se', 100, 0, true)).toEqual({ x: 100, y: 100, w: 200, h: 100 });
    expect(resizeFrame(f, 'e', 100, 0, true)).toEqual({ x: 100, y: 75, w: 200, h: 100 });
  });
});

describe('free zones', () => {
  it('keeps its points inside its own frame', () => {
    const z = zoneFromPoints([{ x: 10, y: 20 }, { x: 60, y: 20 }, { x: 35, y: 70 }]);
    expect(z).toEqual({ frame: { x: 10, y: 20, w: 50, h: 50 }, points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 25, y: 50 }] });
    expect(scalePoints(z.points, { w: 50, h: 50 }, { w: 100, h: 25 })).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 25 }]);
  });

  it('tells inside from outside and closes near the first point', () => {
    const tri = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 25, y: 50 }];
    expect(insidePolygon({ x: 25, y: 10 }, tri)).toBe(true);
    expect(insidePolygon({ x: 2, y: 40 }, tri)).toBe(false);
    expect(nearFirst(tri, { x: 5, y: 5 })).toBe(true);
    expect(nearFirst(tri.slice(0, 2), { x: 0, y: 0 })).toBe(false);
  });
});

describe('layers and pasting', () => {
  it('moves one layer at a time, not past the ends', () => {
    expect(layerTarget(0, -1, 3)).toBeNull();
    expect(layerTarget(1, 1, 3)).toBe(2);
    expect(layerTarget(2, 1, 3)).toBeNull();
  });

  it('pastes a little lower and to the right while it fits', () => {
    expect(pastedFrame({ x: 10, y: 10, w: 50, h: 50 }, screen)).toEqual({ x: 26, y: 26, w: 50, h: 50 });
    expect(pastedFrame({ x: 340, y: 10, w: 50, h: 50 }, screen)).toEqual({ x: 340, y: 10, w: 50, h: 50 });
  });
});
