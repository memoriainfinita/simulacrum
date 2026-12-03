// SPDX-License-Identifier: GPL-3.0-or-later
// A pack in the Inspector (board I): what it is for, its licence and author,
// its colours by role (and those of the other theme), typography, shape and
// movement, its scripts and fonts with their licences, the fiction's language
// (read only, set in the scene), how many devices use it, and "Duplicar para
// editar". A built-in pack is shown as it is; one of the project's own is
// edited here, token by token.
import { useState } from 'preact/hooks';
import { moveToTrash, setOtherTheme, setPackFields, setPackToken, type Device, type EditLabel, type PackFields, type SystemPack, type TokenGroup, type Transition } from '@simulacrum/core';
import { t } from '../i18n.ts';
import { download } from '../ports/files.ts';
import { missingScripts } from '../system/fonts.ts';
import { exportPack } from '../system/packArchive.ts';
import { systemFolder } from '../system/packs.ts';
import type { EditorContext } from './panels.tsx';
import { Select, TextInput } from './RuleInspector.tsx';
import { localeLabel } from './SceneInspector.tsx';
import { copyOf, duplicatePack, type PackEntry } from './systemModel.ts';
import { typesText } from './SystemPanel.tsx';

const TYPES: Device['type'][] = ['phone', 'tablet', 'pc', 'monitor'];
const HEX = /^#[0-9a-f]{6}$/i;

let gestures = 0;

export function SystemInspector({ ctx, entry }: { ctx: EditorContext; entry: PackEntry }) {
  const { store } = ctx;
  const pack = entry.pack;
  const id = entry.ref?.id ?? '';
  const ro = !entry.editable || store.readOnly.value;
  const [busy, setBusy] = useState(false);
  const label = (code: string): EditLabel => ({ code, params: { kind: 'system', id, name: entry.name } });
  const token = (group: TokenGroup, role: string, value: string, gesture?: string) => {
    const table = pack.tokens[group] as Record<string, string> | undefined;
    if (table?.[role] === value) return true;
    return store.apply(setPackToken(store.project.peek(), id, group, role, value), gesture, label('packToken'));
  };
  const fields = (f: PackFields, gesture?: string) => store.apply(setPackFields(store.project.peek(), id, f), gesture, label('packData'));
  const scene = store.scene.value;
  const locale = store.participant.value?.locale ?? scene.locale;
  const missing = missingScripts(pack, locale);

  const duplicate = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const copy = copyOf(store.project.peek(), entry, t.sy.copyName(entry.name), store.ids);
      if (store.apply(await duplicatePack(store.project.peek(), copy, ctx.files), undefined, { code: 'create', params: { kind: 'system', id: copy.ref.id, name: copy.ref.name } })) {
        store.select({ kind: 'system', id: copy.ref.id });
      }
    } finally {
      setBusy(false);
    }
  };

  const [exportNote, setExportNote] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const exportZip = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const out = await exportPack(pack, entry.ref?.pack ? systemFolder(entry.ref) : null, ctx.files);
      download(out.blob, `${entry.name.replace(/[\\/:*?"<>|]+/g, '-')}.zip`);
      setExportNote(out.missing.length > 0 ? t.sy.exportMissing(out.missing.join(', ')) : null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="sim-system-inspector" data-pack={entry.key}>
      <h2 class="sim-inspector-title">{entry.name}</h2>
      <p class="sim-system-facts">
        {entry.editable ? t.sy.own : t.sy.builtin} · {t.sy.usedIn(entry.uses)}
      </p>
      <div class="sim-row">
        <button type="button" class="sim-button" disabled={busy || store.readOnly.value} onClick={() => void duplicate()}>
          {entry.editable ? t.sy.duplicateOwn : t.sy.duplicate}
        </button>
        <button type="button" class="sim-button" disabled={busy} onClick={() => void exportZip()}>
          {t.sy.exportPack}
        </button>
        {entry.editable && !store.readOnly.value && (
          <button type="button" class="sim-button" aria-expanded={confirmDelete} onClick={() => setConfirmDelete(!confirmDelete)}>
            {t.sy.deletePack}
          </button>
        )}
      </div>
      {exportNote && <p class="sim-notice">{exportNote}</p>}
      {confirmDelete && entry.ref && (
        <div role="alertdialog" aria-label={t.sy.deletePack} class="sim-confirm">
          <p>{t.sy.deletePackConfirm(entry.name, entry.uses)}</p>
          <div class="sim-inspector-actions">
            <button
              type="button"
              class="sim-button sim-danger"
              ref={(b) => b?.focus()}
              onClick={() => {
                setConfirmDelete(false);
                store.apply(moveToTrash(store.project.peek(), { kind: 'system', systemId: id }, store.ids.next(), new Date().toISOString()));
              }}
            >
              {t.sc.toTrashDo}
            </button>
            <button type="button" class="sim-button" onClick={() => setConfirmDelete(false)}>
              {t.sc.cancel}
            </button>
          </div>
        </div>
      )}

      {ro ? (
        <dl class="sim-system-data">
          <dt>{t.sy.author}</dt>
          <dd>{pack.author || '—'}</dd>
          <dt>{t.sy.license}</dt>
          <dd>{pack.license || '—'}</dd>
          <dt>{t.sy.forTypes}</dt>
          <dd>{typesText(pack.deviceTypes)}</dd>
          <dt title={t.sy.freeTip}>{t.sy.free}</dt>
          <dd>{pack.free === false ? t.sy.freeOff : t.sy.freeOn}</dd>
        </dl>
      ) : (
        <>
          <TextInput label={t.sy.name} value={entry.name} commit={(text, g) => text.trim() !== '' && fields({ name: text.trim() }, g)} />
          <TextInput label={t.sy.author} value={pack.author} commit={(text, g) => fields({ author: text }, g)} />
          <TextInput label={t.sy.license} mono value={pack.license} commit={(text, g) => fields({ license: text.trim() }, g)} />
          <fieldset class="sim-field">
            <legend>{t.sy.forTypes}</legend>
            <div class="sim-chips">
              {TYPES.map((d) => {
                const on = pack.deviceTypes.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    class="sim-chip"
                    aria-pressed={on}
                    disabled={on && pack.deviceTypes.length === 1}
                    onClick={() => fields({ deviceTypes: on ? pack.deviceTypes.filter((x) => x !== d) : TYPES.filter((x) => x === d || pack.deviceTypes.includes(x)) })}
                  >
                    {t.sc.types[d]}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <label class="sim-check" title={t.sy.freeTip}>
            <input type="checkbox" checked={pack.free !== false} onChange={(e) => fields({ free: (e.target as HTMLInputElement).checked })} />
            {t.sy.free}
          </label>
        </>
      )}

      <h3 class="sim-system-section">{t.sy.colors}</h3>
      <ColorTable pack={pack} group="color" ro={ro} set={token} />
      {!ro && (
        <Select label={t.sy.theme} value={pack.tokens.theme ?? 'dark'} options={(['dark', 'light'] as const).map((x) => [x, t.sy.themes[x]] as const)} onChange={(x) => fields({ theme: x as 'dark' | 'light' })} />
      )}
      {pack.tokens.otherColor ? (
        <>
          <h3 class="sim-system-section">{t.sy.otherTheme(t.sy.themes[(pack.tokens.theme ?? 'dark') === 'dark' ? 'light' : 'dark'])}</h3>
          <ColorTable pack={pack} group="otherColor" ro={ro} set={token} />
          {!ro && (
            <button type="button" class="sim-link" onClick={() => store.apply(setOtherTheme(store.project.peek(), id, false), undefined, label('packData'))}>
              {t.sy.removeOtherTheme}
            </button>
          )}
        </>
      ) : (
        !ro && (
          <button type="button" class="sim-link" onClick={() => store.apply(setOtherTheme(store.project.peek(), id, true), undefined, label('packData'))}>
            {t.sy.addOtherTheme}
          </button>
        )
      )}

      <h3 class="sim-system-section">{t.sy.typography}</h3>
      <ValueTable pack={pack} group="typography" ro={ro} set={token} />
      <h3 class="sim-system-section">{t.sy.shape}</h3>
      <ValueTable pack={pack} group="shape" ro={ro} set={token} />
      <h3 class="sim-system-section">{t.sy.motion}</h3>
      <TransitionFields transition={pack.tokens.motion.transition} ro={ro} set={(transition, g) => fields({ transition }, g)} />

      <h3 class="sim-system-section">{t.sy.scripts}</h3>
      <p class="sim-system-facts">{pack.scripts.map((s) => t.sy.scriptNames[s] ?? s).join(' · ')}</p>
      <ul class="sim-system-fonts" aria-label={t.sy.fonts}>
        {pack.fonts.map((f) => (
          <li key={f.file}>
            <span>{f.family}</span>
            <small>
              {f.scripts.map((s) => t.sy.scriptNames[s] ?? s).join(', ')} · {f.license ?? t.sy.noLicense}
            </small>
          </li>
        ))}
      </ul>
      <div class="sim-system-locale">
        <span>
          {t.sy.language}: {localeLabel(locale)}
        </span>
        <button type="button" class="sim-link" onClick={() => store.select({ kind: 'scene' })}>
          {t.sy.languageLink}
        </button>
      </div>
      {missing.length > 0 && (
        <p class="sim-notice" role="status">
          {t.sy.fontMissing(missing.map((s) => t.sy.scriptNames[s] ?? s).join(', '))}
        </p>
      )}
    </div>
  );
}

type SetToken = (group: TokenGroup, role: string, value: string, gesture?: string) => boolean;

function ColorTable({ pack, group, ro, set }: { pack: SystemPack; group: 'color' | 'otherColor'; ro: boolean; set: SetToken }) {
  const table = (pack.tokens[group] ?? {}) as Record<string, string>;
  return (
    <ul class="sim-system-tokens" aria-label={group === 'color' ? t.sy.colors : t.sy.otherColors}>
      {Object.entries(table).map(([role, value]) => {
        const roleName = t.se.colorRoles[role] ?? role;
        const name = group === 'color' ? roleName : `${roleName} · ${t.sy.themes[(pack.tokens.theme ?? 'dark') === 'dark' ? 'light' : 'dark']}`;
        return (
          <li key={role} data-token={`${group}.${role}`}>
            <span class="sim-swatch" style={{ background: value }} aria-hidden="true" />
            {ro ? (
              <>
                <span>{name}</span>
                <span class="sim-mono">{value}</span>
              </>
            ) : (
              <ColorField name={name} value={value} set={(v, g) => set(group, role, v, g)} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A colour: the picker for #rrggbb values, and the value as text for any other CSS colour. */
function ColorField({ name, value, set }: { name: string; value: string; set: (value: string, gesture?: string) => boolean }) {
  const [gesture] = useState(() => `pack-color-${++gestures}`);
  return (
    <>
      {HEX.test(value) && <input type="color" class="sim-color" aria-label={t.sy.pickColor(name)} value={value.toLowerCase()} onInput={(e) => set((e.target as HTMLInputElement).value, gesture)} />}
      <TextInput label={name} mono value={value} commit={(text, g) => text.trim() !== '' && set(text.trim(), g)} />
    </>
  );
}

function ValueTable({ pack, group, ro, set }: { pack: SystemPack; group: 'typography' | 'shape'; ro: boolean; set: SetToken }) {
  const table = pack.tokens[group];
  const names = group === 'typography' ? t.sy.typeRoles : t.sy.shapeRoles;
  return (
    <ul class="sim-system-tokens" aria-label={group === 'typography' ? t.sy.typography : t.sy.shape}>
      {Object.entries(table).map(([role, value]) => (
        <li key={role} data-token={`${group}.${role}`}>
          {ro ? (
            <>
              <span>{names[role] ?? role}</span>
              <span class="sim-mono">{group === 'shape' && /^\d+(\.\d+)?$/.test(value) ? `${value} px` : value}</span>
            </>
          ) : (
            <TextInput label={names[role] ?? role} mono value={value} invalidHint={t.sy.unsafe} commit={(text, g) => text.trim() !== '' && set(group, role, text.trim(), g)} />
          )}
        </li>
      ))}
    </ul>
  );
}

function TransitionFields({ transition: tr, ro, set }: { transition: Transition; ro: boolean; set: (tr: Transition, gesture?: string) => boolean }) {
  if (ro) {
    const parts = [t.transitions[tr.type]!];
    if (tr.type !== 'none') parts.push(`${Math.round(tr.durationUs / 1000)} ms`);
    if (tr.type === 'slide') parts.push(t.directions[tr.direction]!);
    return (
      <p class="sim-system-facts">
        {t.transition}: {parts.join(' · ')}
      </p>
    );
  }
  const duration = tr.type === 'none' ? 200_000 : tr.durationUs;
  return (
    <>
      <Select
        label={t.transition}
        value={tr.type}
        options={(['none', 'fade', 'slide'] as const).map((k) => [k, t.transitions[k]!] as const)}
        onChange={(k) => set(k === 'none' ? { type: 'none' } : k === 'fade' ? { type: 'fade', durationUs: duration } : { type: 'slide', durationUs: duration, direction: tr.type === 'slide' ? tr.direction : 'left' })}
      />
      {tr.type !== 'none' && (
        <TextInput
          label={t.durationMs}
          mono
          value={String(Math.round(tr.durationUs / 1000))}
          commit={(text, g) => {
            const ms = Number(text);
            if (text.trim() === '' || !Number.isFinite(ms) || ms < 0) return false;
            return set({ ...tr, durationUs: Math.round(ms * 1000) }, g);
          }}
        />
      )}
      {tr.type === 'slide' && (
        <Select label={t.direction} value={tr.direction} options={(['up', 'down', 'left', 'right'] as const).map((d) => [d, t.directions[d]!] as const)} onChange={(d) => set({ ...tr, direction: d as typeof tr.direction })} />
      )}
    </>
  );
}
