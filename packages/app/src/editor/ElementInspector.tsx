// SPDX-License-Identifier: GPL-3.0-or-later
// The Inspector of an element (boards G, H, AZ and AN): name, position and
// size, what its type shows, its style by role of the pack, when it is
// visible, its rules, and for a Conversation its messages. Typing in a field
// is one step of the history while the field keeps the focus.
import { useRef, useState } from 'preact/hooks';
import {
  create,
  duplicate,
  importConversationText,
  remove,
  removeAction,
  update,
  type Condition,
  type ConversationItem,
  type EditLabel,
  type Element,
  type Participant,
  type PlacedRole,
  type Screen,
  type TextSegment,
} from '@simulacrum/core';
import { t } from '../i18n.ts';
import { componentFor } from '../system/part.tsx';
import type { EditorContext } from './panels.tsx';
import { Picker } from './Picker.tsx';
import { addRule, ConditionEditor, ElementRules, ruleContext, Select, TextInput } from './RuleInspector.tsx';
import { defaultCondition, parseClock, segmentsToText, textToSegments } from './ruleModel.ts';
import { pastedFrame, scalePoints } from './screenModel.ts';
import { clockTime, elementName, namesFor, type Names } from './words.ts';

type Of<T extends Element['type']> = Extract<Element, { type: T }>;
type Edit = (fields: Record<string, unknown>, label: EditLabel, gesture?: string) => boolean;

const PLACED_ROLES: readonly PlacedRole[] = ['call', 'lockScreen', 'dialog', 'appIcon', 'window', 'menu', 'desktop', 'taskbar'];
/** Style keys the runtime reads (actor/styles.ts), in the order the Inspector lists them. */
const COLOR_KEYS = ['background', 'color', 'borderColor'] as const;
const OTHER_KEYS = ['radius', 'font', 'fontSize', 'fontWeight', 'textAlign', 'padding', 'borderWidth', 'opacity'] as const;

let sessions = 0;

export function ElementInspector({ ctx, screenId, elementId }: { ctx: EditorContext; screenId: string; elementId: string }) {
  const { store } = ctx;
  const participant = store.participant.value;
  const screen = participant?.screens.find((s) => s.id === screenId);
  const el = screen?.elements.find((e) => e.id === elementId);
  if (!participant || !screen || !el) return null;
  return <ElementForm key={el.id} ctx={ctx} participant={participant} screen={screen} el={el} />;
}

function ElementForm({ ctx, participant, screen, el }: { ctx: EditorContext; participant: Participant; screen: Screen; el: Element }) {
  const { store } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  const device = project.devices.find((d) => d.id === participant.deviceId)!;
  const pack = ctx.packFor(device.profile.systemId, device.type);
  const ref = { kind: 'element' as const, sceneId: scene.id, deviceId: participant.deviceId, screenId: screen.id, elementId: el.id };
  const names = namesFor(project, scene, participant, t.systemNames, t);
  const rc = ruleContext(store);
  const title = elementName(el, t);
  const edit: Edit = (fields, label, gesture) => store.apply(update(store.project.peek(), ref, fields), gesture, label);
  const lbl = (code: string): EditLabel => ({ code, params: { kind: 'element', id: el.id, name: title } });
  const variables = [...scene.variables];
  const [picking, setPicking] = useState<'marker' | null>(null);
  const markerTarget = useRef<((s: TextSegment) => void) | null>(null);

  const segments = (label: string, value: readonly TextSegment[], set: (v: TextSegment[], g?: string) => void) => (
    <div class="sim-markers-field">
      <TextInput
        label={label}
        value={segmentsToText(value, t.markers, names.variable)}
        hint={t.markersHint(Object.values(t.markers).join(', '))}
        commit={(text, g) => {
          set(textToSegments(text, t.markers, variables), g);
          return true;
        }}
      />
      <button
        type="button"
        class="sim-button"
        aria-haspopup="dialog"
        onClick={() => {
          markerTarget.current = (seg) => set([...value, seg]);
          setPicking('marker');
        }}
      >
        {t.se.addMarker}
      </button>
    </div>
  );

  const removeIt = () => {
    if (store.apply(remove(store.project.peek(), ref), undefined, lbl('removeElement'))) store.select({ kind: 'screen', screenId: screen.id });
  };
  const duplicateIt = () => {
    const r = duplicate(store.project.peek(), ref, store.ids);
    if (r.status !== 'ok') return void store.apply(r);
    const copyId = String(r.change.label.params['id']);
    const gesture = `dup-el-${++sessions}`;
    store.apply(r, gesture, lbl('duplicateElement'));
    store.apply(update(store.project.peek(), { ...ref, elementId: copyId }, { frame: pastedFrame(el.frame, { w: device.profile.width, h: device.profile.height }) }), gesture, lbl('duplicateElement'));
    store.select({ kind: 'element', screenId: screen.id, elementId: copyId });
  };

  return (
    <form class="sim-inspector-form" aria-label={`${t.se.elementHeading}: ${title}`} onSubmit={(e) => e.preventDefault()}>
      <nav class="sim-breadcrumb" aria-label={t.se.elementHeading}>
        <button type="button" class="sim-link" onClick={() => store.select({ kind: 'screen', screenId: screen.id })}>
          ‹ {screen.name}
        </button>
        <span aria-hidden="true">›</span>
        <span aria-current="page">{t.se.types[el.type]}</span>
      </nav>
      <TextInput
        label={t.se.elementName}
        value={el.name ?? ''}
        commit={(text, g) => {
          edit({ name: text.trim() === '' ? undefined : text }, { code: 'rename', params: { name: text } }, g);
          return true;
        }}
      />
      <FrameFields el={el} onChange={(frame, g) => edit(el.type === 'touchZone' && el.points ? { frame, points: scalePoints(el.points, el.frame, frame) } : { frame }, lbl('resizeElement'), g)} />

      {el.type === 'text' && segments(t.se.content, el.content, (content, g) => edit({ content }, lbl('elementContent'), g))}
      {el.type === 'button' && segments(t.se.label, el.label, (label, g) => edit({ label }, lbl('elementContent'), g))}
      {el.type === 'field' && (
        <>
          <TextArea label={t.se.script} hint={t.se.scriptHint} value={el.script} commit={(script, g) => edit({ script }, lbl('elementContent'), g)} />
          <TextInput label={t.se.placeholder} value={el.placeholder ?? ''} commit={(text, g) => (edit({ placeholder: text === '' ? undefined : text }, lbl('elementContent'), g), true)} />
        </>
      )}
      {el.type === 'list' && (
        <TextArea
          label={t.se.listItems}
          hint={t.se.listHint}
          value={el.items.map((row) => segmentsToText(row, t.markers, names.variable)).join('\n')}
          commit={(text, g) => edit({ items: text.split('\n').map((line) => textToSegments(line, t.markers, variables)) }, lbl('elementContent'), g)}
        />
      )}
      {(el.type === 'image' || el.type === 'video') && (
        <Select
          label={t.se.medium}
          value={el.mediaId}
          options={withMissing(el.mediaId, project.media.filter((m) => m.kind === el.type).map((m) => [m.id, m.name] as const), t.se.missing)}
          onChange={(mediaId) => edit({ mediaId }, lbl('elementContent'))}
        />
      )}
      {el.type === 'video' && (
        <div class="sim-field">
          <label class="sim-check">
            <input type="checkbox" checked={el.autoplay} onChange={(e) => edit({ autoplay: (e.target as HTMLInputElement).checked }, lbl('elementContent'))} />
            {t.se.autoplay}
          </label>
          <label class="sim-check">
            <input type="checkbox" checked={el.loop} onChange={(e) => edit({ loop: (e.target as HTMLInputElement).checked }, lbl('elementContent'))} />
            {t.loop}
          </label>
        </div>
      )}
      {el.type === 'system' && (
        <>
          <Select
            label={t.se.role}
            value={el.role}
            options={PLACED_ROLES.map((r) => [r, pack && componentFor(pack, r, device.type) ? t.se.roles[r] : `${t.se.roles[r]} (${t.se.roleMissing})`] as const)}
            onChange={(role) => edit({ role }, lbl('elementContent'))}
          />
          {(['app', 'title', 'text'] as const).map((slot) =>
            segments(t.se.slots[slot], el.texts[slot] ?? [], (v, g) => edit({ texts: { ...el.texts, [slot]: v.length === 0 ? undefined : v } }, lbl('elementContent'), g)),
          )}
          <Select
            label={t.icon}
            value={el.iconMediaId ?? ''}
            options={[['', t.noIcon], ...project.media.filter((m) => m.kind === 'image').map((m) => [m.id, m.name] as const)]}
            onChange={(id) => edit({ iconMediaId: id === '' ? undefined : id }, lbl('elementContent'))}
          />
        </>
      )}
      {el.type === 'touchZone' && <ZoneFields ctx={ctx} participant={participant} screen={screen} el={el} lbl={lbl} edit={edit} />}
      {el.type === 'conversation' && <ConversationEditor ctx={ctx} el={el} screen={screen} edit={edit} lbl={lbl} names={names} />}

      {el.type !== 'touchZone' && <StyleFields el={el} pack={pack} edit={(style, g) => edit({ style }, lbl('elementStyle'), g)} />}

      <fieldset class="sim-field sim-rule-part">
        <legend>{t.se.visibility}</legend>
        {el.visibleWhen && rc ? (
          <ConditionEditor
            c={el.visibleWhen}
            rc={rc}
            names={names}
            onChange={(c: Condition, g?: string) => edit({ visibleWhen: c }, lbl('elementVisibility'), g)}
            onRemove={() => edit({ visibleWhen: undefined }, lbl('elementVisibility'))}
            removeLabel={t.se.alwaysVisible}
          />
        ) : (
          <>
            <p class="sim-hint">{t.se.alwaysVisibleHint}</p>
            {rc && (
              <button type="button" class="sim-button" onClick={() => edit({ visibleWhen: defaultCondition(rc) }, lbl('elementVisibility'))}>
                {t.se.addVisibility}
              </button>
            )}
          </>
        )}
      </fieldset>

      <ElementRules ctx={ctx} screen={screen} element={el} names={names} />

      <div class="sim-inspector-actions">
        <button type="button" class="sim-button" onClick={duplicateIt}>
          {t.duplicate}
        </button>
        <button type="button" class="sim-button sim-danger" onClick={removeIt}>
          {t.se.removeElement}
        </button>
      </div>
      {picking === 'marker' && (
        <Picker
          title={t.se.addMarker}
          items={[
            ...Object.entries(t.markers).map(([id, name]) => ({ id: `m:${id}`, label: `{${name}}`, group: t.se.markersGroup, hint: t.se.markerSources[id] ?? '' })),
            ...variables.map((v) => ({ id: `v:${v.id}`, label: `{${v.name}}`, group: t.se.variablesGroup })),
          ]}
          onPick={(id) => {
            setPicking(null);
            const seg: TextSegment = id.startsWith('m:') ? { marker: id.slice(2) as never } : { variable: id.slice(2) };
            markerTarget.current?.(seg);
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </form>
  );
}

function withMissing(current: string, options: (readonly [string, string])[], missing: string): (readonly [string, string])[] {
  return options.some(([id]) => id === current) ? options : [[current, missing], ...options];
}

/** Several lines of text, one step per focus like TextInput. */
function TextArea({ label, value, hint, commit }: { label: string; value: string; hint?: string; commit: (text: string, gesture: string | undefined) => void }) {
  const gesture = useRef<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const id = useRef(`sim-ta-${++sessions}`).current;
  return (
    <label class="sim-field">
      <span>{label}</span>
      <textarea
        rows={4}
        value={draft ?? value}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onFocus={() => (gesture.current = `ta-${++sessions}`)}
        onBlur={() => {
          gesture.current = null;
          setDraft(null);
        }}
        onInput={(e) => {
          const v = (e.target as HTMLTextAreaElement).value;
          setDraft(v);
          commit(v, gesture.current ?? undefined);
        }}
      />
      {hint && (
        <span id={`${id}-hint`} class="sim-hint">
          {hint}
        </span>
      )}
    </label>
  );
}

/** x, y, width and height in the profile's pixels. */
function FrameFields({ el, onChange }: { el: Element; onChange: (frame: Element['frame'], gesture: string | undefined) => void }) {
  const field = (key: 'x' | 'y' | 'w' | 'h', min: number) => (
    <TextInput
      key={key}
      label={t.se.frame[key]}
      mono
      value={String(el.frame[key])}
      invalidHint={t.se.badNumber}
      commit={(text, g) => {
        const n = Number(text.replace(',', '.'));
        if (text.trim() === '' || !Number.isFinite(n) || n < min) return false;
        onChange({ ...el.frame, [key]: Math.round(n) }, g);
        return true;
      }}
    />
  );
  return (
    <fieldset class="sim-field sim-frame-fields">
      <legend>{t.se.position}</legend>
      {field('x', -100000)}
      {field('y', -100000)}
      {field('w', 1)}
      {field('h', 1)}
    </fieldset>
  );
}

/**
 * Colours by role of the pack, or any colour; the rest as written (px when a
 * bare number). With the pack's modo libre off, colours and typography are its
 * roles only: an own value already there stays in view, marked, to be taken out.
 */
function StyleFields({ el, pack, edit }: { el: Element; pack: ReturnType<EditorContext['packFor']>; edit: (style: Record<string, string> | undefined, gesture?: string) => void }) {
  const style = el.style ?? {};
  const free = pack?.free !== false;
  // The roles of the pack itself; those a stand-in brought in to draw a role the pack lacks (fb-…) are not offered.
  const own = (table: Record<string, string>) => Object.keys(table).filter((r) => !r.startsWith('fb-'));
  const roles = pack ? own(pack.tokens.color) : [];
  const typeRoles = pack ? own(pack.tokens.typography) : [];
  const set = (key: string, value: string | undefined, g?: string) => {
    const next = { ...style };
    if (value === undefined || value === '') delete next[key];
    else next[key] = value;
    edit(Object.keys(next).length === 0 ? undefined : next, g);
  };
  /** An own value the pack does not allow: shown with why, and a way to take it out. */
  const notAllowed = (key: (typeof COLOR_KEYS)[number] | (typeof OTHER_KEYS)[number]) => (
    <div key={key} class="sim-style-row" data-not-allowed="">
      <TextInput label={`${t.se.styleKeys[key]} · ${t.se.ownNotAllowed}`} mono value={style[key] ?? ''} commit={(text, g) => (set(key, text.trim(), g), true)} />
      <button type="button" class="sim-link" title={t.se.ownNotAllowedTip} onClick={() => set(key, undefined)}>
        {t.se.takeOut}
      </button>
    </div>
  );
  return (
    <fieldset class="sim-field sim-style-fields">
      <legend>{t.se.style}</legend>
      {COLOR_KEYS.map((key) => {
        const v = style[key] ?? '';
        const isRole = v.startsWith('color.');
        const choice = v === '' ? '' : isRole ? v : '*';
        if (!free && choice === '*') return notAllowed(key);
        const swatch = isRole && pack ? (pack.tokens.color as Record<string, string>)[v.slice(6)] : v;
        return (
          <div key={key} class="sim-style-row">
            <span class="sim-swatch" style={swatch ? { background: swatch } : undefined} aria-hidden="true" />
            <Select
              label={t.se.styleKeys[key]}
              value={choice}
              options={[['', t.se.byDefault], ...roles.map((r) => [`color.${r}`, `${t.se.colorRoles[r] ?? r} · ${t.se.roleTag}`] as const), ...(free ? [['*', t.se.otherColor] as const] : [])]}
              onChange={(x) => set(key, x === '*' ? (isRole || v === '' ? '#ffffff' : v) : x)}
            />
            {choice === '*' && <TextInput label={t.se.colorValue} mono value={v} commit={(text, g) => (set(key, text, g), true)} />}
          </div>
        );
      })}
      {OTHER_KEYS.map((key) => {
        const v = style[key] ?? '';
        if (free || !TYPE_KEYS.has(key)) return <TextInput key={key} label={t.se.styleKeys[key]} mono value={v} commit={(text, g) => (set(key, text.trim(), g), true)} />;
        if (key === 'font' && (v === '' || v.startsWith('typography.'))) {
          return (
            <Select
              key={key}
              label={t.se.styleKeys[key]}
              value={v}
              options={[['', t.se.byDefault], ...typeRoles.map((r) => [`typography.${r}`, `${t.sy.typeRoles[r] ?? r} · ${t.se.roleTag}`] as const)]}
              onChange={(x) => set(key, x)}
            />
          );
        }
        // Size and weight have no role: without modo libre they are not offered.
        return v === '' ? null : notAllowed(key);
      })}
    </fieldset>
  );
}

/** What modo libre covers besides colours: typography. */
const TYPE_KEYS: ReadonlySet<string> = new Set(['font', 'fontSize', 'fontWeight']);

/**
 * A touch zone (board H): its destination is a shortcut to the Ir a pantalla
 * of its tap rule (click on a PC), its visual response, and whether it is
 * free or rectangular.
 */
function ZoneFields({ ctx, participant, screen, el, lbl, edit }: { ctx: EditorContext; participant: Participant; screen: Screen; el: Of<'touchZone'>; lbl: (code: string) => EditLabel; edit: Edit }) {
  const { store } = ctx;
  const device = store.project.value.devices.find((d) => d.id === participant.deviceId)!;
  const press = device.type === 'pc' && !device.touchscreen ? 'click' : device.type === 'monitor' ? null : 'tap';
  const rule = press ? el.rules.find((r) => r.event.type === press && !r.condition && r.actions[0]?.type === 'goTo') : undefined;
  const target = rule?.actions[0]?.type === 'goTo' ? rule.actions[0].screenId : '';
  const ruleRef = (id: string) => ({ kind: 'rule' as const, sceneId: store.scene.value.id, deviceId: participant.deviceId, screenId: screen.id, elementId: el.id, ruleId: id });
  const setTarget = (screenId: string) => {
    if (!press) return;
    const label: EditLabel = { code: 'zoneTarget', params: { kind: 'element', name: elementName(el, t) } };
    if (rule && screenId === '') {
      const only = rule.actions.length === 1;
      store.apply(only ? remove(store.project.peek(), ruleRef(rule.id)) : removeAction(store.project.peek(), ruleRef(rule.id), [0]), undefined, label);
    } else if (rule) {
      const actions = [{ ...rule.actions[0]!, screenId }, ...rule.actions.slice(1)];
      store.apply(update(store.project.peek(), ruleRef(rule.id), { actions }), undefined, label);
    } else if (screenId !== '') {
      const parent = { kind: 'element' as const, sceneId: store.scene.value.id, deviceId: participant.deviceId, screenId: screen.id, elementId: el.id };
      store.apply(create(store.project.peek(), parent, 'rule', { id: store.ids.next(), event: { type: press }, actions: [{ type: 'goTo', screenId }] }), undefined, label);
    }
  };
  return (
    <>
      {press && (
        <Select
          label={t.se.target}
          value={target}
          options={[['', t.se.noTarget], ...participant.screens.filter((s) => s.id !== screen.id).map((s) => [s.id, s.name] as const)]}
          onChange={setTarget}
        />
      )}
      <Select
        label={t.se.feedback}
        value={el.feedback ?? 'press'}
        options={(['press', 'flash', 'none'] as const).map((f) => [f, t.se.feedbacks[f]] as const)}
        onChange={(f) => edit({ feedback: f === 'press' ? undefined : f }, lbl('elementContent'))}
      />
      <div class="sim-field">
        <span>{t.se.zoneShape}</span>
        <p class="sim-hint">{el.points ? t.se.freeShape(el.points.length) : t.se.rectShape}</p>
        {el.points && (
          <button type="button" class="sim-button" onClick={() => edit({ points: undefined }, lbl('elementContent'))}>
            {t.se.makeRect}
          </button>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- conversation

type Arrival = ConversationItem['arrival'];

function arrivalText(a: Arrival, names: Names): string {
  switch (a.after) {
    case 'previous':
      return t.se.arrivals.previousAt(clockTime(a.delayUs));
    case 'sceneTime':
      return t.se.arrivals.sceneTimeAt(clockTime(a.atUs));
    case 'message':
      return t.se.arrivals.messageNamed(names.message(a.messageId));
    case 'textSent':
      return t.se.arrivals.textSent;
  }
}

/**
 * The messages of a Conversation (board AN): who, text, when each arrives and
 * its "escribiendo…"; the contact, when the actor's messages show as read,
 * importing a text and what happens at the end (a rule of the element).
 */
function ConversationEditor({ ctx, el, screen, edit, lbl, names }: { ctx: EditorContext; el: Of<'conversation'>; screen: Screen; edit: Edit; lbl: (code: string) => EditLabel; names: Names }) {
  const { store } = ctx;
  const scene = store.scene.value;
  const [open, setOpen] = useState<string | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const incoming = scene.messages.filter((m) => m.to === store.deviceId.value);
  const setItems = (items: ConversationItem[], code: string, g?: string) => edit({ items }, lbl(code), g);
  const setItem = (i: number, item: ConversationItem, g?: string) => setItems(el.items.map((x, n) => (n === i ? item : x)), 'conversationItem', g);
  const moveItem = (i: number, by: -1 | 1) => {
    const to = i + by;
    if (to < 0 || to >= el.items.length) return;
    const items = [...el.items];
    const [x] = items.splice(i, 1);
    items.splice(to, 0, x!);
    setItems(items, 'conversationOrder');
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-conv-item="${CSS.escape(x!.id)}"]`)?.focus());
  };
  const addItem = () => {
    const last = el.items.at(-1);
    const item: ConversationItem = { id: store.ids.next(), from: last?.from === 'contact' ? 'actor' : 'contact', text: '', arrival: last?.from === 'contact' ? { after: 'textSent' } : { after: 'previous', delayUs: 2_000_000 }, typingUs: last?.from === 'contact' ? 0 : 1_000_000 };
    setItems([...el.items, item], 'conversationAdd');
    setOpen(item.id);
  };
  const preview = importing === null ? null : importConversationText(importing, 2_000_000, () => store.ids.next(), el.items.length > 0 ? el.contact : '');
  const hasEnd = el.rules.some((r) => r.event.type === 'conversationEnded');

  return (
    <fieldset class="sim-field sim-conversation-editor">
      <legend>{t.se.messages}</legend>
      <TextInput label={t.se.contact} value={el.contact} commit={(text, g) => (edit({ contact: text }, lbl('elementContent'), g), true)} />
      <Select label={t.se.read} value={el.readWhen} options={(['never', 'sent', 'reply'] as const).map((r) => [r, t.se.readWhen[r]] as const)} onChange={(r) => edit({ readWhen: r }, lbl('elementContent'))} />
      {el.items.length === 0 ? (
        <p class="sim-hint">{t.se.noMessages}</p>
      ) : (
        <ol class="sim-conv-items" title={el.items.length > 1 ? t.se.messagesHint : undefined}>
          {el.items.map((item, i) => (
            <li key={item.id} data-open={open === item.id || undefined}>
              <button type="button" class="sim-conv-row" data-conv-item={item.id} aria-expanded={open === item.id} aria-describedby={el.items.length > 1 ? 'sim-messages-hint' : undefined} onClick={() => setOpen(open === item.id ? null : item.id)}
                onKeyDown={(e) => {
                  if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                    e.preventDefault();
                    moveItem(i, e.key === 'ArrowUp' ? -1 : 1);
                  }
                }}
              >
                <span class="sim-who" data-from={item.from}>{item.from === 'contact' ? el.contact || t.se.contactWord : t.se.actorWord}</span>
                <span class="sim-conv-text">{item.text || t.se.emptyText}</span>
                <span class="sim-hint">{arrivalText(item.arrival, names)}</span>
              </button>
              {open === item.id && (
                <div class="sim-conv-detail">
                  <Select label={t.se.who} value={item.from} options={[['contact', el.contact || t.se.contactWord], ['actor', t.se.actorWord]]} onChange={(from) => setItem(i, { ...item, from: from as ConversationItem['from'] })} />
                  <TextInput label={t.se.text} value={item.text} commit={(text, g) => (setItem(i, { ...item, text }, g), true)} />
                  <ArrivalFields item={item} incoming={incoming} onChange={(arrival, g) => setItem(i, { ...item, arrival }, g)} />
                  <TextInput
                    label={t.se.typing}
                    mono
                    value={String(item.typingUs / 1e6).replace('.', ',')}
                    invalidHint={t.se.badNumber}
                    commit={(text, g) => {
                      const n = Number(text.replace(',', '.'));
                      if (text.trim() === '' || !Number.isFinite(n) || n < 0) return false;
                      setItem(i, { ...item, typingUs: Math.round(n * 1e6) }, g);
                      return true;
                    }}
                  />
                  <div class="sim-inspector-actions">
                    <button type="button" class="sim-button" disabled={i === 0} onClick={() => moveItem(i, -1)}>
                      {t.moveUp}
                    </button>
                    <button type="button" class="sim-button" disabled={i === el.items.length - 1} onClick={() => moveItem(i, 1)}>
                      {t.moveDown}
                    </button>
                    <button type="button" class="sim-button sim-danger" onClick={() => setItems(el.items.filter((x) => x.id !== item.id), 'conversationRemove')}>
                      {t.se.removeMessage}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {el.items.length > 1 && (
        <p id="sim-messages-hint" class="sim-visually-hidden">
          {t.se.messagesHint}
        </p>
      )}
      <div class="sim-inspector-actions">
        <button type="button" class="sim-button" onClick={addItem}>
          {t.se.addMessage}
        </button>
        <button type="button" class="sim-button" onClick={() => setImporting('')}>
          {t.se.importText}
        </button>
        {!hasEnd && (
          <button
            type="button"
            class="sim-button"
            onClick={() => addRule(store, { type: 'conversationEnded' }, { screenId: screen.id, elementId: el.id })}
          >
            {t.se.atEnd}
          </button>
        )}
      </div>
      {importing !== null && (
        <div class="sim-import" role="group" aria-label={t.se.importText}>
          <TextArea label={t.se.importLabel} hint={el.items.length > 0 && el.contact.trim() ? t.se.importHintKnown(el.contact.trim()) : t.se.importHint} value={importing} commit={(text) => setImporting(text)} />
          {preview && preview.items.length > 0 && (
            <>
              <p class="sim-hint" role="status">
                {t.se.importPreview(preview.items.length, preview.contact)}
              </p>
              <ol class="sim-conv-items sim-import-preview">
                {preview.items.map((item) => (
                  <li key={item.id}>
                    <span class="sim-conv-row">
                      <span class="sim-who" data-from={item.from}>{item.from === 'contact' ? preview.contact : t.se.actorWord}</span>
                      <span class="sim-conv-text">{item.text || t.se.emptyText}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </>
          )}
          <div class="sim-inspector-actions">
            <button
              type="button"
              class="sim-button"
              disabled={!preview || preview.items.length === 0}
              onClick={() => {
                if (!preview) return;
                edit({ contact: preview.contact, items: [...el.items, ...preview.items] }, lbl('conversationImport'));
                setImporting(null);
              }}
            >
              {t.se.importDo}
            </button>
            <button type="button" class="sim-button" onClick={() => setImporting(null)}>
              {t.connectCancel}
            </button>
          </div>
        </div>
      )}
    </fieldset>
  );
}

function ArrivalFields({ item, incoming, onChange }: { item: ConversationItem; incoming: { id: string; name: string }[]; onChange: (a: Arrival, g?: string) => void }) {
  const a = item.arrival;
  const kinds = (['previous', 'sceneTime', 'message', 'textSent'] as const).filter((k) => k !== 'message' || incoming.length > 0 || a.after === 'message');
  const setKind = (k: Arrival['after']) => {
    if (k === a.after) return;
    if (k === 'previous') onChange({ after: 'previous', delayUs: 2_000_000 });
    else if (k === 'sceneTime') onChange({ after: 'sceneTime', atUs: 0 });
    else if (k === 'message') onChange({ after: 'message', messageId: incoming[0]!.id });
    else onChange({ after: 'textSent' });
  };
  return (
    <>
      <Select label={t.se.arrives} value={a.after} options={kinds.map((k) => [k, t.se.arrivalKinds[k]] as const)} onChange={(k) => setKind(k as Arrival['after'])} />
      {(a.after === 'previous' || a.after === 'sceneTime') && (
        <TextInput
          label={a.after === 'previous' ? t.se.delay : t.instant}
          mono
          value={clockTime(a.after === 'previous' ? a.delayUs : a.atUs)}
          invalidHint={t.badTime}
          commit={(text, g) => {
            const us = parseClock(text);
            if (us === null) return false;
            onChange(a.after === 'previous' ? { after: 'previous', delayUs: us } : { after: 'sceneTime', atUs: us }, g);
            return true;
          }}
        />
      )}
      {a.after === 'message' && (
        <Select label={t.message} value={a.messageId} options={incoming.map((m) => [m.id, m.name] as const)} onChange={(messageId) => onChange({ after: 'message', messageId })} />
      )}
    </>
  );
}
