// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { componentClash, type Part } from '@simulacrum/core';
import { builtinPack, expectedRoles, packOf, withFallbacks } from '../src/system/packs.ts';
import { componentFor, findPart } from '../src/system/part.tsx';
import { mergeStates, partCss, resolveToken, safeCss, themedPack } from '../src/system/tokens.ts';

const pack = () => {
  const r = builtinPack('systems/movil-oscuro');
  if (r?.status !== 'ok') throw new Error(JSON.stringify(r));
  return r.value;
};

describe('system pack', () => {
  it('the built-in Móvil oscuro validates and has the runtime roles', () => {
    const p = pack();
    expect(p.components.map((c) => c.role).sort()).toEqual(['appIcon', 'call', 'dialog', 'keyboard', 'lockScreen', 'navigation', 'notification', 'statusBar']);
    expect(p.tokens.color['muted']).toBe('#a3aab6');
  });

  it('Móvil draws the dialog and the app icon on phone and tablet, with its own tokens only', () => {
    for (const path of ['systems/movil-oscuro', 'systems/movil-claro']) {
      const r = builtinPack(path);
      if (r?.status !== 'ok') throw new Error(path);
      const p = r.value;
      for (const type of ['phone', 'tablet'] as const) {
        for (const role of ['dialog', 'appIcon'] as const) expect(componentFor(p, role, type), `${path} ${type} ${role}`).not.toBeNull();
      }
      const dialog = componentFor(p, 'dialog', 'phone')!;
      expect(dialog.enter).toEqual({ from: 'fade', durationUs: 150000 });
      // The button's text in its own role, readable on the surface in both themes.
      expect(findPart(dialog.root, 'ok')!.style!.color).toEqual({ token: 'color.action' });
      expect(new Set([p.tokens.color['action'], p.tokens.otherColor!['action']])).toEqual(new Set(['#9db0ec', '#3f4f86']));
      expect(partCss(p, 'text', { font: { token: 'typography.heading' } }).font).toMatch(/^600 20px /);
      expect(partCss(p, 'box', { radius: { token: 'shape.appIcon' } }).borderRadius).toBe('14px');
      const refs = JSON.stringify(p.components).match(/"token":"[^"]+"/g)!.map((x) => x.slice(9, -1));
      for (const ref of new Set(refs)) expect(resolveToken(p, ref), `${path} ${ref}`).toBeDefined();
      expect(withFallbacks(p).components.filter((c) => c.deviceTypes.includes('phone')).map((c) => c.id)).not.toContain('fb-builtin-escritorio-oscuro-dialog');
    }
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

  it('borders on some sides, letter spacing, tabular figures and sizes from a shape role', () => {
    const p = { ...pack(), tokens: { ...pack().tokens, shape: { ...pack().tokens.shape, tick: '6', tracking: '1.2' } } };
    const css = partCss(p, 'text', { borderWidth: [0, 0, 1, { token: 'shape.tick' }], borderColor: '#fff', letterSpacing: { token: 'shape.tracking' }, numerals: 'tabular', width: { token: 'shape.tick' }, height: 'fill' });
    expect(css.borderWidth).toBe('0px 0px 1px 6px');
    expect(css.borderStyle).toBe('solid');
    expect(css.letterSpacing).toBe('1.2px');
    expect(css.fontVariantNumeric).toBe('tabular-nums');
    expect(css.width).toBe('6px');
    expect(css.height).toBe('100%');
  });

  it('states override the base style', () => {
    const s = mergeStates({ background: 'red', opacity: 1 }, { pressed: { background: 'blue' } }, new Set(['pressed']));
    expect(s).toEqual({ background: 'blue', opacity: 1 });
  });
});

describe('themes', () => {
  it('a pack with one theme stays as it is and says so; another theme swaps the colours', () => {
    const { otherColor: _, ...tokens } = pack().tokens;
    const p = { ...pack(), tokens };
    expect(themedPack(p, null)).toEqual({ pack: p, available: true });
    expect(themedPack(p, 'dark')).toEqual({ pack: p, available: true });
    expect(themedPack(p, 'light')).toEqual({ pack: p, available: false });
    const r = themedPack(pack(), 'light');
    expect(r.available).toBe(true);
    expect(resolveToken(r.pack, 'color.background')).toBe('#eef2f9');
    expect(r.pack.tokens.theme).toBe('light');
  });
});

describe('built-in packs and stand-ins', () => {
  const built = (path: string) => {
    const r = builtinPack(path);
    if (r?.status !== 'ok') throw new Error(`${path}: ${JSON.stringify(r)}`);
    return r.value;
  };

  it('Móvil claro is Móvil oscuro in light, with the dark colours as its other theme', () => {
    const dark = built('systems/movil-oscuro');
    const light = built('systems/movil-claro');
    expect(light.tokens.theme).toBe('light');
    expect(light.tokens.color).toEqual(dark.tokens.otherColor);
    expect(light.tokens.otherColor).toEqual(dark.tokens.color);
    expect(light.components).toEqual(dark.components);
  });

  it('Escritorio oscuro has every role of a computer', () => {
    const desk = built('systems/escritorio-oscuro');
    expect(desk.deviceTypes).toEqual(['pc', 'monitor']);
    expect(desk.components.map((c) => c.role).sort()).toEqual(['appIcon', 'cursor', 'desktop', 'dialog', 'lockScreen', 'menu', 'notification', 'taskbar', 'window']);
  });

  it('Consola angular draws every role the built-in packs have, for every type, with its own tokens only', () => {
    const consola = built('systems/consola-angular');
    expect(consola.deviceTypes).toEqual(['phone', 'tablet', 'pc', 'monitor']);
    for (const type of ['phone', 'tablet', 'pc', 'monitor'] as const) {
      for (const role of expectedRoles(type)) expect(componentFor(consola, role, type), `${type} ${role}`).not.toBeNull();
    }
    // One notification for phone and tablet, from the top; another for PC and monitor, from the right.
    expect(componentFor(consola, 'notification', 'tablet')!.id).toBe('notification');
    expect(componentFor(consola, 'notification', 'monitor')).toMatchObject({ id: 'notification-pc', enter: { from: 'right' } });
    // Nothing borrowed: every token it names is its own.
    expect(withFallbacks(consola)).toBe(consola);
    const refs = JSON.stringify(consola.components).match(/"token":"[^"]+"/g)!.map((x) => x.slice(9, -1));
    for (const ref of new Set(refs)) expect(resolveToken(consola, ref), ref).toBeDefined();
  });

  it('a pack draws a role it lacks with the built-in one of the type, in that pack’s own tokens', () => {
    const phone = packOf({ systems: [{ id: 's', name: 'Móvil', path: 'systems/movil-oscuro' }] }, 's')!;
    expect(componentFor(phone, 'statusBar', 'phone')).toBe(phone.components.find((c) => c.role === 'statusBar'));
    const window = componentFor(phone, 'window', 'pc')!;
    expect(window).not.toBeNull();
    expect(componentFor(phone, 'window', 'phone')).toBeNull();
    // The copy is named like its tokens, so the drawn pack never has one id twice.
    expect(componentFor(phone, 'notification', 'pc')!.id).toBe('fb-builtin-escritorio-oscuro-notification');
    expect(componentClash(phone.components)).toBeNull();
    const background = window.root.style!.background as { token: string };
    expect(background.token).toBe('color.fb-builtin-escritorio-oscuro-surface');
    expect(resolveToken(phone, background.token)).toBe('#1d2433');
    // The other theme carries the stand-in's colours too.
    expect(resolveToken(themedPack(phone, 'light').pack, background.token)).toBe('#ffffff');
  });

  it('the desktop packs draw their cursor with the slot cursor', () => {
    for (const path of ['systems/escritorio-oscuro', 'systems/consola-angular']) {
      const cursor = componentFor(built(path), 'cursor', 'pc')!;
      const slotted = (p: Part): boolean => (typeof p.icon === 'object' && p.icon.slot === 'cursor') || (p.children ?? []).some(slotted);
      expect(slotted(cursor.root), path).toBe(true);
    }
  });

  it('a pack that is gone is the built-in one of the device type', () => {
    expect(packOf({ systems: [] }, 'gone', 'monitor')?.id).toBe('builtin-escritorio-oscuro');
    expect(packOf({ systems: [] }, 'gone')).toBeNull();
  });
});
