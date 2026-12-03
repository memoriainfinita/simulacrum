// SPDX-License-Identifier: GPL-3.0-or-later
// The Inspector of what is selected: a screen of the flow (name, kind, start
// screen, duplicate, delete to the trash, its rules), a rule, or, with nothing
// selected, the device whose flow is open and its rules (board AU).
import { useRef, useState } from 'preact/hooks';
import { systemVariableDefs, update, usages, type Notice, type Participant, type Screen } from '@simulacrum/core';
import { t } from '../i18n.ts';
import { ElementInspector } from './ElementInspector.tsx';
import { CommandInspector, MediaInspector, MessageInspector, SystemVariableInspector, VariableInspector } from './DataInspector.tsx';
import { mapModel } from './mapModel.ts';
import { duplicateScreen, trashScreen } from './MapPanel.tsx';
import type { EditorContext } from './panels.tsx';
import { DeviceRules, RuleInspector, ScreenRules } from './RuleInspector.tsx';
import { DeviceSettings, SceneInspector } from './SceneInspector.tsx';
import { ComponentInspector } from './ComponentInspector.tsx';
import { SystemInspector } from './SystemInspector.tsx';
import { entryOf } from './systemModel.ts';
import type { EditorStore, Selection } from './store.ts';
import { namesFor, type Names } from './words.ts';

let sessions = 0;

export function InspectorPanel({ ctx }: { ctx: EditorContext }) {
  const { store } = ctx;
  const participant = store.participant.value;
  const selection = store.selection.value;
  if (selection?.kind === 'scene') {
    return (
      <div class="sim-inspector">
        {store.notice.value && <EditNotice store={store} />}
        <SceneInspector ctx={ctx} />
      </div>
    );
  }
  const data = selection ? dataInspector(ctx, selection) : null;
  if (data) {
    return (
      <div class="sim-inspector">
        {store.notice.value && <EditNotice store={store} />}
        {data}
      </div>
    );
  }
  if (!participant) return <p class="sim-empty">{t.inspectorEmpty}</p>;
  const names = namesFor(store.project.value, store.scene.value, participant, t.systemNames, t);
  const screen = selection?.kind === 'screen' ? participant.screens.find((s) => s.id === selection.screenId) : undefined;
  return (
    <div class="sim-inspector">
      {store.notice.value && <EditNotice store={store} />}
      {screen ? <ScreenInspector key={screen.id} ctx={ctx} participant={participant} screen={screen} names={names} /> : <DeviceInspector ctx={ctx} participant={participant} names={names} />}
    </div>
  );
}

/** A medium, a variable, a message or a command, when one is selected and still there. */
function dataInspector(ctx: EditorContext, selection: NonNullable<Selection>) {
  const scene = ctx.store.scene.value;
  switch (selection.kind) {
    case 'media': {
      const media = ctx.store.project.value.media.find((m) => m.id === selection.mediaId);
      return media ? <MediaInspector key={media.id} ctx={ctx} media={media} /> : null;
    }
    case 'variable': {
      const def = scene.variables.find((v) => v.id === selection.id);
      if (def) return <VariableInspector key={def.id} ctx={ctx} def={def} />;
      const system = systemVariableDefs(scene.fiction).find((v) => v.id === selection.id);
      return system ? <SystemVariableInspector key={system.id} ctx={ctx} def={system} /> : null;
    }
    case 'message':
      return <MessageInspector key={selection.id} ctx={ctx} id={selection.id} />;
    case 'command':
      return <CommandInspector key={selection.id} ctx={ctx} id={selection.id} />;
    case 'element':
      return <ElementInspector key={selection.elementId} ctx={ctx} screenId={selection.screenId} elementId={selection.elementId} />;
    case 'rule':
      return <RuleInspector key={selection.ruleId} ctx={ctx} ruleId={selection.ruleId} actionPath={selection.actionPath} />;
    case 'system': {
      const entry = entryOf(ctx.store.project.value, selection.id);
      if (!entry) return null;
      // A component of the pack (board V), in the state the panel shows.
      if (selection.component) {
        return <ComponentInspector key={`${entry.key}:${selection.component}`} ctx={ctx} entry={entry} componentId={selection.component} partId={selection.partId ?? null} state={selection.state ?? 'rest'} />;
      }
      return <SystemInspector key={entry.key} ctx={ctx} entry={entry} />;
    }
    default:
      return null;
  }
}

function noticeText(n: Notice): string {
  switch (n.code) {
    case 'startScreenInUse':
      return t.noticeStartScreen;
    case 'nameTaken':
      return t.noticeNameTaken(String(n.params['name'] ?? ''));
    case 'messageToSelf':
      return t.noticeMessageToSelf;
    case 'lastOption':
      return t.noticeLastOption;
    case 'ruleLevelRefused':
      return t.noticeRuleLevel;
    case 'lastScene':
      return t.sc.deleteLast;
    case 'alreadyInScene':
      return t.sc.alreadyInScene;
    case 'packNotEditable':
      return t.noticePackNotEditable;
    case 'unsafeValue':
      return t.noticeUnsafeValue;
    default:
      return t.noticeRefused;
  }
}

function EditNotice({ store }: { store: EditorStore }) {
  const n = store.notice.value!;
  return (
    <div role="alert" class="sim-notice sim-inspector-notice">
      <span>{noticeText(n)}</span>
      <button type="button" class="sim-link" aria-label={t.dismiss} onClick={() => store.dismissNotice()}>
        ×
      </button>
    </div>
  );
}

function ScreenInspector({ ctx, participant, screen, names }: { ctx: EditorContext; participant: Participant; screen: Screen; names: Names }) {
  const { store } = ctx;
  const ref = { kind: 'screen' as const, sceneId: store.scene.value.id, deviceId: participant.deviceId, screenId: screen.id };
  const isStart = participant.startScreenId === screen.id;
  const overlay = screen.kind === 'overlay';
  // Typing a name is one step of the history while the field keeps the focus.
  const nameGesture = useRef<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  // Rules of other screens or of the device that lead here (one rule may go here more than once).
  const used = [...new Set(usages(store.project.value, { kind: 'screen', sceneId: ref.sceneId, deviceId: ref.deviceId, id: screen.id }).filter((u) => u.ruleId !== undefined && u.screenId !== screen.id).map((u) => u.ruleId))];
  const rename = (value: string) => {
    setDraft(value);
    if (value.trim() === '') return;
    store.apply(update(store.project.peek(), ref, { name: value }), nameGesture.current ?? undefined, { code: 'rename', params: { name: value } });
  };
  const trash = () => {
    const ok = trashScreen(store, screen.id);
    setConfirming(false);
    if (ok) store.select(null);
  };
  return (
    <form class="sim-inspector-form" aria-label={`${t.screenHeading}: ${screen.name}`} onSubmit={(e) => e.preventDefault()}>
      <h2 class="sim-inspector-heading">{t.screenHeading}</h2>
      <label class="sim-field">
        <span>{t.name}</span>
        <input
          value={draft ?? screen.name}
          onFocus={() => (nameGesture.current = `name-${++sessions}`)}
          onBlur={() => {
            nameGesture.current = null;
            setDraft(null);
          }}
          onInput={(e) => rename((e.target as HTMLInputElement).value)}
          aria-invalid={draft !== null && draft.trim() === ''}
        />
      </label>
      <fieldset class="sim-field">
        <legend>{t.kind}</legend>
        <label class="sim-check">
          <input type="radio" name="sim-screen-kind" checked={!overlay} onChange={() => store.apply(update(store.project.peek(), ref, { kind: 'normal' }))} />
          {t.kindNormal}
        </label>
        <label class="sim-check" title={isStart ? t.startNotOverlay : t.kindOverlayHint}>
          <input type="radio" name="sim-screen-kind" checked={overlay} disabled={isStart} aria-describedby={isStart ? 'sim-start-not-overlay' : undefined} onChange={() => store.apply(update(store.project.peek(), ref, { kind: 'overlay' }))} />
          {t.kindOverlay}
        </label>
        {isStart && (
          <p id="sim-start-not-overlay" class="sim-hint">
            {t.startNotOverlay}
          </p>
        )}
      </fieldset>
      <label class="sim-check" title={overlay ? t.overlayNotStart : undefined}>
        <input
          type="checkbox"
          checked={isStart}
          disabled={isStart || overlay}
          aria-describedby={overlay ? 'sim-overlay-not-start' : undefined}
          onChange={() =>
            store.apply(update(store.project.peek(), { kind: 'participant', sceneId: ref.sceneId, deviceId: ref.deviceId }, { startScreenId: screen.id }), undefined, { code: 'start', params: { name: screen.name } })
          }
        />
        {t.startScreen}
      </label>
      {overlay && (
        <p id="sim-overlay-not-start" class="sim-hint">
          {t.overlayNotStart}
        </p>
      )}
      <div class="sim-inspector-actions">
        <button type="button" class="sim-button" onClick={() => duplicateScreen(store, screen.id)}>
          {t.duplicate}
        </button>
        <button type="button" class="sim-button" aria-expanded={confirming} aria-describedby={isStart ? 'sim-delete-start' : undefined} onClick={() => (used.length > 0 && !isStart ? setConfirming(!confirming) : trash())}>
          {t.delete}
        </button>
      </div>
      {isStart && (
        <p id="sim-delete-start" class="sim-hint">
          {t.deleteStart}
        </p>
      )}
      {confirming && (
        <div role="alertdialog" aria-label={t.delete} class="sim-confirm">
          <p>{t.deleteUsed(used.length)}</p>
          <div class="sim-inspector-actions">
            <button type="button" class="sim-button sim-danger" onClick={trash} ref={(b) => b?.focus()}>
              {t.deleteConfirm}
            </button>
            <button type="button" class="sim-button" onClick={() => setConfirming(false)}>
              {t.cancel}
            </button>
          </div>
        </div>
      )}
      <ScreenRules ctx={ctx} screen={screen} names={names} />
    </form>
  );
}

function DeviceInspector({ ctx, participant, names }: { ctx: EditorContext; participant: Participant; names: Names }) {
  const { store } = ctx;
  const device = store.project.value.devices.find((d) => d.id === participant.deviceId);
  if (!device) return null;
  const model = mapModel(store.project.value, store.scene.value, participant, t);
  return (
    <div class="sim-inspector-form" aria-label={`${t.deviceHeading}: ${device.name}`}>
      <button type="button" class="sim-link sim-crumb" onClick={() => store.select({ kind: 'scene' })}>
        {t.sc.sceneLink(store.scene.value.name)}
      </button>
      <h2 class="sim-inspector-heading">{t.deviceHeading}</h2>
      <p class="sim-inspector-title">{device.name}</p>
      <p class="sim-hint">
        {t.deviceSize(device.profile.width, device.profile.height)} · {t.screensCount(participant.screens.length)}
      </p>
      <DeviceSettings key={device.id} ctx={ctx} participant={participant} device={device} />
      <DeviceRules ctx={ctx} participant={participant} names={names} unmapped={new Set(model.deviceBadges.map((b) => b.ruleId))} />
    </div>
  );
}
