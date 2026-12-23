// SPDX-License-Identifier: GPL-3.0-or-later
// Ajustes (board W; M6 on a tablet): General, Accesibilidad, Rendimiento,
// Almacenamiento, Restablecer, and Ayuda y acerca de. On a phone a list of
// categories, each opening its page; wider, both side by side. Inicio shows it
// as a page; the editor, in a dialog.
import { useEffect, useState } from 'preact/hooks';
import { t, type Texts } from '../i18n.ts';
import { settings, saveSettings, resetSettings, LATE_DROPS_MS, TEXT_SCALES, type Settings } from '../settings.ts';
import { defaultDeviceName } from '../net/identity.ts';
import type { ComponentChildren } from 'preact';
import { comboFor, comboLabel, comboOf, conflicts, SHORTCUTS, type ShortcutGroup } from '../system/shortcuts.ts';
import { download } from '../ports/files.ts';
import { clearCaches, exportProject, listBackups, listProjects, recoverBackup, storageEstimate, type BackupInfo, type ProjectMeta } from '../ports/projects.ts';
import { exportName } from '../ports/projectRules.ts';
import { writePref } from '../ports/userPrefs.ts';
import { checkForUpdate } from '../sw/register.ts';
import { pendingUpdate } from '../sw/pending.ts';
import { usePhone } from '../system/usePhone.ts';
import pkg from '../../package.json';

export type SettingsCategory = 'general' | 'accessibility' | 'network' | 'permissions' | 'performance' | 'storage' | 'reset' | 'about';
const CATEGORIES: SettingsCategory[] = ['general', 'accessibility', 'network', 'permissions', 'performance', 'storage', 'reset', 'about'];
/** Where the editor keeps its panel layouts (EditorApp's LAYOUTS_KEY). */
const LAYOUTS_KEY = 'layouts';

const set = (patch: Partial<Settings>) => void saveSettings({ ...settings.peek(), ...patch });

export function SettingsView({ projectId, onClose }: { projectId: string | null; onClose?: () => void }) {
  const phone = usePhone();
  const [category, setCategory] = useState<SettingsCategory | null>(phone ? null : 'general');
  useEffect(() => {
    if (!phone && category === null) setCategory('general');
  }, [phone]);
  const list = (
    <nav class="sim-settings-nav" aria-label={t.settings.heading}>
      <ul>
        {CATEGORIES.map((c) => (
          <li key={c}>
            <button type="button" class="sim-menu-item" aria-current={category === c ? 'page' : undefined} onClick={() => setCategory(c)}>
              {t.settings.categories[c]}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
  const page = category && (
    <section class="sim-settings-page" aria-labelledby="sim-settings-title">
      <header class="sim-settings-head">
        {phone && (
          <button type="button" class="sim-button" onClick={() => setCategory(null)}>
            {t.settings.back}
          </button>
        )}
        <h2 id="sim-settings-title">{t.settings.categories[category]}</h2>
      </header>
      {category === 'general' && <General />}
      {category === 'accessibility' && <Accessibility />}
      {category === 'network' && <Network />}
      {category === 'permissions' && <Permissions />}
      {category === 'performance' && <Performance />}
      {category === 'storage' && <Storage projectId={projectId} />}
      {category === 'reset' && <Reset inEditor={projectId !== null} />}
      {category === 'about' && <About />}
    </section>
  );
  return (
    <div class="sim-settings" data-phone={phone ? '' : undefined}>
      <div class="sim-settings-title">
        <h1>{t.settings.heading}</h1>
        {onClose && (
          <button type="button" class="sim-button" onClick={onClose}>
            {t.settings.close}
          </button>
        )}
      </div>
      <div class="sim-settings-body">{phone ? (category ? page : list) : [list, page]}</div>
    </div>
  );
}

function Choice<T extends string | number>({ label, value, options, onChange, hint }: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (v: T) => void; hint?: string }) {
  return (
    <fieldset class="sim-field sim-seg" title={hint}>
      <legend>{label}</legend>
      {options.map((o) => (
        <label key={String(o.value)} class="sim-check">
          <input type="radio" name={`sim-set-${label}`} checked={value === o.value} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}

function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label class="sim-check sim-setting-toggle" title={hint}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
      {label}
    </label>
  );
}

function General() {
  const s = settings.value;
  const [loaded] = useState(s.language);
  return (
    <>
      <label class="sim-field">
        <span>{t.settings.language}</span>
        <select value={s.language} onChange={(e) => set({ language: (e.target as HTMLSelectElement).value as Settings['language'] })}>
          <option value="system">{t.settings.languageSystem}</option>
          <option value="es">Español</option>
          <option value="en">English</option>
        </select>
      </label>
      {s.language !== loaded && (
        <p role="status" class="sim-row">
          <span>{t.settings.languageReload}</span>
          <button type="button" class="sim-button" onClick={() => location.reload()}>
            {t.settings.reload}
          </button>
        </p>
      )}
      <Choice
        label={t.settings.theme}
        value={s.theme}
        options={[
          { value: 'dark', label: t.settings.themes.dark },
          { value: 'light', label: t.settings.themes.light },
          { value: 'system', label: t.settings.themes.system },
        ]}
        onChange={(theme) => set({ theme })}
        hint={t.settings.themeHint}
      />
    </>
  );
}

function Accessibility() {
  const s = settings.value;
  return (
    <>
      <Choice label={t.settings.textSize} value={s.textScale} options={TEXT_SCALES.map((x) => ({ value: x, label: `${Math.round(x * 100)} %` }))} onChange={(textScale) => set({ textScale })} hint={t.settings.textSizeHint} />
      <Toggle label={t.settings.reduceMotion} checked={s.reduceMotion} onChange={(reduceMotion) => set({ reduceMotion })} />
      <Toggle label={t.settings.highContrast} checked={s.highContrast} onChange={(highContrast) => set({ highContrast })} />
      <Toggle label={t.settings.strongFocus} checked={s.strongFocus} onChange={(strongFocus) => set({ strongFocus })} />
      <Shortcuts />
    </>
  );
}

function Shortcuts() {
  const overrides = settings.value.shortcuts;
  const [recording, setRecording] = useState<string | null>(null);
  const [clash, setClash] = useState<{ id: string; with: string[] } | null>(null);
  const groups: ShortcutGroup[] = ['general', 'map', 'screen', 'timeline'];
  const record = (id: string) => (e: KeyboardEvent) => {
    if (e.key === 'Tab') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      setRecording(null);
      return;
    }
    const combo = comboOf(e);
    if (combo === null) return;
    const others = conflicts(id, combo, overrides);
    if (others.length > 0) {
      setClash({ id, with: others });
      return;
    }
    setClash(null);
    setRecording(null);
    const next = { ...overrides, [id]: combo };
    if (combo === SHORTCUTS.find((x) => x.id === id)?.combo) delete next[id];
    set({ shortcuts: next });
  };
  return (
    <section class="sim-shortcuts" aria-labelledby="sim-shortcuts-title">
      <h3 id="sim-shortcuts-title">{t.settings.shortcuts}</h3>
      {groups.map((g) => (
        <div key={g} role="group" aria-label={t.settings.shortcutGroups[g]}>
          <p class="sim-menu-heading">{t.settings.shortcutGroups[g]}</p>
          <ul>
            {SHORTCUTS.filter((x) => x.group === g).map((x) => {
              const combo = comboFor(x.id, overrides);
              const changed = overrides[x.id] !== undefined;
              return (
                <li key={x.id} class="sim-shortcut">
                  <span>{t.settings.shortcutNames[x.id as keyof typeof t.settings.shortcutNames]}</span>
                  {recording === x.id ? (
                    <button type="button" class="sim-button sim-recording" autofocus onKeyDown={record(x.id)} onBlur={() => setRecording(null)}>
                      {t.settings.pressKeys}
                    </button>
                  ) : (
                    <button type="button" class="sim-button" title={t.settings.changeShortcut} onClick={() => (setClash(null), setRecording(x.id))}>
                      {comboLabel(combo).map((k, i) => (
                        <kbd key={i} class="sim-kbd">
                          {k}
                        </kbd>
                      ))}
                    </button>
                  )}
                  {changed && (
                    <button
                      type="button"
                      class="sim-link"
                      onClick={() => {
                        const next = { ...overrides };
                        delete next[x.id];
                        set({ shortcuts: next });
                      }}
                    >
                      {t.settings.restoreShortcut}
                    </button>
                  )}
                  {clash?.id === x.id && (
                    <span role="alert" class="sim-bad">
                      {t.settings.shortcutTaken(clash.with.map((id) => t.settings.shortcutNames[id as keyof typeof t.settings.shortcutNames]).join(', '))}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

function Performance() {
  const s = settings.value;
  return (
    <>
      <Choice
        label={t.settings.hiddenPreviews}
        value={s.hiddenPreviews}
        options={[
          { value: 'paused', label: t.settings.hiddenPaused },
          { value: 'active', label: t.settings.hiddenActive },
        ]}
        onChange={(hiddenPreviews) => set({ hiddenPreviews })}
        hint={t.settings.hiddenPreviewsHint}
      />
      <Choice
        label={t.settings.fps}
        value={s.previewFps}
        options={[
          { value: 30, label: '30 fps' },
          { value: 60, label: '60 fps' },
        ]}
        onChange={(previewFps) => set({ previewFps })}
      />
    </>
  );
}

const formatBytes = (n: number) => (n < 1e6 ? `${Math.round(n / 1e3)} kB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`);

function Network() {
  const s = settings.value;
  const [name, setName] = useState(s.deviceName);
  return (
    <>
      <label class="sim-field" title={t.settings.deviceNameHint}>
        <span>{t.settings.deviceName}</span>
        <input
          value={name}
          maxLength={80}
          placeholder={defaultDeviceName()}
          autocomplete="off"
          onInput={(e) => setName(e.currentTarget.value)}
          onChange={(e) => set({ deviceName: e.currentTarget.value.trim().slice(0, 80) })}
        />
      </label>
      <Toggle label={t.settings.recoverConnection} checked={s.recoverConnection} onChange={(recoverConnection) => set({ recoverConnection })} hint={t.settings.recoverConnectionHint} />
      <Choice
        label={t.settings.lateDrop}
        value={s.lateDropMs}
        options={LATE_DROPS_MS.map((ms) => ({ value: ms, label: t.settings.seconds(ms / 1000) }))}
        onChange={(lateDropMs) => set({ lateDropMs })}
        hint={t.settings.lateDropHint}
      />
    </>
  );
}

type PermissionView = keyof Texts['settings']['permission'];

/** The camera's permission as the browser tells it; it may not tell (Firefox before 131). */
function useCameraPermission(): [PermissionView, () => void] {
  const [state, setState] = useState<PermissionView>('unknown');
  useEffect(() => {
    let status: PermissionStatus | null = null;
    const read = () => status && setState(status.state);
    void navigator.permissions?.query({ name: 'camera' as PermissionName }).then(
      (s) => {
        status = s;
        read();
        s.addEventListener('change', read);
      },
      () => setState('unknown'),
    );
    return () => status?.removeEventListener('change', read);
  }, []);
  const ask = () =>
    void navigator.mediaDevices?.getUserMedia({ video: true }).then(
      (stream) => {
        for (const track of stream.getTracks()) track.stop();
        setState('granted');
      },
      () => setState('denied'),
    );
  return [state, ask];
}

function Permissions() {
  const [camera, askCamera] = useCameraPermission();
  const nav = navigator as Navigator & { wakeLock?: unknown; keyboard?: { lock?: unknown } };
  const available = (yes: boolean): PermissionView => (yes ? 'available' : 'unavailable');
  const rows: { id: string; label: string; hint?: string; state: PermissionView; action?: ComponentChildren }[] = [
    {
      id: 'camera',
      label: t.settings.camera,
      hint: camera === 'denied' ? t.settings.cameraDenied : t.settings.cameraHint,
      state: camera,
      action: navigator.mediaDevices ? (
        <button type="button" class="sim-button" onClick={askCamera} disabled={camera === 'denied'} title={camera === 'denied' ? t.settings.cameraDenied : undefined}>
          {camera === 'prompt' || camera === 'unknown' ? t.settings.ask : t.settings.askAgain}
        </button>
      ) : undefined,
    },
    { id: 'fullscreen', label: t.settings.fullscreen, state: available(document.fullscreenEnabled) },
    { id: 'wakeLock', label: t.settings.wakeLock, state: available(nav.wakeLock !== undefined) },
    { id: 'inputLock', label: t.settings.inputLock, hint: t.settings.inputLockHint, state: available(typeof nav.keyboard?.lock === 'function' && 'requestPointerLock' in Element.prototype) },
  ];
  return (
    <ul class="sim-storage-list sim-permissions">
      {rows.map((r) => (
        <li key={r.id} data-permission={r.id}>
          <span title={r.hint}>{r.label}</span>
          <span class="sim-permission-state" data-state={r.state}>
            {t.settings.permission[r.state]}
          </span>
          {r.action}
        </li>
      ))}
    </ul>
  );
}

function Storage({ projectId }: { projectId: string | null }) {
  const [estimate, setEstimate] = useState<{ usage: number; quota: number } | null>(null);
  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [chosen, setChosen] = useState<string | null>(projectId);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void storageEstimate().then(setEstimate);
    void listProjects().then((list) => {
      setProjects(list);
      if (chosen === null && list[0]) setChosen(list[0].id);
    }, () => {});
  }, []);
  useEffect(() => {
    if (chosen) void listBackups(chosen).then(setBackups, () => setBackups([]));
  }, [chosen]);
  const exportAll = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const picker = (globalThis as { showDirectoryPicker?: (o: { mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
      const dir = picker ? await picker({ mode: 'readwrite' }).catch(() => null) : null;
      if (picker && !dir) return;
      const used = new Set<string>();
      for (const p of projects) {
        const { blob, name } = await exportProject(p.id);
        let file = exportName(name, t.home.untitled);
        for (let n = 2; used.has(file); n++) file = exportName(`${name} (${n})`, t.home.untitled);
        used.add(file);
        if (dir) {
          const out = await (await dir.getFileHandle(file, { create: true })).createWritable();
          await blob.stream().pipeTo(out);
        } else download(blob, file);
      }
      setStatus(t.settings.exportedAll(projects.length));
    } catch {
      setStatus(t.proj.failed);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <dl class="sim-facts">
        <dt>{t.settings.used}</dt>
        <dd>{estimate ? t.settings.usedOf(formatBytes(estimate.usage), formatBytes(estimate.quota)) : t.settings.unknown}</dd>
      </dl>
      <h3>{t.settings.trashPerProject}</h3>
      <ul class="sim-storage-list">
        {projects.map((p) => (
          <li key={p.id}>
            <span>{p.name}</span>
            <span class="sim-mono">{p.trash}</span>
            {p.id !== projectId && p.trash > 0 && (
              <a class="sim-link" href={`?editor&project=${encodeURIComponent(p.id)}`}>
                {t.settings.openProject}
              </a>
            )}
          </li>
        ))}
      </ul>
      <div class="sim-row">
        <button type="button" class="sim-button" disabled={busy || projects.length === 0} title={t.settings.exportAllHint} onClick={() => void exportAll()}>
          {t.settings.exportAll}
        </button>
        <button
          type="button"
          class="sim-button"
          title={t.settings.clearCacheHint}
          onClick={() => void clearCaches().then(() => setStatus(t.settings.cacheCleared), () => setStatus(t.proj.failed))}
        >
          {t.settings.clearCache}
        </button>
      </div>
      <h3>{t.settings.recover}</h3>
      {projectId === null && (
        <label class="sim-field">
          <span>{t.settings.recoverProject}</span>
          <select value={chosen ?? ''} onChange={(e) => setChosen((e.target as HTMLSelectElement).value)}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {backups.length === 0 ? (
        <p class="sim-muted-text">{t.settings.noBackups}</p>
      ) : (
        <ul class="sim-backup-list">
          {backups.map((b) => (
            <li key={b.key}>
              <span>{new Date(b.at).toLocaleString()}</span>
              <span class="sim-mono">{t.settings.scenes(b.scenes)}</span>
              <button
                type="button"
                class="sim-button"
                title={t.settings.recoverHint}
                onClick={() => void recoverBackup(chosen!, b.key, t.proj.recoveredName).then((id) => location.assign(`?editor&project=${encodeURIComponent(id)}`), () => setStatus(t.proj.failed))}
              >
                {t.proj.recover}
              </button>
            </li>
          ))}
        </ul>
      )}
      {status && <p role="status">{status}</p>}
    </>
  );
}

function Reset({ inEditor }: { inEditor: boolean }) {
  const [done, setDone] = useState<string | null>(null);
  return (
    <>
      <div class="sim-row">
        <button type="button" class="sim-button" onClick={() => void resetSettings().then(() => setDone(t.settings.settingsReset))}>
          {t.settings.resetSettings}
        </button>
        <button type="button" class="sim-button" onClick={() => void writePref(LAYOUTS_KEY, undefined).then(() => (inEditor ? location.reload() : setDone(t.settings.layoutsReset)))}>
          {t.settings.resetLayouts}
        </button>
      </div>
      {done && <p role="status">{done}</p>}
    </>
  );
}

function About() {
  const [check, setCheck] = useState<'idle' | 'checking' | 'done' | 'unavailable'>('idle');
  const apply = pendingUpdate.value;
  const diagnostic = async () => {
    const projects = await listProjects().catch(() => []);
    const data = {
      app: 'simulacrum',
      version: pkg.version,
      date: new Date().toISOString(),
      userAgent: navigator.userAgent,
      language: navigator.language,
      screen: { width: screen.width, height: screen.height, dpr: devicePixelRatio, touch: navigator.maxTouchPoints },
      settings: settings.peek(),
      storage: await storageEstimate(),
      serviceWorker: Boolean(navigator.serviceWorker?.controller),
      // Counts and formats only: no names or contents of the projects.
      projects: projects.map((p) => ({ formatVersion: p.formatVersion, scenes: p.scenes, devices: p.devices, trash: p.trash })),
    };
    download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), 'simulacrum-diagnostic.json');
  };
  return (
    <>
      <dl class="sim-facts">
        <dt>{t.settings.version}</dt>
        <dd class="sim-mono">{pkg.version}</dd>
        <dt>{t.settings.license}</dt>
        <dd>
          <a href="https://www.gnu.org/licenses/gpl-3.0.html" target="_blank" rel="noreferrer">
            GPL-3.0-or-later
          </a>
        </dd>
      </dl>
      <div class="sim-row">
        {apply ? (
          <button type="button" class="sim-button sim-primary" onClick={apply}>
            {t.proj.updateNow}
          </button>
        ) : (
          <button
            type="button"
            class="sim-button"
            disabled={check === 'checking'}
            onClick={() => {
              setCheck('checking');
              void checkForUpdate().then((r) => setCheck(r === 'unavailable' ? 'unavailable' : 'done'));
            }}
          >
            {t.proj.checkUpdate}
          </button>
        )}
        <a class="sim-button" href="third-party-licenses.txt" target="_blank" rel="noreferrer">
          {t.settings.thirdParty}
        </a>
        <button type="button" class="sim-button" title={t.settings.diagnosticHint} onClick={() => void diagnostic()}>
          {t.settings.diagnostic}
        </button>
      </div>
      {check === 'done' && !apply && <p role="status">{t.proj.noUpdate}</p>}
      {check === 'unavailable' && <p role="status">{t.proj.updateUnavailable}</p>}
    </>
  );
}
