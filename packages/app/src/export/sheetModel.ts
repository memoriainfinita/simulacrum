// SPDX-License-Identifier: GPL-3.0-or-later
// The scene sheet (board AR) in words: the core gives what happens, this
// gives the tables the PDF and its preview draw, in the interface's language.
// Pure: the texts come in, so the tests read one language.
import { fictionStart, formatFictionDate, formatFictionTime, sceneSheet, type Project, type SceneSheet } from '@simulacrum/core';
import type { Texts } from '../i18n.ts';
import { clockTime, describeEvent, namesFor } from '../editor/words.ts';

export interface SheetOptions {
  devices: boolean;
  signals: boolean;
  variables: boolean;
  takes: boolean;
  screens: boolean;
}

export interface SheetTable {
  id: 'devices' | 'signals' | 'variables' | 'messages' | 'takes';
  heading: string;
  columns: string[];
  /** Columns in the monospaced face (times, values). */
  mono: number[];
  /** Relative widths of the columns. */
  widths: number[];
  rows: string[][];
  /** A line under the table. */
  note?: string;
}

export interface SheetScreen {
  deviceId: string;
  device: string;
  screenId: string;
  name: string;
}

export interface SheetPage {
  sceneId: string;
  title: string;
  locale: string;
  /** The fiction's time, when the devices section is in. */
  fiction: string | null;
  tables: SheetTable[];
  /** Screens to draw as thumbnails, when asked for. */
  screens: SheetScreen[];
}

/** How far the signals are followed: the longest take, or ten minutes past the last scene-time signal. */
export function sheetHorizonUs(project: Project, sceneId: string): number {
  const scene = project.scenes.find((s) => s.id === sceneId);
  if (!scene) return 0;
  const last = Math.max(0, ...scene.participants.flatMap((p) => p.rules.flatMap((r) => (r.event.type === 'sceneTime' ? [r.event.atUs] : []))));
  const takes = Math.max(0, ...scene.takes.map((x) => x.durationUs ?? 0));
  return Math.max(10 * 60_000_000, takes, last + 60_000_000);
}

const languageName = (locale: string, ui: string): string => {
  try {
    return new Intl.DisplayNames([ui], { type: 'language' }).of(locale) ?? locale;
  } catch {
    return locale;
  }
};

export function sheetPage(project: Project, sceneId: string, options: SheetOptions, w: Texts): SheetPage {
  const scene = project.scenes.find((s) => s.id === sceneId)!;
  const sheet: SceneSheet = sceneSheet(project, sceneId, sheetHorizonUs(project, sceneId));
  const x = w.ex;
  const deviceName = (id: string) => project.devices.find((d) => d.id === id)?.name ?? id;
  const names = new Map(scene.participants.map((p) => [p.deviceId, namesFor(project, scene, p, w.systemNames, w)]));
  const nameOf = (deviceId: string) => names.get(deviceId) ?? names.values().next().value!;
  const value = (v: boolean | number | string) => (typeof v === 'boolean' ? (v ? w.yes : w.no) : typeof v === 'string' ? `«${v}»` : String(v));
  const variableName = (id: string) => w.systemNames[id] ?? scene.variables.find((v) => v.id === id)?.name ?? id;
  const tables: SheetTable[] = [];
  /** When a rule fires, in words: its event and where it is (an element, or a screen other than `here`). */
  const ruleWhen = (deviceId: string, ruleId: string, here?: string): string => {
    const p = scene.participants.find((q) => q.deviceId === deviceId);
    if (!p) return ruleId;
    const n = nameOf(deviceId);
    for (const r of p.rules) if (r.id === ruleId) return describeEvent(r.event, w, n);
    for (const s of p.screens) {
      for (const r of s.rules) if (r.id === ruleId) return s.id === here ? describeEvent(r.event, w, n) : `${describeEvent(r.event, w, n)} · ${s.name}`;
      for (const e of s.elements) for (const r of e.rules) if (r.id === ruleId) return `${describeEvent(r.event, w, n)} · ${n.element(e.id)}`;
    }
    return ruleId;
  };

  let fiction: string | null = null;
  if (options.devices) {
    const start = fictionStart(scene.fiction.start);
    const when = start === null ? scene.fiction.start : `${formatFictionDate(start, scene.locale)}, ${formatFictionTime(start, scene.locale)}`;
    fiction = scene.fiction.mode === 'fixed' ? x.fictionFixed(when) : x.fictionRunning(when);
    tables.push({
      id: 'devices',
      heading: x.h.devices,
      columns: [x.col.device, x.col.type, x.col.system, x.col.locale, x.col.start, x.col.idle],
      mono: [],
      widths: [3, 2, 3, 3, 3, 3],
      rows: sheet.devices.map((d) => [d.name, w.sc.types[d.type], d.system, languageName(d.locale, w.locale), d.startScreen, d.idleScreen === 'black' ? w.sc.idleBlack : w.sc.idleLock]),
    });
  }

  if (options.signals) {
    const rows: string[][] = sheet.signals.map((s) => {
      const n = nameOf(s.deviceId);
      const what = s.what.map((h) => {
        switch (h.kind) {
          case 'screen':
            return h.overlay ? x.over(h.from, h.to) : x.goes(h.from, h.to);
          case 'closePopup':
            return x.closes(h.screen);
          case 'message':
            return x.sends(n.message(h.messageId), deviceName(h.to));
          case 'variable':
            return x.sets(variableName(h.variableId), value(h.value));
          case 'sound':
            return x.plays(n.media(h.mediaId));
        }
      });
      return [clockTime(s.atUs), deviceName(s.deviceId), what.join('; ')];
    });
    for (const wait of sheet.waits) {
      // On the waiting screen itself its name goes without saying.
      const ways = wait.ruleIds.map((id) => ruleWhen(wait.deviceId, id, wait.screenId));
      rows.push(['—', deviceName(wait.deviceId), x.waits(wait.screen, [...new Set(ways)].join(', '))]);
    }
    tables.push({
      id: 'signals',
      heading: x.h.signals,
      columns: [x.col.clock, x.col.device, x.col.what],
      mono: [0],
      widths: [1, 3, 8],
      rows,
      ...(sheet.truncated ? { note: x.truncated } : {}),
    });
  }

  if (options.variables) {
    tables.push({
      id: 'variables',
      heading: x.h.variables,
      columns: [x.col.name, x.col.initial, x.col.changes],
      mono: [1],
      widths: [3, 2, 7],
      rows: sheet.variables.map((v) => [
        v.system ? `${variableName(v.variableId)} · ${x.ofSystem} · ${deviceName(v.deviceId!)}` : v.name,
        value(v.initial),
        v.writes.length === 0 ? '—' : v.writes.map((y) => ('value' in y ? x.setBy(ruleWhen(y.deviceId, y.ruleId), value(y.value)) : x.addBy(ruleWhen(y.deviceId, y.ruleId), y.by))).join('; '),
      ]),
    });
    if (sheet.messages.length > 0) {
      tables.push({
        id: 'messages',
        heading: x.h.messages,
        columns: [x.col.message, x.col.from, x.col.to],
        mono: [],
        widths: [4, 3, 3],
        rows: sheet.messages.map((m) => [m.name, deviceName(m.from), deviceName(m.to)]),
      });
    }
  }

  if (options.takes) {
    tables.push({
      id: 'takes',
      heading: x.h.takes,
      columns: [x.col.take, x.col.duration, x.col.notes],
      mono: [1],
      widths: [3, 1, 8],
      rows: sheet.takes.map((k) => [k.name, k.durationUs !== undefined ? clockTime(k.durationUs) : '—', k.notes || '—']),
    });
  }

  const screens: SheetScreen[] = options.screens
    ? scene.participants.flatMap((p) => p.screens.map((s) => ({ deviceId: p.deviceId, device: deviceName(p.deviceId), screenId: s.id, name: s.name })))
    : [];

  return { sceneId, title: scene.name, locale: scene.locale, fiction, tables, screens };
}
