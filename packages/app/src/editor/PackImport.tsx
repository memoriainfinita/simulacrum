// SPDX-License-Identifier: GPL-3.0-or-later
// "Importar" in the Sistema panel (board AG): a pack's ZIP is read without
// writing anything, and shown with what it lacks before it joins the project.
// A pack with the name of one of the project's own can come in as a copy or
// take its place; a built-in pack is never replaced.
import { useState } from 'preact/hooks';
import { t } from '../i18n.ts';
import { pickFiles } from '../ports/files.ts';
import { PACK_ACCEPT, readPackArchive, type ReadPack } from '../system/packArchive.ts';
import { Modal } from './popover.tsx';
import type { EditorContext } from './panels.tsx';
import { localeLabel } from './SceneInspector.tsx';
import { importPack, packWarnings, sameName } from './systemModel.ts';
import { typesText } from './SystemPanel.tsx';

export function ImportPackButton({ ctx }: { ctx: EditorContext }) {
  const [read, setRead] = useState<ReadPack | null>(null);
  const pick = async () => {
    const [file] = await pickFiles(PACK_ACCEPT, false);
    if (file) setRead(await readPackArchive(file));
  };
  return (
    <>
      <button type="button" class="sim-link sim-system-import" title={t.sy.importTip} disabled={ctx.store.readOnly.value} onClick={() => void pick()}>
        {t.sy.importPack}
      </button>
      {read && <ImportPackDialog ctx={ctx} read={read} onClose={() => setRead(null)} />}
    </>
  );
}

function ImportPackDialog({ ctx, read, onClose }: { ctx: EditorContext; read: ReadPack; onClose: () => void }) {
  const { store } = ctx;
  const project = store.project.value;
  const [mode, setMode] = useState<'copy' | 'replace'>('copy');
  const [busy, setBusy] = useState(false);
  const ok = read.status === 'ok' ? read : null;
  const clash = ok ? sameName(project, ok.pack.name) : null;
  const warnings = ok ? packWarnings(ok.pack, project) : null;

  const submit = async (e: Event) => {
    e.preventDefault();
    if (!ok || busy) return;
    setBusy(true);
    try {
      const replace = mode === 'replace' ? clash : null;
      const { result, id } = await importPack(store.project.peek(), ok.pack, ok.files, replace, store.ids, ctx.files);
      const name = replace?.name ?? (result.status === 'ok' ? (result.change.project.systems.find((s) => s.id === id)?.name ?? ok.pack.name) : ok.pack.name);
      if (store.apply(result, undefined, { code: replace ? 'replacePack' : 'importPack', params: { kind: 'system', id, name } })) store.select({ kind: 'system', id });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const list = (xs: readonly string[]) => xs.join(', ');
  return (
    <Modal label={t.sy.importHeading} onClose={onClose}>
      <form class="sim-modal-form sim-pack-import" onSubmit={(e) => void submit(e)}>
        <h2>{t.sy.importHeading}</h2>
        {read.status === 'notPack' && <p class="sim-notice">{t.sy.notPack}</p>}
        {read.status === 'newer' && <p class="sim-notice">{t.sy.newerPack}</p>}
        {read.status === 'invalid' && <p class="sim-notice">{t.sy.invalidPack(read.detail)}</p>}
        {ok && warnings && (
          <>
            <div>
              <strong>{ok.pack.name}</strong>
              <p class="sim-system-facts">{t.sy.importSummary(ok.pack.author, ok.pack.license, typesText(ok.pack.deviceTypes))}</p>
              <p class="sim-system-facts">{t.sy.importCounts(ok.pack.components.length, ok.pack.fonts.length)}</p>
            </div>
            <ul class="sim-pack-warnings">
              {warnings.missingRoles.map((m) => (
                <li key={m.type}>{t.sy.warnMissingRoles(t.sc.types[m.type], list(m.roles.map((r) => t.sy.roles[r] ?? r)))}</li>
              ))}
              {warnings.unlicensed.length > 0 && <li>{t.sy.warnUnlicensed(list(warnings.unlicensed))}</li>}
              {warnings.uncovered.length > 0 && <li>{t.sy.warnUncovered(list(warnings.uncovered.map(localeLabel)))}</li>}
              {ok.rejected.length > 0 && <li>{t.sy.rejected(list(ok.rejected))}</li>}
              {ok.missing.length > 0 && <li>{t.sy.missingFiles(list(ok.missing))}</li>}
            </ul>
            {clash && (
              <fieldset class="sim-field">
                <legend>{t.sy.clash(clash.name)}</legend>
                <label class="sim-check">
                  <input type="radio" name="sim-import-mode" checked={mode === 'copy'} onChange={() => setMode('copy')} />
                  {t.sy.asCopy}
                </label>
                <label class="sim-check">
                  <input type="radio" name="sim-import-mode" checked={mode === 'replace'} onChange={() => setMode('replace')} />
                  {t.sy.replaceExisting}
                </label>
              </fieldset>
            )}
          </>
        )}
        <div class="sim-modal-actions">
          <button type="button" class="sim-button" onClick={onClose}>
            {t.sy.cancel}
          </button>
          {ok && (
            <button type="submit" class="sim-button sim-primary" disabled={busy}>
              {t.sy.importDo}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
