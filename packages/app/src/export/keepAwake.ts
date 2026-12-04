// SPDX-License-Identifier: GPL-3.0-or-later
// The screen stays on while a video is exported: the frames are drawn only
// while the tab is visible, and a phone's screen going off would pause it.

interface Sentinel {
  released: boolean;
  release(): Promise<void>;
}

interface WakeLock {
  request(type: 'screen'): Promise<Sentinel>;
}

/**
 * Keeps the screen on until the returned function is called. The system lets
 * the lock go when the page is hidden; it is asked for again when the page is
 * visible. Where the browser has no Wake Lock, or refuses it, nothing happens.
 */
export function keepScreenOn(wakeLock: WakeLock | undefined = (navigator as Navigator & { wakeLock?: WakeLock }).wakeLock, doc: Document = document): () => void {
  if (!wakeLock) return () => {};
  let sentinel: Sentinel | null = null;
  let done = false;
  const take = async () => {
    if (done || doc.visibilityState !== 'visible' || (sentinel && !sentinel.released)) return;
    try {
      const s = await wakeLock.request('screen');
      if (done) void s.release().catch(() => {});
      else sentinel = s;
    } catch {
      // Refused (no user gesture, battery saver): the export still runs.
    }
  };
  const onVisible = () => void take();
  doc.addEventListener('visibilitychange', onVisible);
  void take();
  return () => {
    done = true;
    doc.removeEventListener('visibilitychange', onVisible);
    if (sentinel && !sentinel.released) void sentinel.release().catch(() => {});
    sentinel = null;
  };
}
