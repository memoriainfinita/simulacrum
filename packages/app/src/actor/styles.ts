// SPDX-License-Identifier: GPL-3.0-or-later
// An element's free `style` record: each value is a role of the pack
// (`color.accent`, `shape.card`, `typography.title`) or a literal. Only the
// keys listed here are read; every literal goes through safeCss.
import type { CSSProperties } from 'preact';
import type { SystemPack } from '@simulacrum/core';
import { resolveToken, safeCss } from '../system/tokens.ts';

const ROLE = /^(color|shape|typography)\.[A-Za-z0-9_-]+$/;

function value(pack: SystemPack | null, raw: string): string | undefined {
  if (ROLE.test(raw)) return pack ? resolveToken(pack, raw) : undefined;
  return safeCss(raw);
}

const px = (v: string | undefined): string | undefined => (v === undefined ? undefined : /^-?\d+(\.\d+)?$/.test(v.trim()) ? `${v.trim()}px` : v);

/** Keys an element style may set, and the CSS property each one becomes. */
const KEYS: Record<string, { css: keyof CSSProperties; length?: boolean }> = {
  background: { css: 'background' },
  color: { css: 'color' },
  radius: { css: 'borderRadius', length: true },
  font: { css: 'font' },
  fontSize: { css: 'fontSize', length: true },
  fontWeight: { css: 'fontWeight' },
  textAlign: { css: 'textAlign' },
  padding: { css: 'padding', length: true },
  borderWidth: { css: 'borderWidth', length: true },
  borderColor: { css: 'borderColor' },
  opacity: { css: 'opacity' },
};

/** Colour and typography: with the pack's modo libre off, only its roles count here. */
const BOUND: ReadonlySet<string> = new Set(['background', 'color', 'borderColor', 'font', 'fontSize', 'fontWeight']);

export function elementCss(pack: SystemPack | null, style: Record<string, string> | undefined): CSSProperties {
  const out: Record<string, string> = {};
  if (!style) return out as CSSProperties;
  const free = pack?.free !== false;
  for (const [key, raw] of Object.entries(style)) {
    const k = KEYS[key];
    if (!k) continue;
    // An own value is kept in the project and drawn again when modo libre is back on.
    if (!free && BOUND.has(key) && !ROLE.test(raw)) continue;
    let v = value(pack, raw);
    if (v === undefined) continue;
    if (k.length) v = px(v);
    out[k.css as string] = v!;
  }
  if (out['borderWidth'] !== undefined) out['borderStyle'] = 'solid';
  return out as CSSProperties;
}

/** A role of the pack with a fallback, for the runtime's default element looks. */
export function role(pack: SystemPack | null, ref: string, fallback: string): string {
  return (pack && resolveToken(pack, ref)) ?? fallback;
}
