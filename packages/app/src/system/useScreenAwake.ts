// SPDX-License-Identifier: GPL-3.0-or-later
// Keeps an operator's screen on (board AW): asked when the page shows, again
// whenever it comes back to the front, and again with "Reintentar". False when
// the browser refuses it or has no way to: the screen may turn off.
import { useEffect, useState } from 'preact/hooks';

export interface Sentinel {
  released: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', cb: () => void): void;
}

export type WakeLockApi = { request(type: 'screen'): Promise<Sentinel> };

/** What `holdScreenAwake` needs of the page. */
export interface AwakePage {
  visible(): boolean;
  onVisibility(cb: () => void): () => void;
}

/**
 * Asks for the lock now and whenever the page shows again; reports whether the
 * screen is held. The returned function lets the lock go, also one still being
 * asked for.
 */
export function holdScreenAwake(api: WakeLockApi | undefined, page: AwakePage, report: (awake: boolean) => void): () => void {
  if (!api) {
    report(false);
    return () => {};
  }
  let sentinel: Sentinel | null = null;
  let gone = false;
  const ask = async () => {
    if (!page.visible() || (sentinel && !sentinel.released)) return;
    try {
      const s = await api.request('screen');
      if (gone) {
        void s.release().catch(() => {});
        return;
      }
      sentinel = s;
      report(true);
      // The system lets go when the page is hidden; it is asked again when it shows.
      s.addEventListener('release', () => page.visible() && !gone && report(false));
    } catch {
      if (!gone) report(false);
    }
  };
  void ask();
  const off = page.onVisibility(() => void ask());
  return () => {
    gone = true;
    off();
    if (sentinel && !sentinel.released) void sentinel.release().catch(() => {});
  };
}

const documentPage: AwakePage = {
  visible: () => document.visibilityState === 'visible',
  onVisibility: (cb) => {
    document.addEventListener('visibilitychange', cb);
    return () => document.removeEventListener('visibilitychange', cb);
  },
};

export function useScreenAwake(): { awake: boolean | null; retry: () => void } {
  const [awake, setAwake] = useState<boolean | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(
    () => holdScreenAwake((navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock, documentPage, setAwake),
    [attempt],
  );
  return { awake, retry: () => setAttempt((n) => n + 1) };
}
