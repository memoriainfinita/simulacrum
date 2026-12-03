// SPDX-License-Identifier: GPL-3.0-or-later
// From a pack's part styles to CSS. A pack is data from outside the app, so
// every string that reaches CSS goes through `safeCss`: no url(), no image(),
// no expression(), no @import, no escapes and nothing that closes a declaration.
import type { CSSProperties } from 'preact';
import { isSafeCss, type PartStyle, type SystemPack } from '@simulacrum/core';
import { withPackFonts } from './fonts.ts';

type TokenRef = { token: string };
type Len = number | TokenRef;
type Paint = string | TokenRef;

/** The string if it can go into a CSS value as it is, otherwise undefined. */
export function safeCss(value: string): string | undefined {
  return isSafeCss(value) ? value : undefined;
}

/** Value of `color.surface`, `shape.card`, `typography.title`... in the pack. */
export function resolveToken(pack: SystemPack, ref: string): string | undefined {
  const dot = ref.indexOf('.');
  const group = ref.slice(0, dot) as 'color' | 'shape' | 'typography';
  const table = pack.tokens[group] as Record<string, string> | undefined;
  const value = table?.[ref.slice(dot + 1)];
  const safe = value === undefined ? undefined : safeCss(value);
  // A typography role draws with the pack's own fonts on a stage (board AQ).
  return safe !== undefined && group === 'typography' ? withPackFonts(safe) : safe;
}

const isRef = (x: unknown): x is TokenRef => typeof x === 'object' && x !== null && 'token' in x;

function len(pack: SystemPack, x: Len | undefined): string | undefined {
  if (x === undefined) return undefined;
  if (typeof x === 'number') return `${x}px`;
  const v = resolveToken(pack, x.token);
  if (v === undefined) return undefined;
  return /^-?\d+(\.\d+)?$/.test(v.trim()) ? `${v.trim()}px` : v;
}

function paint(pack: SystemPack, x: Paint | undefined): string | undefined {
  if (x === undefined) return undefined;
  return isRef(x) ? resolveToken(pack, x.token) : safeCss(x);
}

const FLEX = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch', between: 'space-between' } as const;

function size(pack: SystemPack, x: PartStyle['width'], axis: 'width' | 'height', out: CSSProperties): void {
  if (x === undefined) return;
  if (typeof x === 'number' || isRef(x)) {
    const v = len(pack, x);
    if (v === undefined) return;
    out[axis] = v;
    out.flexShrink = 0;
  } else if (x === 'fill') out[axis] = '100%';
  else out[axis] = 'fit-content';
}

/** One value, or four in CSS order; a side that does not resolve is 0. */
function sides(pack: SystemPack, x: Len | [Len, Len, Len, Len] | undefined): string | undefined {
  if (x === undefined) return undefined;
  if (!Array.isArray(x)) return len(pack, x);
  return x.map((s) => len(pack, s) ?? '0').join(' ');
}

/** CSS for one part; `box` parts are flex containers, column by default. */
export function partCss(pack: SystemPack, kind: 'box' | 'text' | 'icon' | 'image', style: PartStyle): CSSProperties {
  const out: CSSProperties = { boxSizing: 'border-box', minWidth: 0 };
  if (kind === 'box') {
    out.display = 'flex';
    out.flexDirection = style.direction ?? 'column';
    out.position = 'relative';
  } else if (kind === 'text') {
    out.display = 'block';
    out.whiteSpace = 'pre-wrap';
    out.overflowWrap = 'anywhere';
  } else {
    out.display = 'block';
  }
  const gap = len(pack, style.gap);
  if (gap) out.gap = gap;
  const padding = sides(pack, style.padding);
  if (padding) out.padding = padding;
  if (style.align) out.alignItems = FLEX[style.align];
  if (style.justify) out.justifyContent = FLEX[style.justify];
  size(pack, style.width, 'width', out);
  size(pack, style.height, 'height', out);
  if (style.grow !== undefined) {
    out.flexGrow = style.grow;
    out.flexBasis = 0;
  }
  if (style.position === 'absolute') {
    out.position = 'absolute';
    for (const side of ['top', 'right', 'bottom', 'left'] as const) {
      const v = len(pack, style[side]);
      if (v) out[side] = v;
    }
  }
  const bg = paint(pack, style.background);
  if (bg) out.background = bg;
  const color = paint(pack, style.color);
  if (color) out.color = color;
  const radius = len(pack, style.radius);
  if (radius) {
    out.borderRadius = radius;
    out.overflow = 'hidden';
  }
  const bw = sides(pack, style.borderWidth);
  if (bw) {
    out.borderStyle = 'solid';
    out.borderWidth = bw;
    out.borderColor = paint(pack, style.borderColor) ?? 'currentColor';
  }
  if (style.font) {
    const f = resolveToken(pack, style.font.token);
    if (f) out.font = f;
  }
  const fs = len(pack, style.fontSize);
  if (fs) out.fontSize = fs;
  if (style.fontWeight !== undefined) out.fontWeight = style.fontWeight;
  const ls = len(pack, style.letterSpacing);
  if (ls) out.letterSpacing = ls;
  if (style.numerals) out.fontVariantNumeric = style.numerals === 'tabular' ? 'tabular-nums' : 'proportional-nums';
  if (style.textAlign) out.textAlign = style.textAlign;
  if (style.opacity !== undefined) out.opacity = Math.max(0, Math.min(1, style.opacity));
  return out;
}

/** Base style with the overrides of the active states, in the order pressed, hover, dismissed. */
export function mergeStates(
  base: PartStyle | undefined,
  states: Partial<Record<'pressed' | 'dismissed' | 'hover', PartStyle>> | undefined,
  active: ReadonlySet<string>,
): PartStyle {
  let out: PartStyle = { ...base };
  for (const s of ['hover', 'pressed', 'dismissed'] as const) {
    if (active.has(s) && states?.[s]) out = { ...out, ...states[s] };
  }
  return out;
}

/**
 * The pack with the colours of the theme the flow asked for. `available` is
 * false when the pack has only its own theme: it is then drawn as it is.
 */
export function themedPack(pack: SystemPack, theme: 'light' | 'dark' | null): { pack: SystemPack; available: boolean } {
  const own = pack.tokens.theme ?? 'dark';
  if (theme === null || theme === own) return { pack, available: true };
  const other = pack.tokens.otherColor;
  if (!other) return { pack, available: false };
  return { pack: { ...pack, tokens: { ...pack.tokens, color: other, theme, otherColor: pack.tokens.color } }, available: true };
}

/** A colour of the pack for the app's own chrome (stage background, slate). */
export function packColor(pack: SystemPack, role: string, fallback: string): string {
  return resolveToken(pack, `color.${role}`) ?? fallback;
}
