// SPDX-License-Identifier: GPL-3.0-or-later
// Keeps an operator's screen on (board AW): asked when the page shows, again
// whenever it comes back to the front, and again with "Reintentar". False when
// the browser refuses it or has no way to: the screen may turn off.
import { useEffect, useState } from 'preact/hooks';

interface Sentinel {
  released: boolean;
  addEventListener(type: 'release', cb: () => void): void;
}

type WakeLockApi = { request(type: 'screen'): Promise<Sentinel> };

export function useScreenAwake(): { awake: boolean | null; retry: () => void } {
  const [awake, setAwake] = useState<boolean | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const api = (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock;
    if (!api) {
      setAwake(false);
      return;
    }
    let sentinel: Sentinel | null = null;
    let gone = false;
    const ask = async () => {
      if (document.visibilityState !== 'visible' || (sentinel && !sentinel.released)) return;
      try {
        const s = await api.request('screen');
        if (gone) return;
        sentinel = s;
        setAwake(true);
        // The system lets go when the page is hidden; it is asked again when it shows.
        s.addEventListener('release', () => document.visibilityState === 'visible' && !gone && setAwake(false));
      } catch {
        if (!gone) setAwake(false);
      }
    };
    void ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', ask);
    };
  }, [attempt]);
  return { awake, retry: () => setAttempt((n) => n + 1) };
}
