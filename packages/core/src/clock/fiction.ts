// SPDX-License-Identifier: GPL-3.0-or-later
// Time of the story shown by the emulated system, and the locale that formats
// it. Formatting uses Intl (standard JavaScript), never the interface locale.
import type { Fiction } from '../model/schema.ts';
import type { Micros } from './sceneClock.ts';

const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;

/** Wall-clock instant of the fiction, as UTC milliseconds used only as a calendar value. */
export function fictionInstant(fiction: Fiction, sceneUs: Micros): number {
  const m = ISO.exec(fiction.start);
  if (!m) throw new Error(`invalid fiction start ${fiction.start}`);
  const [, y, mo, d, h, mi, s] = m.map(Number) as [number, number, number, number, number, number, number];
  const start = Date.UTC(y, mo - 1, d, h, mi, s);
  // Fixed time does not move; running time advances with the scene clock from 00:00.
  const elapsedMs = fiction.mode === 'running' ? Math.floor(Math.max(0, sceneUs) / 1000) : 0;
  return start + elapsedMs;
}

export function formatFictionTime(instantMs: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(instantMs);
}

export function formatFictionDate(instantMs: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(instantMs);
}

/** Durations as m:ss with the locale's digits. */
export function formatDuration(us: Micros, locale: string): string {
  const total = Math.floor(Math.max(0, us) / 1_000_000);
  const nf = new Intl.NumberFormat(locale, { useGrouping: false });
  const nf2 = new Intl.NumberFormat(locale, { minimumIntegerDigits: 2, useGrouping: false });
  return `${nf.format(Math.floor(total / 60))}:${nf2.format(total % 60)}`;
}

export function formatNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(value);
}

/** Scripts written right to left. Own table: Intl.Locale text info is not supported evenly. */
const RTL_SCRIPTS = new Set(['Arab', 'Hebr', 'Syrc', 'Thaa', 'Nkoo', 'Adlm', 'Rohg', 'Mand', 'Samr', 'Mend']);

export function directionOf(locale: string): 'ltr' | 'rtl' {
  try {
    const script = new Intl.Locale(locale).maximize().script;
    return script !== undefined && RTL_SCRIPTS.has(script) ? 'rtl' : 'ltr';
  } catch {
    return 'ltr';
  }
}
