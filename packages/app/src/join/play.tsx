// SPDX-License-Identifier: GPL-3.0-or-later
// ?play&project=<id>[&mute]: "Un solo aparato, sin operador" (board BB). The
// project kept in this browser, its scene and device chosen here, Preparar,
// and on entering the clock starts by itself.
import { render } from 'preact';
import { effect } from '@preact/signals';
import { loadProject } from '@simulacrum/core';
import { t } from '../i18n.ts';
import { readProjectJson } from '../ports/projects.ts';
import { applySettings, loadSettings, settings } from '../settings.ts';
import { usePhone } from '../system/usePhone.ts';
import { CannotOpen } from '../editor/CannotOpen.tsx';
import { LocalActor } from './actorSource.ts';
import { ActorPrepare } from './Prepare.tsx';
import '../editor/editor.css';
import '../home/home.css';

function PlayPage({ actor, muted }: { actor: LocalActor; muted: boolean }) {
  const phone = usePhone();
  return (
    <main class="sim-join" data-phone={phone ? '' : undefined}>
      <header class="sim-join-head">
        <a class="sim-button" href="./">
          {t.proj.home}
        </a>
        <h1>{t.net.playTitle}</h1>
      </header>
      <section class="sim-join-body">
        <p class="sim-muted-text">{actor.projectData.name}</p>
        <ActorPrepare actor={actor} muted={muted} />
      </section>
    </main>
  );
}

export async function startPlay(root: HTMLElement): Promise<void> {
  document.documentElement.lang = t.locale;
  document.title = `${t.net.playTitle} · simulacrum`;
  effect(() => applySettings(settings.value));
  const q = new URLSearchParams(location.search);
  const id = q.get('project');
  const stored = id ? await readProjectJson(id).catch(() => null) : null;
  const loaded = stored === null ? null : loadProject(stored);
  if (!loaded || loaded.status !== 'ok') {
    render(<CannotOpen reason={loaded?.status === 'newer' ? { code: 'newer', version: loaded.version } : { code: 'notFound' }} />, root);
    return;
  }
  document.title = `${loaded.value.name} · simulacrum`;
  render(<PlayPage actor={new LocalActor(loaded.value)} muted={q.has('mute')} />, root);
  await loadSettings();
}
