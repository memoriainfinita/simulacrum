// SPDX-License-Identifier: GPL-3.0-or-later
// Installing the app from Preparar (design of 2026-12-22): Chrome offers its
// prompt through `beforeinstallprompt`, kept from the start so Preparar can
// show a real "Instalar" button; Firefox has no such event, and Preparar says
// how to install from its menu.
import { signal } from '@preact/signals';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** The browser's install prompt, while it may be shown. */
export const installPrompt = signal<InstallPromptEvent | null>(null);
/** Installed from this page: it goes on in the browser tab; the app opens from its icon. */
export const installedHere = signal(false);

let listening = false;

export function listenForInstall(): void {
  if (listening || typeof addEventListener !== 'function') return;
  listening = true;
  addEventListener('beforeinstallprompt', (e) => {
    // Our own button instead of the browser's banner.
    e.preventDefault();
    installPrompt.value = e as InstallPromptEvent;
  });
  addEventListener('appinstalled', () => {
    installPrompt.value = null;
    installedHere.value = true;
  });
}

export async function promptInstall(): Promise<void> {
  const e = installPrompt.peek();
  if (!e) return;
  installPrompt.value = null;
  await e.prompt();
  if ((await e.userChoice).outcome === 'accepted') installedHere.value = true;
}
