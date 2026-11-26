// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { builtinPack } from '../src/system/packs.ts';
import { mergeStates, partCss, resolveToken, safeCss, themedPack } from '../src/system/tokens.ts';

const pack = () => {
  const r = builtinPack('systems/movil-oscuro');
  if (r?.status !== 'ok') throw new Error(JSON.stringify(r));
  return r.value;
};

describe('system pack', () => {
  it('the built-in Móvil oscuro validates and has the runtime roles', () => {
    const p = pack();
    expect(p.components.map((c) => c.role).sort()).toEqual(['call', 'keyboard', 'lockScreen', 'navigation', 'notification', 'statusBar']);
    expect(p.tokens.color['muted']).toBe('#a3aab6');
  });

  it('refuses CSS that loads or escapes', () => {
    for (const bad of ['url(x.png)', 'image-set("a")', 'expression(alert(1))', '@import "x"', 'red;color:blue', String.raw`\75rl(x)`, 'a}b{']) {
      expect(safeCss(bad)).toBeUndefined();
    }
    expect(safeCss('600 15px Inter, system-ui')).toBe('600 15px Inter, system-ui');
  });

  it('resolves tokens to CSS, numeric shapes as pixels', () => {
    const p = pack();
    expect(resolveToken(p, 'color.surface')).toBe('#1f2a44');
    expect(resolveToken(p, 'color.nope')).toBeUndefined();
    const css = partCss(p, 'box', { radius: { token: 'shape.card' }, background: { token: 'color.surface' }, padding: [1, 2, 3, { token: 'shape.icon' }] });
    expect(css.borderRadius).toBe('16px');
    expect(css.background).toBe('#1f2a44');
    expect(css.padding).toBe('1px 2px 3px 10px');
    expect(partCss(p, 'box', { background: 'url(evil)' }).background).toBeUndefined();
  });

  it('states override the base style', () => {
    const s = mergeStates({ background: 'red', opacity: 1 }, { pressed: { background: 'blue' } }, new Set(['pressed']));
    expect(s).toEqual({ background: 'blue', opacity: 1 });
  });
});

describe('themes', () => {
  it('a pack with one theme stays as it is and says so; another theme swaps the colours', () => {
    const p = pack();
    expect(themedPack(p, null)).toEqual({ pack: p, available: true });
    expect(themedPack(p, 'dark')).toEqual({ pack: p, available: true });
    expect(themedPack(p, 'light')).toEqual({ pack: p, available: false });
    const light = { ...p.tokens.color, background: '#ffffff', text: '#111111' };
    const both = { ...p, tokens: { ...p.tokens, otherColor: light } };
    const r = themedPack(both, 'light');
    expect(r.available).toBe(true);
    expect(resolveToken(r.pack, 'color.background')).toBe('#ffffff');
    expect(r.pack.tokens.theme).toBe('light');
  });
});
