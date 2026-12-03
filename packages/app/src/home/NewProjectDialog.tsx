// SPDX-License-Identifier: GPL-3.0-or-later
// "Nuevo proyecto" (board O): a name and a first device, with the same fields
// as "Añadir dispositivo". The project starts with one scene and an empty map.
import { useState } from 'preact/hooks';
import { t } from '../i18n.ts';
import { createProject } from '../ports/projects.ts';
import { BUILTIN_PATHS, builtinPack } from '../system/packs.ts';
import { useDeviceFields } from '../editor/DeviceFields.tsx';
import { Modal } from '../editor/popover.tsx';
import { freshFiction } from '../editor/ScenesBar.tsx';
import { randomIds } from '../editor/store.ts';

/** The packs the app carries, as a new project refers to them. */
const SYSTEMS = BUILTIN_PATHS.map((path) => {
  const pack = builtinPack(path);
  const folder = path.split('/').pop()!;
  return { id: `sys-${folder}`, name: pack?.status === 'ok' ? pack.value.name : folder, path, types: pack?.status === 'ok' ? pack.value.deviceTypes : [] };
});

export function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState(t.home.untitled);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const device = useDeviceFields(SYSTEMS, false);
  const valid = name.trim() !== '' && device.valid;
  const create = async (e: Event) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    try {
      const d = device.build(randomIds.next());
      const { types: _, ...system } = SYSTEMS.find((s) => s.id === d.profile.systemId)!;
      const id = await createProject(
        { name: name.trim(), device: d, sceneName: t.home.firstScene, firstScreenName: t.startMark, locale: navigator.language, fiction: freshFiction(), system },
        randomIds,
      );
      onCreated(id);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };
  return (
    <Modal label={t.home.newProject} onClose={onClose} wide>
      <form class="sim-modal-form sim-add-device" onSubmit={(e) => void create(e)}>
        <h2>{t.home.newProject}</h2>
        <div class="sim-add-device-body">
          <div>
            <label class="sim-field">
              <span>{t.home.projectName}</span>
              <input value={name} autofocus aria-invalid={name.trim() === ''} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
            </label>
            <h3 class="sim-form-subhead">{t.home.firstDevice}</h3>
            {device.fields}
          </div>
          {device.preview}
        </div>
        {failed && (
          <p role="alert" class="sim-bad">
            {t.home.createFailed}
          </p>
        )}
        <div class="sim-modal-actions">
          <button type="button" class="sim-button" onClick={onClose}>
            {t.sc.cancel}
          </button>
          <button type="submit" class="sim-button sim-primary" disabled={!valid || busy}>
            {t.home.create}
          </button>
        </div>
      </form>
    </Modal>
  );
}
