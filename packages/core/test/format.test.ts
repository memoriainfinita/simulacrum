// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/v1/llamada-de-marta.json' with { type: 'json' };
import { loadProject, loadSystemPack } from '../src/format/load.ts';
import { checkChain, type Migration, type MigrationChain } from '../src/format/migrate.ts';
import { v1to2 } from '../src/format/v2.ts';
import { v2to3 } from '../src/format/v3.ts';
import { v3to4 } from '../src/format/v4.ts';
import { v4to5 } from '../src/format/v5.ts';
import { v5to6 } from '../src/format/v6.ts';
import { FORMAT_VERSION } from '../src/format/versions.ts';
import { newLog, parseLog, serializeLog } from '../src/log/inputLog.ts';
import { Driver, phone, structuredCloneJson } from './helpers.ts';

const doc = () => structuredCloneJson(fixture) as unknown as Record<string, unknown>;

describe('loadProject', () => {
  it('opens the example (version 1) without notices, migrated', () => {
    const r = loadProject(doc());
    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      expect(r.notices).toEqual([]);
      expect(r.migratedFrom).toBe(1);
      expect(r.value.formatVersion).toBe(FORMAT_VERSION);
      expect(r.value.scenes.every((s) => s.recordInputs)).toBe(true);
      const again = loadProject(structuredCloneJson(r.value) as unknown as Record<string, unknown>);
      expect(again.status === 'ok' && again.migratedFrom).toBeUndefined();
    }
  });

  it('refuses a project made with a later version', () => {
    expect(loadProject({ ...doc(), formatVersion: 99 })).toEqual({ status: 'newer', version: 99 });
  });

  it('reports a missing version and schema errors with their path', () => {
    expect(loadProject({ name: 'x' })).toMatchObject({ status: 'invalid', issues: [{ path: 'formatVersion' }] });
    const bad = doc();
    (bad['devices'] as Record<string, unknown>[])[0]!['type'] = 'toaster';
    const r = loadProject(bad);
    expect(r.status).toBe('invalid');
    if (r.status === 'invalid') expect(r.issues[0]?.path).toBe('devices.0.type');
  });

  it('reports broken references, duplicates and media without duration', () => {
    const bad = structuredCloneJson(fixture);
    const phone = bad.scenes[0]!.participants[0]!;
    (phone.rules[0]!.actions[0] as { screenId: string }).screenId = 'gone';
    (phone.screens as unknown[]).push(structuredCloneJson(phone.screens[0]!));
    delete (bad.media[0] as { durationUs?: number }).durationUs;
    const r = loadProject(bad);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    const codes = r.notices.map((n) => `${n.code}:${n.params['kind'] ?? n.params['mediaId']}:${n.params['id'] ?? ''}`);
    expect(codes).toContain('brokenReference:screen:gone');
    expect(codes).toContain('duplicateId:screen:s-lock');
    expect(codes).toContain('mediaWithoutDuration:m-ring:');
  });

  it('warns about time rules placed where they never fire', () => {
    const bad = structuredCloneJson(fixture);
    const screen = bad.scenes[0]!.participants[0]!.screens[0]!;
    (screen.rules as unknown[]).push({ id: 'misplaced', event: { type: 'sceneTime', atUs: 0 }, actions: [] });
    const r = loadProject(bad);
    expect(r.status === 'ok' && r.notices.map((n) => [n.code, n.params['ruleId']])).toEqual([['ruleNeverFires', 'misplaced']]);
  });

  it('warns when a message is sent by a device that is not its sender', () => {
    const bad = structuredCloneJson(fixture);
    const rules = bad.scenes[0]!.participants[0]!.rules as unknown[];
    rules.push({ id: 'wrong', event: { type: 'sceneTime', atUs: 0 }, actions: [{ type: 'sendMessage', messageId: 'msg-arrived' }] });
    const r = loadProject(bad);
    expect(r.status === 'ok' && r.notices.map((n) => n.code)).toEqual(['messageWrongSender']);
  });

  it('warns about an impossible fiction date, a slate nobody draws and a reserved variable id', () => {
    const bad = structuredCloneJson(fixture);
    const scene = bad.scenes[0]!;
    scene.fiction.start = '2026-02-30T21:47:00';
    scene.slate.deviceIds = [];
    (scene.variables as unknown[]).push({ id: 'system:mine', name: 'mine', type: 'number', initial: 0, showInOperator: false });
    const r = loadProject(bad);
    expect(r.status === 'ok' && r.notices.map((n) => n.code)).toEqual(['invalidFictionDate', 'slateWithoutDevices', 'reservedId']);
  });
});

describe('migrations', () => {
  // A synthetic chain 1 → 2 → ... → 7 over the real steps: v2 renames `name` to
  // `title`, v7 puts it back and rewrites the log's `pointer` inputs into `tap` gestures.
  const m12: Migration = {
    from: 1,
    to: 2,
    project: (d) => {
      const { name, ...rest } = v1to2.project(d);
      return { ...rest, title: name ?? '' };
    },
  };
  const m23: Migration = { ...v2to3 };
  const m34: Migration = { ...v3to4 };
  const m45: Migration = { ...v4to5 };
  const m56: Migration = { ...v5to6 };
  const m67: Migration = {
    from: 6,
    to: 7,
    project: (d) => {
      const { title, ...rest } = d;
      return { ...rest, name: title ?? '' };
    },
    logLine: (line, kind) => (kind === 'entry' && line['type'] === 'pointer' ? { ...line, gesture: 'tap' } : line),
  };
  const chain: MigrationChain = { current: 7, migrations: [m12, m23, m34, m45, m56, m67] };

  it('chains every step and reports where it came from', () => {
    const r = loadProject({ ...doc(), formatVersion: 1 }, chain);
    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      expect(r.migratedFrom).toBe(1);
      expect(r.value.formatVersion).toBe(7);
      expect(r.value.name).toBe('Llamada de Marta');
    }
  });

  it('migrates input logs with the project', () => {
    const log = newLog(new Driver(phone()).state, phone());
    log.inputs.push({ type: 'pointer', gesture: 'click', target: { kind: 'screen' }, x: 1, y: 2, centralUs: 10 });
    const r = parseLog(serializeLog(log), chain);
    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      expect(r.log.header.formatVersion).toBe(7);
      expect(r.log.inputs[0]).toMatchObject({ type: 'pointer', gesture: 'tap' });
    }
  });

  it('rejects a broken chain', () => {
    expect(() => checkChain({ current: 3, migrations: [m12] })).toThrow(/version 2/);
  });
});

describe('input log', () => {
  it('round-trips and leaves out advance ticks', () => {
    const log = newLog(new Driver(phone(), { takeId: null }).state, phone());
    log.inputs.push({ type: 'advance', centralUs: 1 }, { type: 'key', key: 'a', ctrl: false, alt: false, shift: false, meta: false, centralUs: 2 });
    const text = serializeLog(log);
    expect(text.trim().split('\n')).toHaveLength(2);
    const r = parseLog(text);
    expect(r.status === 'ok' && r.log.inputs).toEqual([log.inputs[1]]);
  });

  it('refuses a log from a later version and points at a bad line', () => {
    expect(parseLog('{"kind":"header","formatVersion":9}\n')).toEqual({ status: 'newer', version: 9 });
    const log = serializeLog(newLog(new Driver(phone()).state, phone())) + '{"type":"jump","centralUs":1}\n';
    expect(parseLog(log)).toMatchObject({ status: 'invalid', line: 2 });
  });
});

describe('system pack', () => {
  it('validates and warns about fonts without licence', () => {
    const pack = {
      formatVersion: 1,
      id: 'sys-dark',
      name: 'Móvil oscuro',
      author: 'simulacrum',
      license: 'GPL-3.0-or-later',
      deviceTypes: ['phone', 'tablet'],
      scripts: ['latin'],
      fonts: [{ family: 'Sans', file: 'fonts/sans.woff2', scripts: ['latin'] }],
      tokens: {
        color: { background: '#000', surface: '#111', text: '#fff', accent: '#b183f0', danger: '#f44', success: '#4f4' },
        typography: {},
        shape: {},
        motion: { transition: { type: 'fade', durationUs: 250000 } },
      },
      components: [],
    };
    const r = loadSystemPack(pack);
    expect(r.status === 'ok' && r.notices).toEqual([{ code: 'fontWithoutLicense', params: { family: 'Sans' } }]);
    expect(loadSystemPack({ ...pack, formatVersion: 3 })).toEqual({ status: 'newer', version: 3 });
  });
});

describe('version 2', () => {
  const conv = (read: boolean[]) => ({
    formatVersion: 1,
    scenes: [{ participants: [{ screens: [{ elements: [{ id: 'c', type: 'conversation', items: read.map((r, i) => ({ id: `i${i}`, read: r })) }] }] }] }],
    trash: [{ kind: 'screen', item: { elements: [{ id: 'd', type: 'conversation', items: [{ id: 'x', read: false }] }] } }],
  });

  it('moves read from the items to the conversation, also in the trash', () => {
    const out = v1to2.project(conv([false, true]) as never) as unknown as ReturnType<typeof conv> & {
      scenes: { participants: { screens: { elements: { readWhen: string; items: object[] }[] }[] }[] }[];
      trash: { item: { elements: { readWhen: string; items: object[] }[] } }[];
    };
    const el = out.scenes[0]!.participants[0]!.screens[0]!.elements[0]!;
    expect(el.readWhen).toBe('sent');
    expect(el.items).toEqual([{ id: 'i0' }, { id: 'i1' }]);
    expect(out.trash[0]!.item.elements[0]!.readWhen).toBe('never');
  });
});

describe('version 5', () => {
  it('the slate size becomes a share of the short side; tracking and calibration of an older shape are dropped', () => {
    const doc4 = {
      formatVersion: 4,
      scenes: [{ participants: [], slate: { enabled: true, durationUs: 500_000, layout: 'corner', size: 2, deviceIds: [] } }],
      devices: [{ id: 'd', profile: {}, simulation: {}, tracking: { fit: 'cover' }, calibration: { correction: {} } }],
    };
    const out = v4to5.project(doc4 as never) as unknown as typeof doc4;
    expect(out.scenes[0]!.slate.size).toBe(0.25);
    expect(out.devices[0]).toEqual({ id: 'd', profile: {}, simulation: {} });
  });
});
