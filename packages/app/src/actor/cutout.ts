// SPDX-License-Identifier: GPL-3.0-or-later
// The real screen's cutout (decision of mykl, 2026-12-21: as a real phone).
// The scene's background stays full screen; the system layers keep their
// content clear of the camera's hole; the editor marks it and warns of what
// falls under it. Measured from the browser's safe-area insets, which need
// `viewport-fit=cover` (index.html).
import { signal } from '@preact/signals';
import { NO_INSETS, type Insets } from './geometry.ts';

/** The real screen's safe-area insets, in CSS pixels, kept up to date while something watches. */
export const insets = signal<Insets>(NO_INSETS);
/** What the cutout covers of this device's screen, in profile coordinates, as the stage last drew it; null before. */
export const measuredHole = signal<Insets | null>(null);

function measure(): Insets {
  // Tests stand in for a phone's cutout (a desktop browser has none).
  const fake = import.meta.env.DEV ? (globalThis as { simTestInsets?: Insets }).simTestInsets : undefined;
  if (fake) return fake;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
  document.body.append(probe);
  const s = getComputedStyle(probe);
  const px = (v: string) => Number.parseFloat(v) || 0;
  const r = { top: px(s.paddingTop), right: px(s.paddingRight), bottom: px(s.paddingBottom), left: px(s.paddingLeft) };
  probe.remove();
  return r;
}

let watchers = 0;
let stop: (() => void) | null = null;

/** Keeps `insets` current (rotation, full screen, resizes) while the returned function is not called. */
export function watchInsets(): () => void {
  if (watchers++ === 0) {
    const update = () => {
      const next = measure();
      const now = insets.peek();
      if (next.top !== now.top || next.right !== now.right || next.bottom !== now.bottom || next.left !== now.left) insets.value = next;
    };
    update();
    // The insets change a moment after the resize on some phones: once more on the next frame.
    const on = () => {
      update();
      requestAnimationFrame(update);
    };
    addEventListener('resize', on);
    screen.orientation?.addEventListener?.('change', on);
    document.addEventListener('fullscreenchange', on);
    stop = () => {
      removeEventListener('resize', on);
      screen.orientation?.removeEventListener?.('change', on);
      document.removeEventListener('fullscreenchange', on);
    };
  }
  return () => {
    if (--watchers === 0) {
      stop?.();
      stop = null;
    }
  };
}
