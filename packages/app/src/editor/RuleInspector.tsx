// SPDX-License-Identifier: GPL-3.0-or-later
// Rules in the shared Inspector (boards AD and AU): the lists of a screen and
// of the device, with "+ Regla" and their order, and the detail of one rule:
// where it lives, its event, its condition and its actions, with what the
// core says about it. Each change is one step of the history; typing is one
// step while the field keeps the focus.
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  conversationRules,
  create,
  duplicate,
  move,
  moveRule,
  remove,
  ruleKey,
  ruleNotices,
  INFO_NOTICES,
  systemVariableDefs,
  update,
  type Action,
  type ActionPath,
  type Condition,
  type EditLabel,
  type Element,
  type Notice,
  type Parent,
  type Participant,
  type Project,
  type Rule,
  type RuleEvent,
  type RuleRef,
  type Screen,
  type TextSegment,
  type VariableDef,
} from '@simulacrum/core';
import { t } from '../i18n.ts';
import type { EditorContext } from './panels.tsx';
import { Picker, type PickerItem } from './Picker.tsx';
import {
  actionChoices,
  defaultAction,
  defaultCondition,
  defaultEvent,
  eventChoices,
  findRule,
  listAt,
  messagesFrom,
  messagesTo,
  moved,
  ON_ELEMENT,
  opsFor,
  parseClock,
  parsePattern,
  patternText,
  placesFor,
  placesInFlow,
  replaceAction,
  replaceList,
  samePlace,
  segmentsToText,
  textToSegments,
  valueFor,
  type ActionType,
  type EventType,
  type ListPath,
  type Place,
  type RuleContext,
} from './ruleModel.ts';
import type { EditorStore } from './store.ts';
import { clockTime, describeEvent, describeRule, elementName, namesFor, type Names } from './words.ts';

let gestures = 0;

/** The flow being edited, or null with no device open. */
export function ruleContext(store: EditorStore): RuleContext | null {
  const participant = store.participant.value;
  const device = store.project.value.devices.find((d) => d.id === participant?.deviceId);
  if (!participant || !device) return null;
  return { project: store.project.value, scene: store.scene.value, participant, device };
}

function parentOf(sceneId: string, deviceId: string, place: Place): Parent {
  if (place.screenId !== undefined && place.elementId !== undefined) return { kind: 'element', sceneId, deviceId, screenId: place.screenId, elementId: place.elementId };
  if (place.screenId !== undefined) return { kind: 'screen', sceneId, deviceId, screenId: place.screenId };
  return { kind: 'participant', sceneId, deviceId };
}

/** A place in words: the device, a screen, or an element of a screen. */
export function placeText(place: Place, participant: Participant): string {
  const screen = participant.screens.find((s) => s.id === place.screenId);
  if (!screen) return t.placeDevice;
  const element = screen.elements.find((e) => e.id === place.elementId);
  return element ? t.placeElement(elementName(element, t), screen.name) : t.placeScreen(screen.name);
}

// ---------------------------------------------------------------- choosing an event, a place, an action

const eventItems = (rc: RuleContext, place: Place | { screen: Screen }): PickerItem[] =>
  eventChoices(rc, place).map((c) => ({ id: c.id, label: t.eventNames[c.id] ?? c.id, group: t.eventGroups[c.group] ?? c.group, ...(c.disabled ? { unavailable: t.unavailable[c.disabled] } : {}) }));

const actionItems = (rc: RuleContext): PickerItem[] =>
  actionChoices(rc).map((c) => ({ id: c.id, label: t.actionNames[c.id] ?? c.id, group: t.actionGroups[c.group] ?? c.group, ...(c.disabled ? { unavailable: t.unavailable[c.disabled] } : {}) }));

/**
 * The event of a new rule and then, for something touched, clicked or typed
 * on a screen, where (the screen or one of its elements). `at`: a place
 * already chosen, or the screen the rule starts from.
 */
export function NewRuleFlow({ rc, at, onDone, onClose }: { rc: RuleContext; at: Place | { screen: Screen }; onDone: (event: RuleEvent, place: Place) => void; onClose: () => void }) {
  const [choosing, setChoosing] = useState<{ event: RuleEvent; places: Place[] } | null>(null);
  if (choosing) {
    return (
      <Picker
        key="place"
        title={t.pickPlace}
        search={false}
        items={choosing.places.map((p) => ({ id: `${p.screenId ?? ''}/${p.elementId ?? ''}`, label: placeText(p, rc.participant) }))}
        onClose={onClose}
        onPick={(id) => onDone(choosing.event, choosing.places.find((p) => `${p.screenId ?? ''}/${p.elementId ?? ''}` === id)!)}
      />
    );
  }
  return (
    <Picker
      key="event"
      title={t.pickEvent}
      items={eventItems(rc, at)}
      onClose={onClose}
      onPick={(id) => {
        const event = defaultEvent(id as EventType, rc);
        if (!event) return;
        if (!('screen' in at)) return onDone(event, at);
        const places = placesFor(event.type, at.screen);
        if (ON_ELEMENT.includes(event.type) && places.length > 1) setChoosing({ event, places });
        else onDone(event, places[0] ?? { screenId: at.screen.id });
      }}
    />
  );
}

/** Creates the rule, with no actions yet, and opens it in the Inspector. */
export function addRule(store: EditorStore, event: RuleEvent, place: Place): void {
  const id = store.ids.next();
  const label: EditLabel = { code: 'addRule', params: { event: event.type } };
  const ok = store.apply(create(store.project.peek(), parentOf(store.scene.peek().id, store.deviceId.peek(), place), 'rule', { id, event, actions: [] }), undefined, label);
  if (ok) store.select({ kind: 'rule', ruleId: id });
}

// ---------------------------------------------------------------- the lists of a screen and of the device

interface Listed {
  rule: Rule;
  ref: RuleRef;
}

/** The integrity check runs once per version of the project, not once per rule drawn. */
const noticeCache = new WeakMap<Project, Map<string, Notice[]>>();

function noticesOf(store: EditorStore, ruleId: string): Notice[] {
  const project = store.project.value;
  let all = noticeCache.get(project);
  if (!all) noticeCache.set(project, (all = ruleNotices(project)));
  return all.get(ruleKey(store.scene.value.id, store.deviceId.value, ruleId)) ?? [];
}

/** One list of rules that share a place: open one, add one, change their order. */
function RuleList({ ctx, heading, items, names, add, unmapped }: { ctx: EditorContext; heading: string; items: Listed[]; names: Names; add?: Place | { screen: Screen }; unmapped?: Set<string> }) {
  const { store } = ctx;
  const [adding, setAdding] = useState(false);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const rc = ruleContext(store);
  const reorder = (index: number, to: number) => {
    const item = items[index];
    if (!item || to === index || to < 0 || to >= items.length) return;
    store.apply(move(store.project.peek(), item.ref, to), undefined, { code: 'move', params: { kind: 'rule', name: item.rule.name ?? '' } });
    // The rule keeps the focus in its new place.
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-rule="${item.rule.id}"] .sim-rule-open`)?.focus());
  };
  const indexAt = (y: number): number => {
    const rows = [...(list.current?.children ?? [])] as HTMLElement[];
    const i = rows.findIndex((r) => y < r.getBoundingClientRect().top + r.offsetHeight / 2);
    return i === -1 ? rows.length - 1 : i;
  };
  return (
    <section class="sim-rules" aria-label={heading}>
      <h3>{heading}</h3>
      {items.length === 0 ? (
        <p class="sim-hint">{t.noRules}</p>
      ) : (
        <ol ref={list} aria-describedby={items.length > 1 ? 'sim-reorder-hint' : undefined}>
          {items.map(({ rule, ref }, index) => {
            const r = describeRule(rule, t, names);
            const warnings = noticesOf(store, rule.id).filter((n) => !INFO_NOTICES.includes(n.code)).length;
            return (
              <li
                key={rule.id}
                class="sim-rule sim-rule-row"
                data-rule={rule.id}
                data-unmapped={unmapped?.has(rule.id) || undefined}
                data-drop={drag && drag.to === index && drag.from !== index ? (drag.from < index ? 'after' : 'before') : undefined}
              >
                {items.length > 1 && (
                  <span
                    class="sim-rule-drag"
                    aria-hidden="true"
                    title={t.dragRule}
                    onPointerDown={(e) => {
                      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                      setDrag({ from: index, to: index });
                    }}
                    onPointerMove={(e) => drag && setDrag({ from: drag.from, to: indexAt(e.clientY) })}
                    onPointerUp={() => {
                      if (drag) reorder(drag.from, drag.to);
                      setDrag(null);
                    }}
                    onPointerCancel={() => setDrag(null)}
                  >
                    ⋮⋮
                  </span>
                )}
                <button
                  type="button"
                  class="sim-rule-open"
                  onClick={() => store.select({ kind: 'rule', ruleId: rule.id })}
                  onKeyDown={(e) => {
                    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
                    e.preventDefault();
                    reorder(index, index + (e.key === 'ArrowUp' ? -1 : 1));
                  }}
                >
                  <span class="sim-rule-when">
                    {rule.name ? `${rule.name} · ` : ''}
                    {r.when}
                  </span>
                  {r.condition && <span class="sim-hint">{`${t.condition} ${r.condition}`}</span>}
                  <span class="sim-hint">{r.actions.length === 0 ? t.noActions : r.actions.filter((a) => a.depth === 0).map((a) => a.text).join(' · ')}</span>
                  {warnings > 0 && <span class="sim-rule-warn">{t.ruleNoticeCount(warnings)}</span>}
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {items.length > 1 && (
        <p id="sim-reorder-hint" class="sim-hint">
          {t.reorderHint}
        </p>
      )}
      {add && rc && (
        <div class="sim-inspector-actions">
          <button type="button" class="sim-button" onClick={() => setAdding(true)}>
            {t.addRule}
          </button>
        </div>
      )}
      {adding && add && rc && (
        <NewRuleFlow
          rc={rc}
          at={add}
          onClose={() => setAdding(false)}
          onDone={(event, place) => {
            setAdding(false);
            addRule(store, event, place);
          }}
        />
      )}
    </section>
  );
}

/** The rules of one element, in its Inspector (board G). */
export function ElementRules({ ctx, screen, element, names }: { ctx: EditorContext; screen: Screen; element: Element; names: Names }) {
  const sceneId = ctx.store.scene.value.id;
  const deviceId = ctx.store.deviceId.value;
  return (
    <RuleList
      ctx={ctx}
      heading={t.se.rules}
      items={element.rules.map((rule) => ({ rule, ref: { kind: 'rule' as const, sceneId, deviceId, screenId: screen.id, elementId: element.id, ruleId: rule.id } }))}
      names={names}
      add={{ screenId: screen.id, elementId: element.id }}
    />
  );
}

/** The rules of a screen: its own, each element's, and the ones a conversation writes. */
export function ScreenRules({ ctx, screen, names }: { ctx: EditorContext; screen: Screen; names: Names }) {
  const sceneId = ctx.store.scene.value.id;
  const deviceId = ctx.store.deviceId.value;
  const own = screen.rules.map((rule) => ({ rule, ref: { kind: 'rule' as const, sceneId, deviceId, screenId: screen.id, ruleId: rule.id } }));
  const conversations = screen.elements.filter((e): e is Extract<Element, { type: 'conversation' }> => e.type === 'conversation');
  return (
    <>
      <RuleList ctx={ctx} heading={t.screenRules} items={own} names={names} add={{ screen }} />
      {screen.elements
        .filter((e) => e.rules.length > 0)
        .map((e) => (
          <RuleList
            key={e.id}
            ctx={ctx}
            heading={`${t.elementRules}: ${elementName(e, t)}`}
            items={e.rules.map((rule) => ({ rule, ref: { kind: 'rule' as const, sceneId, deviceId, screenId: screen.id, elementId: e.id, ruleId: rule.id } }))}
            names={names}
            add={{ screenId: screen.id, elementId: e.id }}
          />
        ))}
      {conversations.some((c) => c.items.length > 0) && (
        <section class="sim-rules" aria-label={t.fromConversation}>
          <h3>
            {t.fromConversation} <span class="sim-hint">· {t.conversationEdit}</span>
          </h3>
          <ol>
            {conversations.flatMap((c) =>
              conversationRules(c).map((r, i) => (
                <li key={r.id} class="sim-rule" data-rule={r.id}>
                  <p>{t.conversationItem(c.contact, i + 1)}</p>
                  <p class="sim-hint">
                    {r.trigger.kind === 'screenTime'
                      ? t.conversationTrigger.screenTime(clockTime(r.trigger.atUs))
                      : r.trigger.kind === 'afterPrevious'
                        ? t.conversationTrigger.afterPrevious(clockTime(r.trigger.delayUs))
                        : r.trigger.kind === 'message'
                          ? t.conversationTrigger.message(names.message(r.trigger.messageId))
                          : t.conversationTrigger.textSent()}
                  </p>
                </li>
              )),
            )}
          </ol>
        </section>
      )}
    </>
  );
}

export function DeviceRules({ ctx, participant, names, unmapped }: { ctx: EditorContext; participant: Participant; names: Names; unmapped: Set<string> }) {
  const sceneId = ctx.store.scene.value.id;
  const items = participant.rules.map((rule) => ({ rule, ref: { kind: 'rule' as const, sceneId, deviceId: participant.deviceId, ruleId: rule.id } }));
  return <RuleList ctx={ctx} heading={t.deviceRules} items={items} names={names} add={{}} unmapped={unmapped} />;
}

// ---------------------------------------------------------------- small fields

/** Typing is one step while the field keeps the focus; `commit` returns false when the text is not valid yet. */
export function TextInput({ label, value, commit, mono, hint, invalidHint, multiline, tip }: { label: string; value: string; commit: (text: string, gesture: string | undefined) => boolean; mono?: boolean; hint?: string; invalidHint?: string; multiline?: boolean; tip?: string }) {
  const gesture = useRef<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const id = useRef(`sim-ti-${++gestures}`).current;
  const field = {
    class: mono ? 'sim-mono' : undefined,
    value: draft ?? value,
    'aria-invalid': bad,
    'aria-describedby': bad && invalidHint ? `${id}-bad` : hint ? `${id}-hint` : undefined,
    onFocus: () => (gesture.current = `rule-${++gestures}`),
    onBlur: () => {
      gesture.current = null;
      setDraft(null);
      setBad(false);
    },
    onInput: (e: Event) => {
      const v = (e.target as HTMLInputElement | HTMLTextAreaElement).value;
      setDraft(v);
      setBad(!commit(v, gesture.current ?? undefined));
    },
  };
  return (
    <label class="sim-field" title={tip}>
      <span>{label}</span>
      {multiline ? <textarea rows={3} {...field} /> : <input type="text" {...field} />}
      {hint && !bad && (
        <span id={`${id}-hint`} class="sim-hint">
          {hint}
        </span>
      )}
      {bad && invalidHint && (
        <span id={`${id}-bad`} class="sim-hint sim-bad">
          {invalidHint}
        </span>
      )}
    </label>
  );
}

export function Select({ label, value, options, onChange }: { label: string; value: string; options: readonly (readonly [string, string])[]; onChange: (value: string) => void }) {
  return (
    <label class="sim-field">
      <span>{label}</span>
      <select aria-label={label} value={value} onChange={(e) => onChange((e.target as HTMLSelectElement).value)}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A value of a variable's type: yes or no, one of its options, a number or a text. */
export function ValueInput({ def, value, onChange }: { def: VariableDef | undefined; value: boolean | number | string; onChange: (v: boolean | number | string, gesture: string | undefined) => void }) {
  if (def?.type === 'boolean') {
    return <Select label={t.value} value={value === true ? 'yes' : 'no'} options={[['yes', t.yes], ['no', t.no]]} onChange={(v) => onChange(v === 'yes', undefined)} />;
  }
  if (def?.type === 'option') {
    const options = def.options ?? [];
    const list = options.includes(String(value)) ? options : [String(value), ...options];
    return <Select label={t.value} value={String(value)} options={list.map((o) => [o, o] as const)} onChange={(v) => onChange(v, undefined)} />;
  }
  if (def?.type === 'number') {
    return (
      <TextInput
        label={t.value}
        mono
        value={String(value)}
        commit={(text, g) => {
          const n = Number(text.replace(',', '.'));
          if (text.trim() === '' || !Number.isFinite(n)) return false;
          onChange(n, g);
          return true;
        }}
      />
    );
  }
  return (
    <TextInput
      label={t.value}
      value={String(value)}
      commit={(text, g) => {
        onChange(text, g);
        return true;
      }}
    />
  );
}

// ---------------------------------------------------------------- event

const comboText = (c: Extract<RuleEvent, { type: 'key' }>['combo']): string => [c.ctrl && 'Ctrl', c.alt && 'Alt', c.shift && 'Shift', c.meta && 'Meta', c.key === ' ' ? 'Space' : c.key].filter(Boolean).join('+');

function KeyCapture({ combo, onChange }: { combo: Extract<RuleEvent, { type: 'key' }>['combo']; onChange: (c: Extract<RuleEvent, { type: 'key' }>['combo']) => void }) {
  const [listening, setListening] = useState(false);
  return (
    <div class="sim-field">
      <span>{t.keyCombo}</span>
      <button
        type="button"
        class="sim-button sim-mono"
        aria-pressed={listening}
        aria-describedby={listening ? 'sim-key-hint' : undefined}
        onClick={() => setListening(!listening)}
        onBlur={() => setListening(false)}
        onKeyDown={(e) => {
          if (!listening) return;
          if (['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock'].includes(e.key)) return;
          e.preventDefault();
          e.stopPropagation();
          setListening(false);
          if (e.key === 'Escape') return;
          onChange({ key: e.key, code: e.code, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey });
        }}
      >
        {listening ? t.keyCapture : comboText(combo)}
      </button>
      {listening ? (
        <span id="sim-key-hint" class="sim-hint">
          {t.keyCaptureHint}
        </span>
      ) : (
        combo.code && <span class="sim-hint">{t.keyPhysical(combo.code)}</span>
      )}
    </div>
  );
}

function EventFields({ event, rc, names, onChange }: { event: RuleEvent; rc: RuleContext; names: Names; onChange: (e: RuleEvent, gesture?: string) => void }) {
  const vars = [...rc.scene.variables, ...systemVariableDefs(rc.scene.fiction)];
  switch (event.type) {
    case 'swipe':
      return <Select label={t.direction} value={event.direction} options={(['up', 'down', 'left', 'right'] as const).map((d) => [d, t.directions[d]!] as const)} onChange={(v) => onChange({ ...event, direction: v as typeof event.direction })} />;
    case 'wheel':
      return <Select label={t.direction} value={event.direction} options={(['up', 'down'] as const).map((d) => [d, t.directions[d]!] as const)} onChange={(v) => onChange({ ...event, direction: v as typeof event.direction })} />;
    case 'key':
      return <KeyCapture combo={event.combo} onChange={(combo) => onChange({ ...event, combo })} />;
    case 'sceneTime':
    case 'screenTime':
      return (
        <TextInput
          label={t.instant}
          mono
          value={clockTime(event.atUs)}
          invalidHint={t.badTime}
          commit={(text, g) => {
            const us = parseClock(text);
            if (us === null) return false;
            onChange({ ...event, atUs: us }, g);
            return true;
          }}
        />
      );
    case 'remoteCommand':
      return <Select label={t.command} value={event.commandId} options={withCurrent(event.commandId, rc.scene.commands.map((c) => [c.id, c.name] as const), names.command)} onChange={(v) => onChange({ ...event, commandId: v })} />;
    case 'variableChanged':
      return <Select label={t.variable} value={event.variableId} options={withCurrent(event.variableId, vars.map((v) => [v.id, names.variable(v.id)] as const), names.variable)} onChange={(v) => onChange({ ...event, variableId: v })} />;
    case 'messageReceived':
      return <Select label={t.message} value={event.messageId} options={withCurrent(event.messageId, messagesTo(rc.scene, rc.participant.deviceId).map((m) => [m.id, m.name] as const), names.message)} onChange={(v) => onChange({ ...event, messageId: v })} />;
    case 'mediaEnded':
      return (
        <Select
          label={t.medium}
          value={event.mediaId}
          options={withCurrent(event.mediaId, rc.project.media.filter((m) => m.kind === 'sound' || m.kind === 'video').map((m) => [m.id, m.name] as const), names.media)}
          onChange={(v) => onChange({ ...event, mediaId: v })}
        />
      );
    default:
      return null;
  }
}

/** The choices, with the current one first if it is not among them (gone, or of another kind): it stays visible to be fixed. */
function withCurrent(current: string, options: (readonly [string, string])[], name: (id: string) => string): (readonly [string, string])[] {
  return options.some(([id]) => id === current) ? options : [[current, name(current)] as const, ...options];
}

// ---------------------------------------------------------------- condition

export function ConditionEditor({ c, rc, names, onChange, onRemove, removeLabel }: { c: Condition; rc: RuleContext; names: Names; onChange: (c: Condition, gesture?: string) => void; onRemove?: () => void; removeLabel?: string }) {
  const vars = [...rc.scene.variables, ...systemVariableDefs(rc.scene.fiction)];
  const kinds = (['compare', 'onScreen', 'all', 'any'] as const).filter((k) => k !== 'compare' || vars.length > 0 || c.type === 'compare');
  const setKind = (k: Condition['type']) => {
    if (k === c.type) return;
    if (k === 'compare') {
      const d = defaultCondition(rc);
      if (d.type === 'compare') onChange(d);
    } else if (k === 'onScreen') onChange({ type: 'onScreen', screenId: rc.participant.screens[0]?.id ?? '' });
    else onChange(c.type === 'all' || c.type === 'any' ? { type: k, of: c.of } : { type: k, of: [c] });
  };
  return (
    <div class="sim-condition" data-kind={c.type}>
      <div class="sim-condition-head">
        <Select label={t.conditionKind} value={c.type} options={kinds.map((k) => [k, t.conditionKinds[k]!] as const)} onChange={(v) => setKind(v as Condition['type'])} />
        {onRemove && (
          <button type="button" class="sim-link" onClick={onRemove}>
            {removeLabel}
          </button>
        )}
      </div>
      {c.type === 'compare' && (
        <>
          <Select
            label={t.variable}
            value={c.variableId}
            options={withCurrent(c.variableId, vars.map((v) => [v.id, names.variable(v.id)] as const), names.variable)}
            onChange={(id) => {
              const def = vars.find((v) => v.id === id)!;
              onChange({ type: 'compare', variableId: id, op: opsFor(def).includes(c.op) ? c.op : 'eq', value: valueFor(def) });
            }}
          />
          <Select label={t.op} value={c.op} options={opsFor(vars.find((v) => v.id === c.variableId)).map((o) => [o, t.opNames[o]!] as const)} onChange={(op) => onChange({ ...c, op: op as typeof c.op })} />
          <ValueInput def={vars.find((v) => v.id === c.variableId)} value={c.value} onChange={(value, g) => onChange({ ...c, value }, g)} />
        </>
      )}
      {c.type === 'onScreen' && (
        <Select label={t.screen} value={c.screenId} options={withCurrent(c.screenId, rc.participant.screens.map((s) => [s.id, s.name] as const), names.screen)} onChange={(screenId) => onChange({ ...c, screenId })} />
      )}
      {(c.type === 'all' || c.type === 'any') && (
        <div class="sim-condition-list">
          {c.of.map((inner, i) => (
            <ConditionEditor
              key={i}
              c={inner}
              rc={rc}
              names={names}
              removeLabel={t.removeInner}
              onChange={(next, g) => onChange({ ...c, of: c.of.map((x, j) => (j === i ? next : x)) }, g)}
              onRemove={() => onChange({ ...c, of: c.of.filter((_, j) => j !== i) })}
            />
          ))}
          <div class="sim-inspector-actions">
            <button type="button" class="sim-button" onClick={() => onChange({ ...c, of: [...c.of, defaultCondition(rc)] })}>
              {t.addInnerCondition}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- actions

interface ActionsProps {
  rc: RuleContext;
  names: Names;
  /** All the rule's actions: every change gives the whole list back. */
  all: readonly Action[];
  /** The screen the rule is on, not offered first as a destination. */
  screenId: string | null;
  selected: ActionPath | undefined;
  commit: (actions: Action[], label: EditLabel, gesture?: string) => void;
}

const sameAction = (a: ActionPath | undefined, b: ActionPath): boolean => a !== undefined && a.length === b.length && a.every((x, i) => x === b[i]);

function ActionList({ path, heading, ...p }: ActionsProps & { path: ListPath; heading?: string }) {
  const [adding, setAdding] = useState(false);
  const list = listAt(p.all, path) ?? [];
  const label = (code: string, type?: string): EditLabel => ({ code, params: type ? { type } : {} });
  return (
    <div class="sim-actions" role="group" aria-label={heading ?? t.then}>
      {heading && <p class="sim-rule-key">{heading}</p>}
      {list.length === 0 && <p class="sim-hint">{t.noActions}</p>}
      <ol>
        {list.map((a, i) => {
          const at = [...path, i];
          return (
            <ActionItem
              key={i}
              {...p}
              action={a}
              path={at}
              first={i === 0}
              last={i === list.length - 1}
              onMove={(by) => p.commit(replaceList(p.all, path, moved(list, i, by)), label('ruleActions'))}
              onRemove={() => p.commit(replaceList(p.all, path, list.filter((_, j) => j !== i)), label('removeAction', a.type))}
            />
          );
        })}
      </ol>
      <div class="sim-inspector-actions">
        <button type="button" class="sim-button" onClick={() => setAdding(true)}>
          {t.addAction}
        </button>
      </div>
      {adding && (
        <Picker
          title={t.pickAction}
          items={actionItems(p.rc)}
          onClose={() => setAdding(false)}
          onPick={(id) => {
            const a = defaultAction(id as ActionType, p.rc, p.screenId);
            if (!a) return;
            setAdding(false);
            p.commit(replaceList(p.all, path, [...list, a]), label('addAction', a.type));
          }}
        />
      )}
    </div>
  );
}

function ActionItem({ action, path, first, last, onMove, onRemove, ...p }: ActionsProps & { action: Action; path: ActionPath; first: boolean; last: boolean; onMove: (by: number) => void; onRemove: () => void }) {
  const { rc, names } = p;
  const selected = sameAction(p.selected, path);
  const item = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) item.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  const set = (next: Action, gesture?: string) => p.commit(replaceAction(p.all, path, next), { code: 'ruleActions', params: {} }, gesture);
  const name = t.actionNames[action.type] ?? action.type;
  return (
    <li ref={item} class="sim-action" data-action={path.join('.')} data-selected={selected || undefined} aria-label={name}>
      <div class="sim-action-head">
        <span class="sim-action-name">{name}</span>
        <span class="sim-spacer" />
        <button type="button" class="sim-link" aria-label={`${t.moveUp}: ${name}`} disabled={first} onClick={() => onMove(-1)}>
          ↑
        </button>
        <button type="button" class="sim-link" aria-label={`${t.moveDown}: ${name}`} disabled={last} onClick={() => onMove(1)}>
          ↓
        </button>
        <button type="button" class="sim-link" aria-label={`${t.removeAction}: ${name}`} onClick={onRemove}>
          ×
        </button>
      </div>
      <ActionFields {...p} action={action} path={path} set={set} names={names} rc={rc} />
    </li>
  );
}

function ActionFields({ action, path, set, ...p }: ActionsProps & { action: Action; path: ActionPath; set: (a: Action, gesture?: string) => void }) {
  const { rc, names } = p;
  const vars = [...rc.scene.variables, ...systemVariableDefs(rc.scene.fiction)];
  const screens = rc.participant.screens.map((s) => [s.id, s.name] as const);
  switch (action.type) {
    case 'goTo': {
      const tr = action.transition;
      const setTransition = (kind: string) => {
        const { transition: _, ...rest } = action;
        if (kind === 'default') set(rest);
        else if (kind === 'none') set({ ...rest, transition: { type: 'none' } });
        else if (kind === 'fade') set({ ...rest, transition: { type: 'fade', durationUs: tr && tr.type !== 'none' ? tr.durationUs : 300_000 } });
        else set({ ...rest, transition: { type: 'slide', durationUs: tr && tr.type !== 'none' ? tr.durationUs : 300_000, direction: tr?.type === 'slide' ? tr.direction : 'left' } });
      };
      return (
        <>
          <Select label={t.screen} value={action.screenId} options={withCurrent(action.screenId, screens, names.screen)} onChange={(screenId) => set({ ...action, screenId })} />
          <Select label={t.transition} value={tr?.type ?? 'default'} options={(['default', 'none', 'fade', 'slide'] as const).map((k) => [k, t.transitions[k]!] as const)} onChange={setTransition} />
          {tr && tr.type !== 'none' && (
            <TextInput
              label={t.durationMs}
              mono
              value={String(Math.round(tr.durationUs / 1000))}
              commit={(text, g) => {
                const ms = Number(text);
                if (text.trim() === '' || !Number.isFinite(ms) || ms < 0) return false;
                set({ ...action, transition: { ...tr, durationUs: Math.round(ms * 1000) } }, g);
                return true;
              }}
            />
          )}
          {tr?.type === 'slide' && (
            <Select label={t.direction} value={tr.direction} options={(['up', 'down', 'left', 'right'] as const).map((d) => [d, t.directions[d]!] as const)} onChange={(d) => set({ ...action, transition: { ...tr, direction: d as typeof tr.direction } })} />
          )}
        </>
      );
    }
    case 'setVariable': {
      const def = vars.find((v) => v.id === action.variableId);
      return (
        <>
          <Select
            label={t.variable}
            value={action.variableId}
            options={withCurrent(action.variableId, vars.map((v) => [v.id, names.variable(v.id)] as const), names.variable)}
            onChange={(id) => set({ ...action, variableId: id, value: valueFor(vars.find((v) => v.id === id)!) })}
          />
          <ValueInput def={def} value={action.value} onChange={(value, g) => set({ ...action, value }, g)} />
        </>
      );
    }
    case 'incrementVariable':
      return (
        <>
          <Select
            label={t.variable}
            value={action.variableId}
            options={withCurrent(action.variableId, vars.filter((v) => v.type === 'number').map((v) => [v.id, names.variable(v.id)] as const), names.variable)}
            onChange={(variableId) => set({ ...action, variableId })}
          />
          <TextInput
            label={t.by}
            mono
            value={String(action.by)}
            commit={(text, g) => {
              const n = Number(text.replace(',', '.'));
              if (text.trim() === '' || !Number.isFinite(n)) return false;
              set({ ...action, by: n }, g);
              return true;
            }}
          />
        </>
      );
    case 'if':
      return (
        <>
          <ConditionEditor c={action.condition} rc={rc} names={names} onChange={(condition, g) => set({ ...action, condition }, g)} />
          <ActionList {...p} path={[...path, 'then']} heading={t.thenList} />
          <ActionList {...p} path={[...path, 'else']} heading={t.elseList} />
        </>
      );
    case 'sendMessage':
      return <Select label={t.message} value={action.messageId} options={withCurrent(action.messageId, messagesFrom(rc.scene, rc.participant.deviceId).map((m) => [m.id, m.name] as const), names.message)} onChange={(messageId) => set({ ...action, messageId })} />;
    case 'notify': {
      const varList = vars.map((v) => ({ id: v.id, name: names.variable(v.id) }));
      const segText = (s: readonly TextSegment[]) => segmentsToText(s, t.markers, names.variable);
      const hint = t.markersHint(Object.values(t.markers).join(', '));
      const images = rc.project.media.filter((m) => m.kind === 'image');
      return (
        <>
          <TextInput label={t.app} value={action.app} commit={(app, g) => (set({ ...action, app }, g), true)} />
          <TextInput label={t.notifyTitle} value={segText(action.title)} hint={hint} commit={(text, g) => (set({ ...action, title: textToSegments(text, t.markers, varList) }, g), true)} />
          <TextInput label={t.notifyText} value={segText(action.text)} hint={hint} commit={(text, g) => (set({ ...action, text: textToSegments(text, t.markers, varList) }, g), true)} />
          <Select
            label={t.icon}
            value={action.iconMediaId ?? ''}
            options={[['', t.noIcon] as const, ...(action.iconMediaId === undefined ? images.map((m) => [m.id, m.name] as const) : withCurrent(action.iconMediaId, images.map((m) => [m.id, m.name] as const), names.media))]}
            onChange={(id) => {
              const { iconMediaId: _, ...rest } = action;
              set(id === '' ? rest : { ...rest, iconMediaId: id });
            }}
          />
          <TextInput
            label={t.notifyDuration}
            mono
            value={action.durationUs === undefined ? '' : String(action.durationUs / 1e6)}
            commit={(text, g) => {
              const { durationUs: _, ...rest } = action;
              if (text.trim() === '') return set(rest, g), true;
              const s = Number(text.replace(',', '.'));
              if (!Number.isFinite(s) || s < 0) return false;
              set({ ...rest, durationUs: Math.round(s * 1e6) }, g);
              return true;
            }}
          />
          <ActionList {...p} path={[...path, 'onTap']} heading={t.onTapList} />
        </>
      );
    }
    case 'playSound':
      return (
        <>
          <Select label={t.whichSound} value={action.mediaId} options={withCurrent(action.mediaId, rc.project.media.filter((m) => m.kind === 'sound').map((m) => [m.id, m.name] as const), names.media)} onChange={(mediaId) => set({ ...action, mediaId })} />
          <label class="sim-check">
            <input type="checkbox" checked={action.loop} onChange={(e) => set({ ...action, loop: (e.target as HTMLInputElement).checked })} />
            {t.loop}
          </label>
        </>
      );
    case 'playVideo': {
      const videos = rc.participant.screens.flatMap((s) => s.elements.filter((e) => e.type === 'video').map((e) => [e.id, `${elementName(e, t)} · ${s.name}`] as const));
      return <Select label={t.videoElement} value={action.elementId} options={withCurrent(action.elementId, videos, names.element)} onChange={(elementId) => set({ ...action, elementId })} />;
    }
    case 'stopSound':
      return (
        <Select
          label={t.whichSound}
          value={action.mediaId ?? ''}
          options={[['', t.allSounds] as const, ...rc.project.media.filter((m) => m.kind === 'sound').map((m) => [m.id, m.name] as const)]}
          onChange={(id) => set(id === '' ? { type: 'stopSound' } : { type: 'stopSound', mediaId: id })}
        />
      );
    case 'vibrate':
      return (
        <TextInput
          label={t.pattern}
          mono
          value={patternText(action.patternUs)}
          invalidHint={t.badPattern}
          commit={(text, g) => {
            const us = parsePattern(text);
            if (!us) return false;
            set({ ...action, patternUs: us }, g);
            return true;
          }}
        />
      );
    case 'setTheme':
      return <Select label={t.theme} value={action.theme} options={(['light', 'dark'] as const).map((x) => [x, t.themes[x]!] as const)} onChange={(theme) => set({ ...action, theme: theme as 'light' | 'dark' })} />;
    case 'setBrightness':
      return <Brightness level={action.level} onChange={(level, g) => set({ ...action, level }, g)} />;
    default:
      return null;
  }
}

function Brightness({ level, onChange }: { level: number; onChange: (level: number, gesture: string | undefined) => void }) {
  const gesture = useRef<string | null>(null);
  return (
    <label class="sim-field">
      <span>
        {t.brightness} <output class="sim-mono">{Math.round(level * 100)} %</output>
      </span>
      <input
        type="range"
        min={0}
        max={100}
        value={Math.round(level * 100)}
        onFocus={() => (gesture.current = `rule-${++gestures}`)}
        onBlur={() => (gesture.current = null)}
        onInput={(e) => onChange((e.target as HTMLInputElement).valueAsNumber / 100, gesture.current ?? undefined)}
      />
    </label>
  );
}

// ---------------------------------------------------------------- one rule

export function RuleInspector({ ctx, ruleId, actionPath }: { ctx: EditorContext; ruleId: string; actionPath?: ActionPath | undefined }) {
  const { store } = ctx;
  const rc = ruleContext(store);
  const [picking, setPicking] = useState(false);
  const found = rc ? findRule(store.scene.value.id, rc.participant, ruleId) : null;
  if (!rc || !found) return null;
  const { site, ref, place } = found;
  const rule = site.rule;
  const names = namesFor(rc.project, rc.scene, rc.participant, t.systemNames, t);
  const device = rc.device;
  const edit = (fields: Record<string, unknown>, label: EditLabel, gesture?: string) => store.apply(update(store.project.peek(), ref, fields), gesture, label);
  const notices = noticesOf(store, rule.id);
  const places = placesInFlow(rule.event.type, rc.participant);
  const placeKey = (p: Place) => `${p.screenId ?? ''}/${p.elementId ?? ''}`;
  const placeOptions = places.some((p) => samePlace(p, place)) ? places : [place, ...places];
  const back = () =>
    store.select(site.element && site.screen ? { kind: 'element', screenId: site.screen.id, elementId: site.element.id } : site.screen ? { kind: 'screen', screenId: site.screen.id } : null);
  return (
    <form class="sim-inspector-form" aria-label={`${t.ruleHeading}: ${rule.name ?? describeEvent(rule.event, t, names)}`} onSubmit={(e) => e.preventDefault()}>
      <nav class="sim-breadcrumb" aria-label={t.ruleHeading}>
        <button type="button" class="sim-link" onClick={back}>
          ‹ {site.element ? elementName(site.element, t) : site.screen ? site.screen.name : device.name}
        </button>
        <span aria-hidden="true">›</span>
        <span aria-current="page">{t.rule}</span>
      </nav>
      <TextInput
        label={t.ruleName}
        value={rule.name ?? ''}
        commit={(text, g) => {
          edit({ name: text.trim() === '' ? undefined : text }, { code: 'rename', params: { name: text } }, g);
          return true;
        }}
      />
      <label class="sim-field">
        <span>{t.rulePlace}</span>
        <select
          aria-label={t.rulePlace}
          value={placeKey(place)}
          onChange={(e) => {
            const to = placeOptions.find((p) => placeKey(p) === (e.target as HTMLSelectElement).value);
            if (to) store.apply(moveRule(store.project.peek(), ref, to), undefined, { code: 'moveRule', params: {} });
          }}
        >
          {placeOptions.map((p) => (
            <option key={placeKey(p)} value={placeKey(p)}>
              {placeText(p, rc.participant)}
            </option>
          ))}
        </select>
      </label>
      <fieldset class="sim-field sim-rule-part">
        <legend>{t.when}</legend>
        <button type="button" class="sim-button sim-event-button" aria-haspopup="dialog" aria-label={`${t.changeEvent}: ${t.eventNames[rule.event.type]}`} onClick={() => setPicking(true)}>
          {t.eventNames[rule.event.type] ?? rule.event.type}
        </button>
        <EventFields event={rule.event} rc={rc} names={names} onChange={(event, g) => edit({ event }, { code: 'ruleEvent', params: {} }, g)} />
      </fieldset>
      {picking && (
        <Picker
          title={t.pickEvent}
          items={eventItems(rc, place)}
          onClose={() => setPicking(false)}
          onPick={(id) => {
            setPicking(false);
            if (id === rule.event.type) return;
            const event = defaultEvent(id as EventType, rc);
            if (event) edit({ event }, { code: 'ruleEvent', params: {} });
          }}
        />
      )}
      <fieldset class="sim-field sim-rule-part">
        <legend>{t.condition}</legend>
        {rule.condition ? (
          <ConditionEditor
            c={rule.condition}
            rc={rc}
            names={names}
            removeLabel={t.removeCondition}
            onChange={(condition, g) => edit({ condition }, { code: 'ruleCondition', params: {} }, g)}
            onRemove={() => edit({ condition: undefined }, { code: 'ruleCondition', params: {} })}
          />
        ) : (
          <div class="sim-inspector-actions">
            <button type="button" class="sim-button" onClick={() => edit({ condition: defaultCondition(rc) }, { code: 'ruleCondition', params: {} })}>
              {t.addCondition}
            </button>
          </div>
        )}
      </fieldset>
      <fieldset class="sim-field sim-rule-part">
        <legend>{t.then}</legend>
        <ActionList rc={rc} names={names} all={rule.actions} path={[]} screenId={site.screen?.id ?? null} selected={actionPath} commit={(actions, label, g) => edit({ actions }, label, g)} />
      </fieldset>
      {notices.length > 0 && (
        <ul class="sim-rule-notices" aria-label={t.ruleNoticeCount(notices.length)}>
          {notices.map((n, i) => (
            <li key={i} class={INFO_NOTICES.includes(n.code) ? 'sim-rule-info' : 'sim-rule-warn'}>
              {(t.ruleNotices[n.code] ?? t.ruleNotices['other']!)(String(n.params['kind'] ?? ''))}
            </li>
          ))}
        </ul>
      )}
      <div class="sim-inspector-actions">
        <button
          type="button"
          class="sim-button"
          onClick={() => {
            const r = duplicate(store.project.peek(), ref, store.ids);
            if (store.apply(r, undefined, { code: 'duplicate', params: { kind: 'rule', name: rule.name ?? '' } }) && r.status === 'ok') store.select({ kind: 'rule', ruleId: String(r.change.label.params['id']) });
          }}
        >
          {t.duplicate}
        </button>
        <button
          type="button"
          class="sim-button"
          onClick={() => {
            if (store.apply(remove(store.project.peek(), ref), undefined, { code: 'remove', params: { kind: 'rule', name: rule.name ?? '' } })) back();
          }}
        >
          {t.removeRule}
        </button>
      </div>
    </form>
  );
}
