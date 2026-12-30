// SPDX-License-Identifier: GPL-3.0-or-later
// Tomas (board AE). The scene's takes: the one chosen is the one the clock of
// the previews plays and Reiniciar starts again. A take has a name, a planned
// length (passing it only warns) and the state it starts from: a screen per
// device and a value per variable, or what the flow says; "Usar el estado
// actual" takes them from the previews at the clock's instant. Below, whether
// the devices record what the actor does, and the attempts recorded in this
// browser: each one numbered, marked Editor or Dispositivo, with a warning if
// the flow changed since, its logs to download and "Reproducir".
import { useEffect, useState } from 'preact/hooks';
import { captureInitial, createContext, create, duplicate, flowMatches, moveToTrash, update, type Project, type Scene, type Take, type Value } from '@simulacrum/core';
import { t } from '../i18n.ts';
import { listLogs, readStoredLog, type StoredLog } from '../ports/storage.ts';
import { formatBytes, freshName } from './dataModel.ts';
import type { EditorContext } from './panels.tsx';
import { parseClock } from './ruleModel.ts';
import { Select, TextInput } from './RuleInspector.tsx';
import { clockTime } from './words.ts';
import { exportRequest } from '../export/ExportLayer.tsx';
import { canDrawElements } from '../export/drawable.ts';

interface AttemptRow {
  run: number;
  logs: StoredLog[];
  source: 'editor' | 'device' | 'unknown';
  /** The flow of some device changed since it was recorded: replay may not match. */
  flowChanged: boolean;
  entries: number;
  modifiedMs: number;
}

async function readAttempts(project: Project, scene: Scene, take: Take): Promise<AttemptRow[]> {
  const logs = await listLogs(project.id, take.id).catch(() => [] as StoredLog[]);
  const runs = new Map<number, StoredLog[]>();
  for (const l of logs) runs.set(l.run, [...(runs.get(l.run) ?? []), l]);
  const rows: AttemptRow[] = [];
  for (const [run, list] of runs) {
    let source: AttemptRow['source'] = 'unknown';
    let flowChanged = false;
    let entries = 0;
    for (const l of list) {
      const text = await readStoredLog(project.id, take.id, run, l.deviceId).catch(() => null);
      if (!text) continue;
      const lines = text.split('\n').filter((x) => x.trim() !== '');
      entries += Math.max(0, lines.length - 1);
      try {
        const header = JSON.parse(lines[0] ?? '{}') as { mode?: string; flow?: string };
        source = header.mode === 'preview' ? 'editor' : header.mode === 'simulation' ? 'device' : source;
        if (scene.participants.some((p) => p.deviceId === l.deviceId) && !flowMatches(createContext(project, scene.id, l.deviceId), { takeId: take.id, flow: header.flow ?? '' })) flowChanged = true;
      } catch {
        // An unreadable header: counted, without a mark.
      }
    }
    rows.push({ run, logs: list, source, flowChanged, entries, modifiedMs: Math.max(...list.map((l) => l.modifiedMs)) });
  }
  return rows.sort((a, b) => b.run - a.run);
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').trim();

async function download(project: Project, scene: Scene, take: Take, run: number, deviceId: string, deviceName: string): Promise<void> {
  const text = await readStoredLog(project.id, take.id, run, deviceId);
  if (text === null) return;
  const url = URL.createObjectURL(new Blob([text], { type: 'application/x-ndjson' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName(`${scene.name} - ${take.name} - ${t.takes.attempt(run)} - ${deviceName}.jsonl`);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TakesPanel({ ctx }: { ctx: EditorContext }) {
  const { store, rehearsal } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  void rehearsal.activeTakes.value;
  const takeId = rehearsal.takeId(project, scene.id);
  const take = scene.takes.find((x) => x.id === takeId);

  const addTake = () => {
    const id = store.ids.next();
    const name = freshName(t.takes.newName, scene.takes.map((x) => x.name));
    if (store.apply(create(store.project.peek(), { kind: 'scene', sceneId: scene.id }, 'take', { id, name, initial: { variables: {}, startScreens: {} }, recordings: [] }))) rehearsal.setTake(id);
  };

  return (
    <div class="sim-data sim-takes">
      <section class="sim-data-section" aria-label={t.takes.heading}>
        <header class="sim-data-head">
          <h2>{t.takes.heading}</h2>
          <button type="button" class="sim-button" onClick={addTake}>
            {t.takes.add}
          </button>
        </header>
        {scene.takes.length === 0 ? (
          <p class="sim-empty">{t.takes.none}</p>
        ) : (
          <ul class="sim-takes-list" role="list">
            {scene.takes.map((x) => (
              <li key={x.id}>
                <button type="button" class="sim-takes-row" aria-pressed={x.id === takeId} onClick={() => x.id !== takeId && rehearsal.setTake(x.id)}>
                  <span class="sim-takes-name">{x.name}</span>
                  <span class="sim-mono sim-tl-dim">{x.durationUs !== undefined ? clockTime(x.durationUs) : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {take && <TakeDetail key={take.id} ctx={ctx} scene={scene} take={take} />}
    </div>
  );
}

function TakeDetail({ ctx, scene, take }: { ctx: EditorContext; scene: Scene; take: Take }) {
  const { store, rehearsal } = ctx;
  const project = store.project.value;
  const ref = { kind: 'take' as const, sceneId: scene.id, id: take.id };
  const setInitial = (initial: Take['initial'], gesture?: string) => store.apply(update(store.project.peek(), ref, { initial }), gesture);
  const deviceName = (id: string) => project.devices.find((d) => d.id === id)?.name ?? id;
  const userVariables = scene.variables;

  const useCurrent = () => {
    const states = Object.fromEntries([...rehearsal.hosts.peek()].map(([id, h]) => [id, h.state]));
    setInitial(captureInitial(scene, states));
  };
  const trash = () => {
    if (store.apply(moveToTrash(store.project.peek(), ref, store.ids.next(), new Date().toISOString()))) rehearsal.restart();
  };
  const copy = () => {
    const before = new Set(store.scene.peek().takes.map((x) => x.id));
    if (store.apply(duplicate(store.project.peek(), ref, store.ids))) {
      const added = store.scene.peek().takes.find((x) => !before.has(x.id));
      if (added) rehearsal.setTake(added.id);
    }
  };

  return (
    <section class="sim-data-section sim-take-detail" aria-label={take.name}>
      <div class="sim-take-fields">
        <TextInput
          label={t.takes.name}
          value={take.name}
          commit={(text, g) => {
            if (text.trim() === '') return false;
            return store.apply(update(store.project.peek(), ref, { name: text }), g);
          }}
        />
        <TextInput
          label={t.takes.duration}
          mono
          value={take.durationUs !== undefined ? clockTime(take.durationUs) : ''}
          {...(take.durationUs === undefined ? { hint: t.takes.noDuration } : {})}
          invalidHint={t.badTime}
          commit={(text, g) => {
            if (text.trim() === '') return store.apply(update(store.project.peek(), ref, { durationUs: undefined }), g) || true;
            const us = parseClock(text);
            if (us === null || us <= 0) return false;
            store.apply(update(store.project.peek(), ref, { durationUs: us }), g);
            return true;
          }}
        />
      </div>
      <TextInput label={t.takes.notes} multiline value={take.notes ?? ''} tip={t.takes.notesHint} commit={(text, g) => store.apply(update(store.project.peek(), ref, { notes: text === '' ? undefined : text }), g) || true} />
      <h3 class="sim-take-sub">{t.takes.initial}</h3>
      <div class="sim-take-fields">
        {scene.participants.map((p) => {
          const start = p.screens.find((s) => s.id === p.startScreenId)?.name ?? '';
          return (
            <Select
              key={p.deviceId}
              label={deviceName(p.deviceId)}
              value={take.initial.startScreens[p.deviceId] ?? ''}
              options={[['', t.takes.flowStart(start)] as const, ...p.screens.map((s) => [s.id, s.name] as const)]}
              onChange={(v) => {
                const startScreens = { ...take.initial.startScreens };
                if (v === '') delete startScreens[p.deviceId];
                else startScreens[p.deviceId] = v;
                setInitial({ ...take.initial, startScreens });
              }}
            />
          );
        })}
        {userVariables.map((def) => (
          <VariableStart
            key={def.id}
            name={def.name}
            type={def.type}
            options={def.options ?? []}
            sceneValue={def.initial}
            value={take.initial.variables[def.id]}
            onChange={(value, g) => {
              const variables = { ...take.initial.variables };
              if (value === undefined) delete variables[def.id];
              else variables[def.id] = value;
              setInitial({ ...take.initial, variables }, g);
            }}
          />
        ))}
      </div>
      <div class="sim-take-actions">
        <button type="button" class="sim-button" onClick={useCurrent} title={t.takes.useCurrentTip(clockTime(Math.floor(rehearsal.sceneNow() / 100_000) * 100_000))}>
          {t.takes.useCurrent}
        </button>
        <button type="button" class="sim-button" onClick={copy}>
          {t.takes.duplicate}
        </button>
        <button type="button" class="sim-button" onClick={trash}>
          {t.takes.trash}
        </button>
      </div>
      <Recording ctx={ctx} scene={scene} take={take} />
    </section>
  );
}

const valueWords = (x: Value): string => (typeof x === 'boolean' ? (x ? t.yes : t.no) : String(x));

/** The value a variable starts the take with: the scene's, or one of its own. */
function VariableStart(props: { name: string; type: 'boolean' | 'number' | 'text' | 'option'; options: readonly string[]; sceneValue: Value; value: Value | undefined; onChange: (v: Value | undefined, gesture?: string) => void }) {
  const { name, type, options, sceneValue, value, onChange } = props;
  const sceneChoice = ['', t.takes.sceneValue(valueWords(sceneValue))] as const;
  if (type === 'boolean') {
    return <Select label={name} value={value === undefined ? '' : String(value)} options={[sceneChoice, ['true', t.yes], ['false', t.no]]} onChange={(v) => onChange(v === '' ? undefined : v === 'true')} />;
  }
  if (type === 'option') {
    return <Select label={name} value={value === undefined ? '' : String(value)} options={[sceneChoice, ...options.map((o) => [o, o] as const)]} onChange={(v) => onChange(v === '' ? undefined : v)} />;
  }
  return (
    <TextInput
      label={name}
      mono={type === 'number'}
      value={value === undefined ? '' : String(value)}
      {...(value === undefined ? { hint: t.takes.sceneValue(valueWords(sceneValue)) } : {})}
      commit={(text, g) => {
        if (text === '') {
          onChange(undefined, g);
          return true;
        }
        if (type === 'number') {
          const n = Number(text.replace(',', '.'));
          if (!Number.isFinite(n)) return false;
          onChange(n, g);
          return true;
        }
        onChange(text, g);
        return true;
      }}
    />
  );
}

function Recording({ ctx, scene, take }: { ctx: EditorContext; scene: Scene; take: Take }) {
  const { store, rehearsal } = ctx;
  const project = store.project.value;
  const recorded = rehearsal.recorded.value;
  const recording = rehearsal.attempt.value;
  const replaying = rehearsal.replaying.value;
  const [rows, setRows] = useState<AttemptRow[] | null>(null);
  const [failed, setFailed] = useState<number | null>(null);
  const flowVersion = store.previewVersion.value;
  useEffect(() => {
    let gone = false;
    void readAttempts(store.project.peek(), scene, take).then((r) => !gone && setRows(r));
    return () => {
      gone = true;
    };
  }, [take.id, recorded, flowVersion, recording?.run]);
  const deviceName = (id: string) => project.devices.find((d) => d.id === id)?.name ?? id;
  const dateTime = new Intl.DateTimeFormat(t.locale, { dateStyle: 'short', timeStyle: 'short' });

  return (
    <div class="sim-take-log">
      <h3 class="sim-take-sub">{t.takes.log}</h3>
      <label class="sim-check">
        <input type="checkbox" checked={scene.recordInputs} onChange={(e) => store.apply(update(store.project.peek(), { kind: 'scene', sceneId: scene.id }, { recordInputs: (e.target as HTMLInputElement).checked }))} />
        <span title={t.takes.recordTip}>{t.takes.record}</span>
      </label>
      {rows !== null && rows.length === 0 && <p class="sim-hint">{t.takes.noAttempts}</p>}
      {rows && rows.length > 0 && (
        <ul class="sim-attempts" role="list">
          {rows.map((r) => {
            const live = recording?.takeId === take.id && recording.run === r.run;
            const playing = replaying?.takeId === take.id && replaying.run === r.run;
            return (
              <li key={r.run} class="sim-attempt">
                <div class="sim-attempt-head">
                  <b>{t.takes.attempt(r.run)}</b>
                  {r.source !== 'unknown' && <span class="sim-chip">{r.source === 'editor' ? t.takes.fromEditor : t.takes.fromDevice}</span>}
                  {live && <span class="sim-tl-rec">{t.takes.live}</span>}
                  <span class="sim-tl-dim">{dateTime.format(r.modifiedMs)}</span>
                </div>
                <div class="sim-attempt-facts sim-tl-dim">
                  {t.takes.facts(r.entries, r.logs.length, formatBytes(r.logs.reduce((n, l) => n + l.bytes, 0)))}
                </div>
                {r.flowChanged && <p class="sim-hint sim-bad">{t.takes.flowChanged}</p>}
                {failed === r.run && <p class="sim-hint sim-bad">{t.takes.cannotReplay}</p>}
                <div class="sim-take-actions">
                  <button
                    type="button"
                    class="sim-button"
                    // With real devices in the simulation the previews show them: nothing to play back over.
                    disabled={live || ctx.live.live.value.size > 0}
                    aria-pressed={playing}
                    onClick={() => {
                      setFailed(null);
                      void rehearsal.replay(take.id, r.run).then((ok) => !ok && setFailed(r.run));
                    }}
                  >
                    {t.takes.replay}
                  </button>
                  {r.logs.map((l) => (
                    <button key={l.deviceId} type="button" class="sim-button" disabled={live} onClick={() => void download(store.project.peek(), scene, take, r.run, l.deviceId, deviceName(l.deviceId))}>
                      {t.takes.download(deviceName(l.deviceId))}
                    </button>
                  ))}
                  <button
                    type="button"
                    class="sim-button"
                    disabled={live}
                    aria-disabled={canDrawElements() ? undefined : 'true'}
                    title={canDrawElements() ? t.takes.exportVideoTip : t.ex.video.chromeOnly}
                    onClick={() => canDrawElements() && (exportRequest.value = { kind: 'video', video: { takeId: take.id, run: r.run } })}
                  >
                    {t.takes.exportVideo}
                  </button>
                </div>
                {live ? (
                  <p class="sim-why">{t.takes.liveWhy}</p>
                ) : (
                  <>
                    {ctx.live.live.value.size > 0 && <p class="sim-why">{t.takes.replayWithDevices}</p>}
                    {!canDrawElements() && <p class="sim-why">{t.ex.video.chromeOnly}</p>}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
