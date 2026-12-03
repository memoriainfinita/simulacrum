// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { elementCss } from '../src/actor/styles.ts';
import { builtinPack } from '../src/system/packs.ts';
import { layoutFor } from '../src/system/keyboard.tsx';
import { fit } from '../src/actor/geometry.ts';


const pack = () => {
  const r = builtinPack('systems/movil-oscuro');
  if (r?.status !== 'ok') throw new Error('pack');
  return r.value;
};

describe('stage helpers', () => {
  it('fit letterboxes a portrait device in a wider screen', () => {
    const f = fit(390, 844, 1080, 844);
    expect(f.scale).toBe(1);
    expect(f.x).toBe(345);
    expect(f.y).toBe(0);
  });

  it('element styles read roles of the pack and safe literals only', () => {
    const css = elementCss(pack(), { background: 'color.accent', radius: 'shape.card', font: 'typography.title', color: '#ff0000', padding: '8', bogus: 'x' }) as Record<string, string>;
    expect(css).toEqual({ background: '#4a5a8f', borderRadius: '16px', font: "600 15px var(--sim-fonts, Inter, system-ui, 'Segoe UI', Roboto, sans-serif)", color: '#ff0000', padding: '8px' });
    expect(elementCss(pack(), { background: 'url(https://x/y.png)' })).toEqual({});
    expect(elementCss(null, { background: 'color.accent' })).toEqual({});
  });

  it('with modo libre off, own colours and typography are not drawn; roles and the rest are', () => {
    const style = { background: 'color.accent', color: '#ff0000', borderColor: 'red', font: '700 20px serif', fontSize: '18', fontWeight: '700', radius: '4', padding: '8' };
    const css = elementCss({ ...pack(), free: false }, style) as Record<string, string>;
    expect(css).toEqual({ background: '#4a5a8f', borderRadius: '4px', padding: '8px' });
    expect(Object.keys(elementCss(pack(), style))).toContain('fontSize');
  });

  it('the keyboard layout follows the fiction language, English by default', () => {
    expect(layoutFor('es-ES')[1]!.map((k) => k.label).join('')).toBe('asdfghjklñ');
    expect(layoutFor('fr-FR')[1]!.map((k) => k.label).join('')).toBe('asdfghjkl');
    const enter = layoutFor('es')[3]!.find((k) => k.name === 'intro');
    expect(enter?.value).toBe('\n');
  });
});
