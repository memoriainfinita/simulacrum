// SPDX-License-Identifier: GPL-3.0-or-later
// The scene's variables, messages and remote commands (board Q), as three
// tables. Battery, signal and wifi come after the scene's own variables,
// marked "del sistema". Selecting a row shows it in the Inspector.
import type { ComponentChildren } from 'preact';
import { create, type Scene } from '@simulacrum/core';
import { t } from '../i18n.ts';
import { commandDevices, freshName, messagePlaces, valueText, variableRows } from './dataModel.ts';
import type { EditorContext } from './panels.tsx';
import type { EditorStore, Selection } from './store.ts';

const same = (a: Selection, kind: 'variable' | 'message' | 'command', id: string) => a?.kind === kind && a.id === id;

/** "+ Variable": a yes-or-no variable, shown to the operator, selected. */
export function addVariable(store: EditorStore): void {
  const scene = store.scene.peek();
  const id = store.ids.next();
  const name = freshName(t.newVariable, scene.variables.map((v) => v.name));
  if (store.apply(create(store.project.peek(), { kind: 'scene', sceneId: scene.id }, 'variable', { id, name, type: 'boolean', initial: false, showInOperator: true }))) {
    store.select({ kind: 'variable', id });
  }
}

/** "+ Mensaje": from the device being edited to the next one of the scene. */
export function addMessage(store: EditorStore): void {
  const scene = store.scene.peek();
  const devices = scene.participants.map((p) => p.deviceId);
  if (devices.length < 2) return;
  const from = devices.includes(store.deviceId.peek()) ? store.deviceId.peek() : devices[0]!;
  const to = devices[(devices.indexOf(from) + 1) % devices.length]!;
  const id = store.ids.next();
  const name = freshName(t.newMessage, scene.messages.map((m) => m.name));
  if (store.apply(create(store.project.peek(), { kind: 'scene', sceneId: scene.id }, 'message', { id, name, from, to }))) store.select({ kind: 'message', id });
}

export function addCommand(store: EditorStore): void {
  const scene = store.scene.peek();
  const id = store.ids.next();
  const name = freshName(t.newCommand, scene.commands.map((c) => c.name));
  if (store.apply(create(store.project.peek(), { kind: 'scene', sceneId: scene.id }, 'command', { id, name }))) store.select({ kind: 'command', id });
}

function Section({ heading, add, addLabel, disabledHint, children }: { heading: string; add: () => void; addLabel: string; disabledHint?: string | null; children: ComponentChildren }) {
  return (
    <section class="sim-data-section" aria-label={heading}>
      <header class="sim-data-head">
        <h2>{heading}</h2>
        <button type="button" class="sim-button" onClick={add} disabled={!!disabledHint} title={disabledHint ?? undefined}>
          {addLabel}
        </button>
      </header>
      {disabledHint && <p class="sim-hint sim-data-note">{disabledHint}</p>}
      <div class="sim-data-scroll">{children}</div>
    </section>
  );
}

/** The name cell: a button that selects the row, so the table works with the keyboard and a screen reader. */
function NameCell({ name, selected, onSelect, chip }: { name: string; selected: boolean; onSelect: () => void; chip?: string | undefined }) {
  return (
    <th scope="row">
      <button type="button" class="sim-row-select" aria-pressed={selected} onClick={onSelect}>
        <span class="sim-mono">{name}</span>
        {chip && <span class="sim-chip">{chip}</span>}
      </button>
    </th>
  );
}

export function VariablesPanel({ ctx }: { ctx: EditorContext }) {
  const { store } = ctx;
  const project = store.project.value;
  const scene: Scene = store.scene.value;
  const selection = store.selection.value;
  const deviceName = (id: string) => project.devices.find((d) => d.id === id)?.name ?? id;
  const rows = variableRows(project, scene);
  return (
    <div class="sim-data">
      <Section heading={t.variablesHeading} add={() => addVariable(store)} addLabel={t.addVariable}>
        <table class="sim-table">
          <thead>
            <tr>
              <th scope="col">{t.colName}</th>
              <th scope="col">{t.colType}</th>
              <th scope="col">{t.colInitial}</th>
              <th scope="col">{t.colUsedIn}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ def, system, uses }) => (
              <tr key={def.id} data-variable={def.id} data-selected={same(selection, 'variable', def.id) || undefined}>
                <NameCell name={system ? (t.systemNames[def.id] ?? def.name) : def.name} chip={system ? t.systemChip : undefined} selected={same(selection, 'variable', def.id)} onSelect={() => store.select({ kind: 'variable', id: def.id })} />
                <td>{t.varTypes[def.type]}</td>
                <td class="sim-mono">{valueText(def, t)}</td>
                <td class="sim-hint">{t.usesCount(uses)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section heading={t.messagesHeading} add={() => addMessage(store)} addLabel={t.addMessage} disabledHint={scene.participants.length < 2 ? t.needTwoDevices : null}>
        {scene.messages.length > 0 && (
          <table class="sim-table">
            <thead>
              <tr>
                <th scope="col">{t.colName}</th>
                <th scope="col">{t.colFrom}</th>
                <th scope="col">{t.colTo}</th>
                <th scope="col">{t.colSentIn}</th>
              </tr>
            </thead>
            <tbody>
              {scene.messages.map((m) => {
                const sent = messagePlaces(project, scene, m.id).sent.length;
                return (
                  <tr key={m.id} data-message={m.id} data-selected={same(selection, 'message', m.id) || undefined}>
                    <NameCell name={m.name} selected={same(selection, 'message', m.id)} onSelect={() => store.select({ kind: 'message', id: m.id })} />
                    <td>{deviceName(m.from)}</td>
                    <td>{deviceName(m.to)}</td>
                    <td class="sim-hint">{t.usesCount(sent)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>
      <Section heading={t.commandsHeading} add={() => addCommand(store)} addLabel={t.addCommand}>
        {scene.commands.length > 0 && (
          <table class="sim-table">
            <thead>
              <tr>
                <th scope="col">{t.colName}</th>
                <th scope="col">{t.colDevices}</th>
                <th scope="col">{t.colFiredFrom}</th>
              </tr>
            </thead>
            <tbody>
              {scene.commands.map((c) => {
                const devices = commandDevices(project, scene, c.id);
                return (
                  <tr key={c.id} data-command={c.id} data-selected={same(selection, 'command', c.id) || undefined}>
                    <NameCell name={c.name} selected={same(selection, 'command', c.id)} onSelect={() => store.select({ kind: 'command', id: c.id })} />
                    <td>{devices.length > 0 ? devices.join(', ') : <span class="sim-hint">{t.noUses}</span>}</td>
                    <td>{t.operator}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>
    </div>
  );
}
