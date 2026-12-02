// SPDX-License-Identifier: GPL-3.0-or-later
// ?join[&as=actor|operator][#<offer code>]: the page of a device joining a scene.
import { render } from 'preact';
import { effect } from '@preact/signals';
import { t } from '../i18n.ts';
import { applySettings, loadSettings, settings } from '../settings.ts';
import '../editor/editor.css';
import '../home/home.css';
import { JoinPage } from './JoinPage.tsx';

export async function startJoin(root: HTMLElement): Promise<void> {
  document.documentElement.lang = t.locale;
  document.title = `${t.net.joinTitle} · simulacrum`;
  effect(() => applySettings(settings.value));
  const q = new URLSearchParams(location.search);
  const as = q.get('as');
  const code = location.hash.length > 1 ? decodeURIComponent(location.hash.slice(1)) : null;
  render(<JoinPage initialCode={code} initialRole={as === 'actor' || as === 'operator' ? as : null} muted={q.has('mute')} />, root);
  await loadSettings();
}
