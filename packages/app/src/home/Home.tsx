// SPDX-License-Identifier: GPL-3.0-or-later
// Inicio (boards O and M6): what the app is for, in a line; the projects kept
// in this browser, most recently opened first, each with its devices' start
// screens drawn small; "Nuevo proyecto", "Abrir archivo" and "Importar"; the
// examples, opened as a copy or played on this device; joining a scene; and
// Settings. On a phone or a tablet, joining comes first: it is what such a
// device mostly does (2026-12-28). On a phone, one column and a bar at the
// bottom.
import { hasDemo } from '../editor/demo.ts';
import { useEffect, useRef, useState } from 'preact/hooks';
import { loadProject, type Project, type SystemPack } from '@simulacrum/core';
import { t } from '../i18n.ts';
import { ARCHIVE_ACCEPT, pickFiles } from '../ports/files.ts';
import { opfsMediaStore } from '../ports/mediaFiles.ts';
import { createExampleCopy, duplicateProject, listProjects, projectsInUse, readProjectJson, removeProject, renameProject, type ProjectMeta } from '../ports/projects.ts';
import { usePhone } from '../system/usePhone.ts';
import { ScreenStill, StillContext, stillBase } from '../editor/thumbnail.tsx';
import { Modal, usePopover } from '../editor/popover.tsx';
import { SettingsView } from '../settings/SettingsView.tsx';
import { pendingUpdate } from '../sw/pending.ts';
import { describeImport, exportToFile, failure, importFiles } from './importing.ts';
import { NewProjectDialog } from './NewProjectDialog.tsx';
import { OfferField } from '../join/JoinPage.tsx';

export interface HomeOptions {
  example: Project;
  exampleBase: string;
  packFor(project: Project, systemId: string, type?: Project['devices'][number]['type']): SystemPack | null;
}

const editorUrl = (id: string) => `?editor&project=${encodeURIComponent(id)}`;

type View = 'projects' | 'settings';

/** A touch screen, phone or tablet: where joining a scene comes first. */
const touchFirst = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

export function Home({ options }: { options: HomeOptions }) {
  const phone = usePhone();
  const joinFirst = phone || touchFirst();
  const [view, setView] = useState<View>(() => (new URLSearchParams(location.search).has('settings') ? 'settings' : 'projects'));
  const [projects, setProjects] = useState<ProjectMeta[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [report, setReport] = useState<{ lines: string[]; failed: boolean } | null>(null);
  const refresh = () =>
    listProjects().then(
      (list) => setProjects(list),
      () => {
        setFailed(true);
        setProjects([]);
      },
    );
  useEffect(() => {
    void refresh();
    // Another tab may have saved, created or deleted a project meanwhile.
    const again = () => document.visibilityState === 'visible' && void refresh();
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, []);
  const go = (v: View) => {
    setView(v);
    history.replaceState(null, '', v === 'settings' ? '?settings' : './');
  };
  const open = async (many: boolean) => {
    const files = await pickFiles(ARCHIVE_ACCEPT, many);
    if (files.length === 0) return;
    const reports = await importFiles(files);
    const only = reports[0];
    if (!many && only?.result.status === 'ok') {
      location.assign(editorUrl(only.result.id));
      return;
    }
    setReport({ lines: reports.map(describeImport), failed: reports.some((r) => r.result.status !== 'ok') });
    void refresh();
  };
  const apply = pendingUpdate.value;
  return (
    <div class="sim-home" data-phone={phone ? '' : undefined}>
      {!phone && (
        <aside class="sim-home-side">
          <span class="sim-home-brand">simulacrum</span>
          <nav aria-label={t.home.sections}>
            <button type="button" class="sim-menu-item" aria-current={view === 'projects' ? 'page' : undefined} onClick={() => go('projects')}>
              {t.home.projects}
            </button>
            <button type="button" class="sim-menu-item" aria-current={view === 'settings' ? 'page' : undefined} onClick={() => go('settings')}>
              {t.settings.heading}
            </button>
          </nav>
        </aside>
      )}
      <main class="sim-home-main">
        {apply && (
          <div role="status" class="sim-notice sim-startup-notice">
            <span>{t.home.updateReady}</span>
            <button type="button" class="sim-button" onClick={apply}>
              {t.proj.updateNow}
            </button>
          </div>
        )}
        {view === 'settings' ? (
          <SettingsView projectId={null} />
        ) : (
          <>
            <header class="sim-home-head">
              <h1>{phone ? 'simulacrum' : t.home.projects}</h1>
              <div class="sim-row">
                <button type="button" class="sim-button" title={t.home.importHint} disabled={failed} onClick={() => void open(true)}>
                  {t.home.import}
                </button>
                <button type="button" class="sim-button" disabled={failed} onClick={() => void open(false)}>
                  {t.home.openFile}
                </button>
                <button type="button" class="sim-button sim-primary" disabled={failed} onClick={() => setCreating(true)}>
                  {t.home.newProject}
                </button>
              </div>
            </header>
            <p class="sim-home-lead">{t.home.lead}</p>
            {failed && (
              <p role="alert" class="sim-notice">
                {t.home.noStorage}
              </p>
            )}
            {report && (
              <div role={report.failed ? 'alert' : 'status'} class="sim-notice sim-startup-notice">
                <span>
                  {report.lines.map((line, i) => (
                    <span key={i} class="sim-notice-line">
                      {line}
                    </span>
                  ))}
                </span>
                <button type="button" class="sim-link" aria-label={t.dismiss} onClick={() => setReport(null)}>
                  ×
                </button>
              </div>
            )}
            {joinFirst && <JoinCard phone={phone} first />}
            <section aria-labelledby="sim-recent">
              <h2 id="sim-recent">{t.home.recent}</h2>
              {projects === null ? null : projects.length === 0 ? (
                <p class="sim-muted-text">{t.home.noProjects}</p>
              ) : (
                <ul class="sim-cards">
                  {projects.map((p) => (
                    <ProjectCard key={p.id} meta={p} options={options} onChanged={() => void refresh()} onReport={(lines, failed) => setReport({ lines, failed })} />
                  ))}
                </ul>
              )}
            </section>
            <section aria-labelledby="sim-examples">
              <h2 id="sim-examples">{t.home.examples}</h2>
              <ul class="sim-cards">
                <ExampleCard options={options} disabled={failed} onFailed={(line) => setReport({ lines: [line], failed: true })} />
              </ul>
            </section>
            {!joinFirst && <JoinCard phone={phone} first={false} />}
          </>
        )}
      </main>
      {phone && (
        <nav class="sim-phone-nav sim-home-nav" aria-label={t.home.sections}>
          <button type="button" aria-current={view === 'projects' ? 'page' : undefined} onClick={() => go('projects')}>
            {t.home.home}
          </button>
          <button type="button" aria-current={view === 'settings' ? 'page' : undefined} onClick={() => go('settings')}>
            {t.settings.heading}
          </button>
        </nav>
      )}
      {creating && <NewProjectDialog onClose={() => setCreating(false)} onCreated={(id) => location.assign(editorUrl(id))} />}
    </div>
  );
}

/**
 * "Unirse a una escena" (boards O and M6): the role chosen first, each with
 * what it does, and one "Unirse" (2026-12-28); on a computer also the
 * central's code, read or pasted. On a computer it is asked as a question
 * after the projects: there it is the exception.
 */
function JoinCard({ phone, first }: { phone: boolean; first: boolean }) {
  const [code, setCode] = useState<string | null>(null);
  const [role, setRole] = useState<'actor' | 'operator'>('actor');
  const go = () => location.assign(`?join&as=${role}${code ? '#' + code : ''}`);
  return (
    <section class="sim-join-card" aria-labelledby="sim-join-title" data-first={first ? '' : undefined}>
      <h2 id="sim-join-title">{first ? t.net.joinTitle : t.net.joinQuestion}</h2>
      <p class="sim-muted-text">{t.net.joinLead}</p>
      <fieldset class="sim-join-roles">
        <legend class="sim-visually-hidden">{t.net.joinRole}</legend>
        {(['actor', 'operator'] as const).map((r) => (
          <label key={r} class="sim-join-role">
            <input type="radio" name="sim-join-role" value={r} checked={role === r} onChange={() => setRole(r)} />
            <span>
              <strong>{r === 'actor' ? t.net.roleActor : t.net.roleOperator}</strong>
              <small>{r === 'actor' ? t.net.roleActorText : t.net.roleOperatorText}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {!phone && <OfferField onOffer={(_, text) => setCode(text.slice(text.lastIndexOf('#') + 1).replace(/\s+/g, ''))} />}
      <button type="button" class="sim-button sim-primary" data-join onClick={go}>
        {t.net.join}
      </button>
    </section>
  );
}

/** Drawn only once the card is on screen: a long list does not open every project. */
function useOnScreen<T extends Element>(): [{ current: T | null }, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver !== 'function') return setSeen(true);
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen];
}

/** The start screen of each device of the first scene, as the device shows it at 00:00. */
function Thumbnail({ project, packFor, files }: { project: Project | null; packFor: HomeOptions['packFor']; files: ReturnType<typeof opfsMediaStore> | { url(path: string): Promise<string | null> } }) {
  const scene = project?.scenes[0];
  if (!project || !scene) return <div class="sim-card-thumb" aria-hidden="true" />;
  const parts = scene.participants.slice(0, 3);
  return (
    // A picture of the screens: nothing in it is reached by Tab or by a screen reader.
    <div class="sim-card-thumb" aria-hidden="true" inert>
      {parts.map((p) => {
        const device = project.devices.find((d) => d.id === p.deviceId);
        const screen = p.screens.find((s) => s.id === p.startScreenId) ?? p.screens[0];
        if (!device || !screen) return null;
        const base = stillBase(project, scene.id, p.deviceId, packFor(project, device.profile.systemId, device.type), files);
        const h = 112;
        const w = Math.min(160, Math.round((device.profile.width / device.profile.height) * h));
        return (
          <StillContext.Provider key={p.deviceId} value={base}>
            <ScreenStill screen={screen} width={w} height={h} />
          </StillContext.Provider>
        );
      })}
    </div>
  );
}

function when(ms: number): string {
  const diff = (ms - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(t.locale, { numeric: 'auto' });
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  return new Date(ms).toLocaleDateString(t.locale);
}

type CardDialog = 'rename' | 'delete' | null;

function ProjectCard({ meta, options, onChanged, onReport }: { meta: ProjectMeta; options: HomeOptions; onChanged: () => void; onReport: (lines: string[], failed: boolean) => void }) {
  const [ref, seen] = useOnScreen<HTMLLIElement>();
  const [project, setProject] = useState<Project | null>(null);
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState<CardDialog>(null);
  const [busyElsewhere, setBusyElsewhere] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!seen) return;
    void readProjectJson(meta.id).then((json) => {
      const loaded = json === null ? null : loadProject(json);
      if (loaded?.status === 'ok') setProject(loaded.value);
    });
  }, [seen, meta.modified]);
  const openMenu = () => {
    setMenu(true);
    void projectsInUse().then((ids) => setBusyElsewhere(ids.has(meta.id)));
  };
  const act = async (what: 'open' | 'duplicate' | 'export' | 'rename' | 'delete') => {
    setMenu(false);
    if (what === 'open') location.assign(editorUrl(meta.id));
    else if (what === 'rename' || what === 'delete') setDialog(what);
    else
      try {
        if (what === 'duplicate') {
          await duplicateProject(meta.id);
          onChanged();
        } else {
          const missing = await exportToFile(meta.id);
          onReport([missing.length > 0 ? t.proj.exportedWithout(missing.length) : t.proj.exported], false);
        }
      } catch (e) {
        onReport([failure(e)], true);
      }
  };
  const files = opfsMediaStore(meta.id);
  return (
    <li ref={ref} class="sim-card">
      <a class="sim-card-open" href={editorUrl(meta.id)}>
        {seen ? <Thumbnail project={project} packFor={options.packFor} files={files} /> : <div class="sim-card-thumb" aria-hidden="true" />}
        <span class="sim-card-name">{meta.name}</span>
        <span class="sim-card-facts">
          {t.home.scenes(meta.scenes)} · {t.home.modified(when(meta.modified))}
        </span>
      </a>
      <a class="sim-card-play" href={`?play&project=${encodeURIComponent(meta.id)}`} title={t.net.playHint}>
        {t.net.playHere}
      </a>
      <button ref={menuButton} type="button" class="sim-button sim-card-menu-button" aria-haspopup="menu" aria-expanded={menu} aria-label={t.home.cardMenu(meta.name)} title={t.home.cardMenu(meta.name)} onClick={openMenu}>
        ⋯
      </button>
      {menu && (
        <CardMenu
          onClose={() => {
            setMenu(false);
            menuButton.current?.focus();
          }}
        >
          <button type="button" role="menuitem" class="sim-menu-item" onClick={() => void act('open')}>
            {t.home.open}
          </button>
          <button type="button" role="menuitem" class="sim-menu-item" onClick={() => void act('duplicate')}>
            {t.proj.items.duplicate}
          </button>
          <button type="button" role="menuitem" class="sim-menu-item" onClick={() => void act('export')}>
            {t.proj.items.export}
          </button>
          <button type="button" role="menuitem" class="sim-menu-item" disabled={busyElsewhere} title={busyElsewhere ? t.home.openElsewhere : undefined} onClick={() => void act('rename')}>
            {t.home.rename}
          </button>
          <button type="button" role="menuitem" class="sim-menu-item sim-danger-item" disabled={busyElsewhere} title={busyElsewhere ? t.home.openElsewhere : undefined} onClick={() => void act('delete')}>
            {t.home.delete}
          </button>
        </CardMenu>
      )}
      {dialog === 'rename' && <RenameDialog meta={meta} onClose={() => setDialog(null)} onDone={onChanged} />}
      {dialog === 'delete' && <DeleteDialog meta={meta} onClose={() => setDialog(null)} onDone={onChanged} onExport={() => void act('export')} />}
    </li>
  );
}

function CardMenu({ onClose, children }: { onClose: () => void; children: preact.ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  usePopover(ref, onClose);
  useEffect(() => ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(), []);
  return (
    <div
      ref={ref}
      role="menu"
      class="sim-popover sim-card-menu"
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const items = [...ref.current!.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')];
        const i = items.indexOf(document.activeElement as HTMLElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }}
    >
      {children}
    </div>
  );
}

function RenameDialog({ meta, onClose, onDone }: { meta: ProjectMeta; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(meta.name);
  const [failed, setFailed] = useState<string | null>(null);
  const submit = async (e: Event) => {
    e.preventDefault();
    if (name.trim() === '') return;
    try {
      await renameProject(meta.id, name.trim());
    } catch (e) {
      return setFailed(failure(e));
    }
    onDone();
    onClose();
  };
  return (
    <Modal label={t.home.rename} onClose={onClose}>
      <form class="sim-modal-form" onSubmit={(e) => void submit(e)}>
        <h2>{t.home.rename}</h2>
        <label class="sim-field">
          <span>{t.home.projectName}</span>
          <input value={name} autofocus aria-invalid={name.trim() === ''} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
        </label>
        <Failed text={failed} />
        <div class="sim-modal-actions">
          <button type="button" class="sim-button" onClick={onClose}>
            {t.sc.cancel}
          </button>
          <button type="submit" class="sim-button sim-primary" disabled={name.trim() === ''}>
            {t.home.renameDo}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Failed({ text }: { text: string | null }) {
  return text === null ? null : (
    <p role="alert" class="sim-bad">
      {text}
    </p>
  );
}

function DeleteDialog({ meta, onClose, onDone, onExport }: { meta: ProjectMeta; onClose: () => void; onDone: () => void; onExport: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <Modal label={t.home.deleteHeading(meta.name)} onClose={onClose}>
      <div class="sim-modal-form">
        <h2>{t.home.deleteHeading(meta.name)}</h2>
        <p>{t.home.deleteText}</p>
        <Failed text={failed} />
        <div class="sim-modal-actions">
          <button type="button" class="sim-button" onClick={onExport}>
            {t.home.exportFirst}
          </button>
          <button type="button" class="sim-button" autofocus onClick={onClose}>
            {t.sc.cancel}
          </button>
          <button
            type="button"
            class="sim-button sim-danger"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void removeProject(meta.id).then(
                () => {
                  onDone();
                  onClose();
                },
                (e: unknown) => {
                  setFailed(failure(e));
                  setBusy(false);
                },
              );
            }}
          >
            {t.home.deleteDo}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function ExampleCard({ options, disabled, onFailed }: { options: HomeOptions; disabled: boolean; onFailed: (line: string) => void }) {
  const [busy, setBusy] = useState(false);
  const example = options.example;
  const devices = example.devices.map((d) => d.name);
  const [copying, setCopying] = useState<{ done: number; of: number } | null>(null);
  // In development another example can stand in (?example=…): the editor has to know which, to fetch its media.
  const which = new URLSearchParams(location.search).get('example');
  const withExample = (u: string) => (which ? `${u}&example=${encodeURIComponent(which)}` : u);
  const copyAnd = (url: (id: string) => string, media: boolean) => {
    setBusy(true);
    void createExampleCopy(example, options.exampleBase, media ? (done, of) => setCopying({ done, of }) : undefined).then(
      (id) => location.assign(withExample(url(id))),
      (e: unknown) => {
        setBusy(false);
        setCopying(null);
        onFailed(failure(e));
      },
    );
  };
  return (
    <li class="sim-card sim-example-card">
      <div class="sim-card-open">
        <Thumbnail project={example} packFor={options.packFor} files={{ url: async (path) => new URL(path, options.exampleBase).href }} />
        <span class="sim-card-name">{example.name}</span>
        <span class="sim-card-facts">
          {t.home.scenes(example.scenes.length)} · {t.home.devices(devices)}
        </span>
        <span class="sim-card-about">{t.home.exampleAbout}</span>
      </div>
      {hasDemo(example) && (
        <button type="button" class="sim-button sim-primary sim-card-action" data-demo disabled={busy || disabled} title={t.home.demoHint} onClick={() => copyAnd((id) => `${editorUrl(id)}&demo`, true)}>
          {t.home.demo}
        </button>
      )}
      <button type="button" class={`sim-button sim-card-action${hasDemo(example) ? '' : ' sim-primary'}`} disabled={busy || disabled} title={t.home.openCopyHint} onClick={() => copyAnd(editorUrl, false)}>
        {t.home.openCopy}
      </button>
      <button type="button" class="sim-button sim-card-action" disabled={busy || disabled} title={t.net.playHint} onClick={() => copyAnd((id) => `?play&project=${encodeURIComponent(id)}`, true)}>
        {t.net.playHere}
      </button>
      {copying && (
        <p class="sim-card-copying" role="status">
          <span>{t.home.copyingToPlay(copying.done, copying.of)}</span>
          <progress max={copying.of} value={copying.done} aria-label={t.home.copyingToPlay(copying.done, copying.of)} />
        </p>
      )}
    </li>
  );
}
