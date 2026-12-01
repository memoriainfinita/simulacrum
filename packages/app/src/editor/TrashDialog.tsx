// SPDX-License-Identifier: GPL-3.0-or-later
// The project's trash (board BC): what was deleted whole, with filters,
// restore (with what it needs from the trash already ticked, names that clash
// and screens whose device is gone), delete for good and empty. Deleting for
// good removes the files too and cuts the history: it cannot be undone.
import { useState } from 'preact/hooks';
import { planRestore, restore, takeIdsOf, type Media, type Participant, type Project, type RestorePlan, type Scene, type TrashedDevice, type TrashedFlow, type TrashEntry, type TrashKind } from '@simulacrum/core';
import { t } from '../i18n.ts';
import { removeLogs } from '../ports/storage.ts';
import { formatBytes } from './dataModel.ts';
import type { EditorContext } from './panels.tsx';
import { Modal } from './popover.tsx';

type Filter = 'all' | TrashKind;
const FILTERS: Filter[] = ['all', 'scene', 'screen', 'device', 'flow', 'take', 'media', 'system'];

const bytesOf = (e: TrashEntry): number => (e.kind === 'media' ? ((e.item as Media).bytes ?? 0) : 0);

function nameOf(e: TrashEntry): string {
  switch (e.kind) {
    case 'device':
      return (e.item as TrashedDevice).device.name;
    case 'flow':
      return (e.item as TrashedFlow).name;
    default:
      return (e.item as { name?: string }).name ?? '';
  }
}

/** Names of scenes and devices, in the project or in the trash. */
function lookups(project: Project) {
  const scenes = new Map<string, string>(project.scenes.map((s) => [s.id, s.name]));
  const devices = new Map<string, string>(project.devices.map((d) => [d.id, d.name]));
  for (const e of project.trash) {
    if (e.kind === 'scene') scenes.set((e.item as Scene).id, (e.item as Scene).name);
    if (e.kind === 'device') devices.set((e.item as TrashedDevice).device.id, (e.item as TrashedDevice).device.name);
  }
  return { scene: (id?: string) => (id ? (scenes.get(id) ?? '') : ''), device: (id?: string) => (id ? (devices.get(id) ?? '') : '') };
}

function detailOf(e: TrashEntry, names: ReturnType<typeof lookups>): string {
  switch (e.kind) {
    case 'scene': {
      const s = e.item as Scene;
      return t.trash.sceneDetail(s.participants.reduce((n, p) => n + p.screens.length, 0), s.participants.length);
    }
    case 'screen':
      return `${names.device(e.origin.deviceId)} · ${names.scene(e.origin.sceneId)}`;
    case 'flow':
      return t.trash.flowDetail(names.scene(e.origin.sceneId), (e.item as TrashedFlow).participant.screens.length);
    case 'device':
      return t.trash.deviceDetail((e.item as TrashedDevice).participants.length);
    case 'media':
      return t.trash.mediaKind[(e.item as Media).kind] ?? '';
    case 'take':
      return names.scene(e.origin.sceneId);
    default:
      return '';
  }
}

function ago(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const rtf = new Intl.RelativeTimeFormat(t.locale, { numeric: 'auto' });
  const s = (ms - Date.now()) / 1000;
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ['second', 60],
    ['minute', 60],
    ['hour', 24],
    ['day', 30],
    ['month', 12],
  ];
  let v = s;
  for (const [unit, size] of steps) {
    if (Math.abs(v) < size) return rtf.format(Math.round(v), unit);
    v /= size;
  }
  return rtf.format(Math.round(v), 'year');
}

type Step = { kind: 'list' } | { kind: 'restore'; plans: RestorePlan[] } | { kind: 'purge'; ids: string[] | 'all' };

export function TrashDialog({ ctx, onClose }: { ctx: EditorContext; onClose: () => void }) {
  const { store } = ctx;
  const project = store.project.value;
  const [filter, setFilter] = useState<Filter>('all');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [step, setStep] = useState<Step>({ kind: 'list' });
  const names = lookups(project);
  const entries = [...project.trash].reverse();
  const shown = entries.filter((e) => filter === 'all' || e.kind === filter);
  const selected = entries.filter((e) => picked.has(e.id));
  const total = entries.reduce((n, e) => n + bytesOf(e), 0);

  const purgeNow = (ids: string[] | 'all') => {
    // A take's logs, and those of a scene's takes, go with it; this browser keeps them by take id.
    const takeIds = project.trash.filter((e) => ids === 'all' || ids.includes(e.id)).flatMap(takeIdsOf);
    const files = store.purge(ids);
    for (const f of files) void ctx.files.remove(f).catch(() => {});
    void removeLogs(project.id, takeIds).catch(() => {});
    setPicked(new Set());
    setStep({ kind: 'list' });
  };

  const startRestore = () => {
    const plans = planRestore(project, selected.map((e) => e.id));
    const simple = plans.every((p) => !p.nameTaken && !p.needsTarget && p.requires.every((r) => picked.has(r)));
    if (simple) {
      if (store.apply(restore(project, plans.map((p) => ({ entryId: p.entryId })), store.ids))) setPicked(new Set());
      return;
    }
    setStep({ kind: 'restore', plans });
  };

  return (
    <Modal label={t.trash.heading} onClose={onClose} wide>
      <div class="sim-modal-form sim-trash">
        <div class="sim-trash-head">
          <h2>{t.trash.heading}</h2>
          <span class="sim-hint sim-mono">{t.trash.summary(entries.length, formatBytes(total))}</span>
          <span class="sim-spacer" />
          <button type="button" class="sim-button" disabled={entries.length === 0} onClick={() => setStep({ kind: 'purge', ids: 'all' })}>
            {t.trash.empty}
          </button>
        </div>
        {step.kind === 'list' && (
          <>
            <nav class="sim-media-filters" aria-label={t.trash.filters}>
              {FILTERS.map((f) => (
                <button key={f} type="button" class="sim-media-filter" aria-pressed={filter === f} data-filter={f} onClick={() => setFilter(f)}>
                  {t.trash.filter[f]}
                </button>
              ))}
            </nav>
            {shown.length === 0 ? (
              <p class="sim-hint">{entries.length === 0 ? t.trash.isEmpty : t.trash.noMatch}</p>
            ) : (
              <ul class="sim-trash-list" title={t.trash.note}>
                {shown.map((e) => (
                  <li key={e.id} data-entry={e.id} data-kind={e.kind}>
                    <label class="sim-check">
                      <input
                        type="checkbox"
                        checked={picked.has(e.id)}
                        onChange={(ev) => {
                          const next = new Set(picked);
                          if ((ev.target as HTMLInputElement).checked) next.add(e.id);
                          else next.delete(e.id);
                          setPicked(next);
                        }}
                      />
                      <span class="sim-trash-type">{t.trash.kind[e.kind]}</span>
                      <span class="sim-trash-name">
                        <span>{nameOf(e)}</span>
                        <small>{detailOf(e, names)}</small>
                      </span>
                      <span class="sim-hint">{ago(e.deletedAt)}</span>
                      <span class="sim-mono sim-trash-size">{bytesOf(e) > 0 ? formatBytes(bytesOf(e)) : ''}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <div class="sim-modal-actions">
              <span class="sim-hint">{t.trash.selected(selected.length)}</span>
              <span class="sim-spacer" />
              <button type="button" class="sim-button" disabled={selected.length === 0} onClick={() => setStep({ kind: 'purge', ids: selected.map((e) => e.id) })}>
                {t.trash.purge}
              </button>
              <button type="button" class="sim-button sim-primary" disabled={selected.length === 0} onClick={startRestore}>
                {t.trash.restore}
              </button>
            </div>
            <div class="sim-modal-actions">
              <button type="button" class="sim-button" onClick={onClose}>
                {t.close}
              </button>
            </div>
          </>
        )}
        {step.kind === 'restore' && (
          <RestoreStep
            ctx={ctx}
            plans={step.plans}
            names={names}
            onDone={() => {
              setPicked(new Set());
              setStep({ kind: 'list' });
            }}
            onCancel={() => setStep({ kind: 'list' })}
          />
        )}
        {step.kind === 'purge' && (
          <PurgeStep
            count={step.ids === 'all' ? entries.length : step.ids.length}
            bytes={step.ids === 'all' ? total : entries.filter((e) => (step.ids as string[]).includes(e.id)).reduce((n, e) => n + bytesOf(e), 0)}
            onConfirm={() => purgeNow(step.ids)}
            onCancel={() => setStep({ kind: 'list' })}
          />
        )}
      </div>
    </Modal>
  );
}

function PurgeStep({ count, bytes, onConfirm, onCancel }: { count: number; bytes: number; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div role="alertdialog" aria-label={t.trash.purgeHeading} class="sim-confirm sim-trash-confirm">
      <h3>{t.trash.purgeHeading}</h3>
      <p>{t.trash.purgeText(count, formatBytes(bytes))}</p>
      <p class="sim-warn">{t.trash.cannotUndo}</p>
      <p class="sim-hint">{t.trash.exportedKeep}</p>
      <div class="sim-modal-actions">
        <button type="button" class="sim-button" onClick={onCancel} ref={(b) => b?.focus()}>
          {t.sc.cancel}
        </button>
        <button type="button" class="sim-button sim-danger" onClick={onConfirm}>
          {t.trash.purgeDo}
        </button>
      </div>
    </div>
  );
}

/** Restoring asks what the entries need: other entries (ticked), names in use, a target for a screen. */
function RestoreStep({ ctx, plans, names, onDone, onCancel }: { ctx: EditorContext; plans: RestorePlan[]; names: ReturnType<typeof lookups>; onDone: () => void; onCancel: () => void }) {
  const { store } = ctx;
  const project = store.project.value;
  const byId = new Map(project.trash.map((e) => [e.id, e]));
  const [also, setAlso] = useState<Set<string>>(() => new Set(plans.flatMap((p) => p.requires)));
  const [renamed, setRenamed] = useState<Record<string, string | null>>({});
  // Flows of the project a screen can go to, as "sceneId/deviceId".
  const flows = project.scenes.flatMap((s) => s.participants.map((p: Participant) => ({ key: `${s.id}/${p.deviceId}`, label: `${names.device(p.deviceId)} · ${s.name}` })));
  const [targets, setTargets] = useState<Record<string, string>>(() => Object.fromEntries(plans.filter((p) => p.needsTarget).map((p) => [p.entryId, flows[0]?.key ?? ''])));
  const planned = new Set(plans.map((p) => p.entryId));
  const extra = [...also].filter((id) => !planned.has(id));
  const go = () => {
    const choices = [
      ...plans.map((p) => {
        const name = renamed[p.entryId];
        const target = targets[p.entryId];
        const [sceneId, deviceId] = target ? target.split('/') : [];
        return {
          entryId: p.entryId,
          ...(p.nameTaken ? { name: name && name.trim() !== '' ? name.trim() : p.suggestedName } : {}),
          ...(p.needsTarget && sceneId && deviceId ? { target: { sceneId, deviceId } } : {}),
        };
      }),
      ...extra.map((entryId) => ({ entryId })),
    ];
    if (store.apply(restore(project, choices, store.ids))) onDone();
  };
  return (
    <div class="sim-restore">
      {plans.map((p) => (
        <section key={p.entryId} class="sim-restore-item" aria-label={t.trash.restoreHeading(p.name)}>
          <h3>{t.trash.restoreHeading(p.name)}</h3>
          {p.requires.map((r) => {
            const e = byId.get(r);
            if (!e) return null;
            return (
              <div key={r} class="sim-warn">
                <span>{t.trash.uses(t.trash.kind[e.kind] ?? '', nameOf(e))}</span>
                <label class="sim-check">
                  <input
                    type="checkbox"
                    checked={also.has(r)}
                    onChange={(ev) => {
                      const next = new Set(also);
                      if ((ev.target as HTMLInputElement).checked) next.add(r);
                      else next.delete(r);
                      setAlso(next);
                    }}
                  />
                  {t.trash.alsoRestore}
                </label>
              </div>
            );
          })}
          {p.nameTaken && (
            <fieldset class="sim-field">
              <legend>{t.trash.nameTaken}</legend>
              <label class="sim-check">
                <input type="radio" name={`sim-name-${p.entryId}`} checked={renamed[p.entryId] == null} onChange={() => setRenamed({ ...renamed, [p.entryId]: null })} />
                {t.trash.restoreAs(p.suggestedName)}
              </label>
              <label class="sim-check">
                <input type="radio" name={`sim-name-${p.entryId}`} checked={renamed[p.entryId] != null} onChange={() => setRenamed({ ...renamed, [p.entryId]: p.name })} />
                {t.trash.rename}
              </label>
              {renamed[p.entryId] != null && <input aria-label={t.trash.newName} value={renamed[p.entryId]!} onInput={(e) => setRenamed({ ...renamed, [p.entryId]: (e.target as HTMLInputElement).value })} />}
            </fieldset>
          )}
          {p.needsTarget && (
            <label class="sim-field">
              <span>{t.trash.target}</span>
              <select value={targets[p.entryId] ?? ''} onChange={(e) => setTargets({ ...targets, [p.entryId]: (e.target as HTMLSelectElement).value })}>
                {flows.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </section>
      ))}
      <div class="sim-modal-actions">
        <button type="button" class="sim-button" onClick={onCancel}>
          {t.sc.cancel}
        </button>
        <button type="button" class="sim-button sim-primary" onClick={go}>
          {t.trash.restore}
        </button>
      </div>
    </div>
  );
}


