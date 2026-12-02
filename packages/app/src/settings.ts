// SPDX-License-Identifier: GPL-3.0-or-later
// Settings (board W): the person's, not a project's. Kept in the user
// database with a format version, and mirrored in localStorage, which is read
// synchronously: the language and the theme are needed before anything is
// drawn. Nothing here reaches what a device shows: the actor's look is the
// emulated system's, not the editor's.
import { computed, signal } from '@preact/signals';
import { readPref, writePref } from './ports/userPrefs.ts';

export const SETTINGS_KEY = 'settings';
const MIRROR = 'simulacrum-settings';
export const SETTINGS_VERSION = 1;

export const TEXT_SCALES = [0.9, 1, 1.15, 1.3] as const;

export interface Settings {
  version: typeof SETTINGS_VERSION;
  language: 'system' | 'es' | 'en';
  theme: 'dark' | 'light' | 'system';
  textScale: (typeof TEXT_SCALES)[number];
  reduceMotion: boolean;
  highContrast: boolean;
  /** A thicker focus ring, outside the control. */
  strongFocus: boolean;
  /** Changed shortcuts: id → combination ("Ctrl+Shift+Z"). The rest keep their default. */
  shortcuts: Record<string, string>;
  /** What a preview does while nobody sees it. */
  hiddenPreviews: 'paused' | 'active';
  previewFps: 30 | 60;
  /** How the other devices see this one; empty: a name from the browser and the system. */
  deviceName: string;
  /** After a short cut, link again without pairing anew (used from block 12, part 5). */
  recoverConnection: boolean;
  /** A message from another device arriving later than this is dropped, not applied out of time. */
  lateDropMs: (typeof LATE_DROPS_MS)[number];
}

export const LATE_DROPS_MS = [1000, 2000, 5000] as const;

export const DEFAULT_SETTINGS: Settings = {
  version: SETTINGS_VERSION,
  language: 'system',
  theme: 'dark',
  textScale: 1,
  reduceMotion: false,
  highContrast: false,
  strongFocus: false,
  shortcuts: {},
  hiddenPreviews: 'paused',
  previewFps: 30,
  deviceName: '',
  recoverConnection: true,
  lateDropMs: 2000,
};

const pick = <T,>(x: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(x as T) ? (x as T) : fallback);

/** Whatever was stored, as settings: unknown or broken values take the default. */
export function normalizeSettings(x: unknown): Settings {
  const d = DEFAULT_SETTINGS;
  if (!x || typeof x !== 'object') return { ...d, shortcuts: {} };
  const o = x as Record<string, unknown>;
  const shortcuts: Record<string, string> = {};
  if (o.shortcuts && typeof o.shortcuts === 'object') {
    for (const [k, v] of Object.entries(o.shortcuts as Record<string, unknown>)) if (typeof v === 'string' && v !== '') shortcuts[k] = v;
  }
  return {
    version: SETTINGS_VERSION,
    language: pick(o.language, ['system', 'es', 'en'] as const, d.language),
    theme: pick(o.theme, ['dark', 'light', 'system'] as const, d.theme),
    textScale: pick(o.textScale, TEXT_SCALES, d.textScale),
    reduceMotion: o.reduceMotion === true,
    highContrast: o.highContrast === true,
    strongFocus: o.strongFocus === true,
    shortcuts,
    hiddenPreviews: pick(o.hiddenPreviews, ['paused', 'active'] as const, d.hiddenPreviews),
    previewFps: pick(o.previewFps, [30, 60] as const, d.previewFps),
    deviceName: typeof o.deviceName === 'string' ? o.deviceName.trim().slice(0, 80) : d.deviceName,
    recoverConnection: o.recoverConnection !== false,
    lateDropMs: pick(o.lateDropMs, LATE_DROPS_MS, d.lateDropMs),
  };
}

function readMirror(): Settings {
  try {
    const raw = localStorage.getItem(MIRROR);
    return normalizeSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return normalizeSettings(null);
  }
}

function writeMirror(s: Settings): void {
  try {
    localStorage.setItem(MIRROR, JSON.stringify(s));
  } catch {
    // No storage (a private window): the settings last for this visit.
  }
}

/** The interface language: the one chosen, or the browser's. */
export function languageOf(s: Pick<Settings, 'language'>, browser: string): 'es' | 'en' {
  if (s.language !== 'system') return s.language;
  return browser.toLowerCase().startsWith('es') ? 'es' : 'en';
}

export const settings = signal<Settings>(readMirror());

const prefersLight = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null;
const systemLight = signal(prefersLight?.matches ?? false);
prefersLight?.addEventListener('change', (e) => (systemLight.value = e.matches));

/** The theme in use, with "system" resolved. */
export const theme = computed<'dark' | 'light'>(() => {
  const t = settings.value.theme;
  return t === 'system' ? (systemLight.value ? 'light' : 'dark') : t;
});

/** Puts the settings on the page: the editor's and Inicio's styles read these attributes. */
export function applySettings(s: Settings, root: HTMLElement = document.documentElement): void {
  root.dataset.theme = s.theme;
  root.dataset.contrast = s.highContrast ? 'high' : 'normal';
  root.dataset.motion = s.reduceMotion ? 'reduce' : 'normal';
  root.dataset.focus = s.strongFocus ? 'strong' : 'normal';
  root.style.setProperty('--sim-text-scale', String(s.textScale));
}

/** Reads what the user database holds; it wins over the mirror, which a cleared site may have lost. */
export async function loadSettings(): Promise<void> {
  try {
    const stored = await readPref(SETTINGS_KEY);
    if (stored === undefined) return;
    const s = normalizeSettings(stored);
    if (JSON.stringify(s) !== JSON.stringify(settings.peek())) {
      settings.value = s;
      writeMirror(s);
    }
  } catch {
    // No IndexedDB: the mirror's.
  }
}

/** Changes the settings, everywhere at once. */
export async function saveSettings(next: Settings): Promise<void> {
  settings.value = next;
  writeMirror(next);
  try {
    await writePref(SETTINGS_KEY, next);
  } catch {
    // The mirror keeps them.
  }
}

/** The settings as they are when nothing was changed. The panel layouts are reset apart. */
export const resetSettings = () => saveSettings({ ...DEFAULT_SETTINGS, shortcuts: {} });
