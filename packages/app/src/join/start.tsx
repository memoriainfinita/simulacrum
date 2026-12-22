// SPDX-License-Identifier: GPL-3.0-or-later
// ?join[&as=actor|operator][&local&win=<id>][#<offer code>]: the page of a device joining a scene;
// `local` for an output window the central opened in this browser (board AI).
import { render } from 'preact';
import { effect } from '@preact/signals';
import { t } from '../i18n.ts';
import { applySettings, loadSettings, settings } from '../settings.ts';
import '../editor/editor.css';
import '../home/home.css';
import { JoinPage } from './JoinPage.tsx';
import type { BecomeCentral } from '../net/handoff.ts';
import type { ReturnRecord } from '../net/rejoin.ts';

export async function startJoin(root: HTMLElement, becomeCentral: BecomeCentral, rejoin: ReturnRecord | null = null): Promise<void> {
  document.documentElement.lang = t.locale;
  document.title = `${t.net.joinTitle} · simulacrum`;
  effect(() => applySettings(settings.value));
  const q = new URLSearchParams(location.search);
  const as = q.get('as');
  const code = location.hash.length > 1 ? decodeURIComponent(location.hash.slice(1)) : null;
  render(<JoinPage initialCode={code} initialRole={as === 'actor' || as === 'operator' ? as : null} muted={q.has('mute')} local={q.has('local')} becomeCentral={becomeCentral} rejoin={rejoin} />, root);
  await loadSettings();
}
