// SPDX-License-Identifier: GPL-3.0-or-later
// The editor's keyboard shortcuts (board AL), seen and changed in Settings.
// A combination is written "Ctrl+Shift+Z": Ctrl stands for Cmd on a Mac too.
// Text fields keep their own keys: no shortcut runs while typing in one.
import { settings } from '../settings.ts';

export type ShortcutGroup = 'general' | 'map' | 'screen' | 'timeline';

export interface Shortcut {
  id: string;
  group: ShortcutGroup;
  combo: string;
}

export const SHORTCUTS: readonly Shortcut[] = [
  { id: 'undo', group: 'general', combo: 'Ctrl+Z' },
  { id: 'redo', group: 'general', combo: 'Ctrl+Shift+Z' },
  { id: 'redoAlt', group: 'general', combo: 'Ctrl+Y' },
  { id: 'save', group: 'general', combo: 'Ctrl+S' },
  { id: 'open', group: 'general', combo: 'Ctrl+O' },
  { id: 'newScreen', group: 'map', combo: 'N' },
  { id: 'duplicateScreen', group: 'map', combo: 'Ctrl+D' },
  { id: 'fitMap', group: 'map', combo: 'F' },
  { id: 'connect', group: 'map', combo: 'C' },
  { id: 'duplicateElement', group: 'screen', combo: 'Ctrl+D' },
  { id: 'bringForward', group: 'screen', combo: 'Ctrl+]' },
  { id: 'sendBackward', group: 'screen', combo: 'Ctrl+[' },
  { id: 'playClock', group: 'timeline', combo: 'K' },
  { id: 'jumpTo', group: 'timeline', combo: 'G' },
];

const MODIFIERS = ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Dead'];

/** The key's name in a combination: letters upper case, the rest as the browser names them. */
function keyName(e: Pick<KeyboardEvent, 'key' | 'code'>): string | null {
  if (MODIFIERS.includes(e.key)) return null;
  // Brackets and letters by their place on the keyboard, so a layout that needs AltGr for them still matches.
  if (e.code === 'BracketRight') return ']';
  if (e.code === 'BracketLeft') return '[';
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3);
  if (e.key === ' ') return 'Space';
  return e.key.length === 1 ? e.key.toUpperCase() : e.key;
}

/** The combination a key press makes, or null for a modifier alone. */
export function comboOf(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): string | null {
  const key = keyName(e);
  if (key === null) return null;
  return [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', key].filter(Boolean).join('+');
}

/** The combination in use for a shortcut: the one chosen in Settings, or its default. */
export function comboFor(id: string, overrides: Record<string, string> = settings.peek().shortcuts): string {
  return overrides[id] ?? SHORTCUTS.find((s) => s.id === id)?.combo ?? '';
}

export function matches(e: KeyboardEvent, id: string): boolean {
  const c = comboOf(e);
  return c !== null && c === comboFor(id);
}

/** Shortcuts that would answer the same keys where this one does: its own group and the general ones. */
export function conflicts(id: string, combo: string, overrides: Record<string, string>): string[] {
  const me = SHORTCUTS.find((s) => s.id === id);
  if (!me) return [];
  return SHORTCUTS.filter((s) => s.id !== id && (s.group === me.group || s.group === 'general' || me.group === 'general') && comboFor(s.id, overrides) === combo).map((s) => s.id);
}

/** Shown with the platform's names: ⌘ on a Mac. */
export function comboLabel(combo: string, mac = /Mac|iPhone|iPad/.test(navigator.platform)): string[] {
  return combo.split('+').map((k) => (k === 'Ctrl' && mac ? '⌘' : k));
}
