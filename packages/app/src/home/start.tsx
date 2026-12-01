// SPDX-License-Identifier: GPL-3.0-or-later
// Inicio's entry: loaded at the root, like the editor with ?editor, so the
// actor never parses it.
import { render } from 'preact';
import { effect } from '@preact/signals';
import { t } from '../i18n.ts';
import { applySettings, loadSettings, settings } from '../settings.ts';
import { Home, type HomeOptions } from './Home.tsx';
import '../editor/editor.css';
import './home.css';

export async function startHome(root: HTMLElement, options: HomeOptions): Promise<void> {
  document.documentElement.lang = t.locale;
  document.title = 'simulacrum';
  effect(() => applySettings(settings.value));
  render(<Home options={options} />, root);
  await loadSettings();
}
