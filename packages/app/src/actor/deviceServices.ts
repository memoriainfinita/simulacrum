// SPDX-License-Identifier: GPL-3.0-or-later
// What the real device must do so it passes for the fictional one:
// full screen, screen kept on, orientation fixed and, on PC, the keyboard
// kept from the system's shortcuts. Browsers grant these only from a user
// gesture, so they are asked on the first touch or key, and again on any
// later one if the system took them back (full screen left by a swipe).
// The touch is taken on release: on Android a finger's pointerdown does not
// count as a user gesture, its pointerup does. By then the tap has been read,
// so the layout moving as full screen enters does not turn it into a swipe.
import { signal } from '@preact/signals';

export interface ServicesStatus {
  fullscreen: boolean;
  wakeLock: boolean;
  orientation: boolean;
  keyboardLock: boolean;
  sound: boolean;
  /** Opened as the installed app, not in a browser tab. Read once at start, before any full screen of ours. */
  installed: boolean;
  /** The browser has CloseWatcher (a way to receive Back). */
  closeWatcher: boolean;
}

/** Full screen given by the installed app's display mode, not by requestFullscreen. */
function systemFullscreen(): boolean {
  return document.fullscreenElement === null && matchMedia('(display-mode: fullscreen)').matches;
}

function startedInstalled(): boolean {
  return matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
}

interface WakeLockSentinelLike {
  released: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', fn: () => void): void;
}

export class DeviceServices {
  readonly status = signal<ServicesStatus>({
    fullscreen: false,
    wakeLock: false,
    orientation: false,
    keyboardLock: false,
    sound: false,
    installed: startedInstalled(),
    closeWatcher: 'CloseWatcher' in globalThis,
  });
  private wake: WakeLockSentinelLike | null = null;
  private readonly off: (() => void)[] = [];

  constructor(
    private readonly options: {
      orientation: 'portrait' | 'landscape';
      pc: boolean;
      /** Starts the audio output; must run inside the gesture. */
      unlockSound: () => Promise<void> | void;
      /** Ask on any touch or key (the simulation); off in Preparar, where each check has its button. */
      onAnyGesture?: boolean;
    },
  ) {
    this.set({ fullscreen: document.fullscreenElement !== null || systemFullscreen() });
    const gesture = () => void this.enter();
    const visible = () => {
      if (document.visibilityState === 'visible' && this.status.value.wakeLock && (!this.wake || this.wake.released)) void this.keepAwake();
    };
    const fs = () => {
      const on = document.fullscreenElement !== null || systemFullscreen();
      // Leaving full screen drops the orientation lock too (Chrome for Android): ask again on the next gesture.
      this.set(on ? { fullscreen: true } : { fullscreen: false, orientation: false });
    };
    if (options.onAnyGesture !== false) {
      addEventListener('pointerup', gesture, { capture: true });
      addEventListener('keydown', gesture, { capture: true });
      this.off.push(
        () => removeEventListener('pointerup', gesture, { capture: true }),
        () => removeEventListener('keydown', gesture, { capture: true }),
      );
    }
    document.addEventListener('visibilitychange', visible);
    document.addEventListener('fullscreenchange', fs);
    this.off.push(
      () => document.removeEventListener('visibilitychange', visible),
      () => document.removeEventListener('fullscreenchange', fs),
    );
  }

  dispose(): void {
    for (const f of this.off.splice(0)) f();
    void this.wake?.release().catch(() => {});
    this.wake = null;
  }

  private set(patch: Partial<ServicesStatus>): void {
    this.status.value = { ...this.status.value, ...patch };
  }

  /** Everything at once, from a user gesture. Each part fails on its own. */
  async enter(): Promise<void> {
    const sound = Promise.resolve(this.options.unlockSound()).then(
      () => this.set({ sound: true }),
      () => {},
    );
    // Only on phones and tablets opened as the installed app: on PC, F11 also matches the display
    // mode, and Keyboard Lock needs the browser's own full screen.
    if (!this.options.pc && this.status.value.installed && systemFullscreen()) {
      // Installed with display "fullscreen": the system already hides its bars. Asking the
      // browser for its own full screen on top would make the first Back leave it, not reach the flow.
      this.set({ fullscreen: true });
    } else if (document.fullscreenElement === null && document.fullscreenEnabled) {
      try {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        this.set({ fullscreen: true });
      } catch {
        this.set({ fullscreen: false });
      }
    }
    await Promise.all([sound, this.lockOrientation(), this.keepAwake(), this.lockKeyboard()]);
  }

  private async lockOrientation(): Promise<void> {
    if (this.options.pc || this.status.value.orientation) return;
    const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    try {
      // Only allowed in full screen, and only on phones and tablets.
      await o.lock?.(this.options.orientation);
      this.set({ orientation: true });
    } catch {
      this.set({ orientation: false });
    }
  }

  private async keepAwake(): Promise<void> {
    if (this.wake && !this.wake.released) return;
    const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } }).wakeLock;
    if (!wl) return;
    try {
      this.wake = await wl.request('screen');
      this.set({ wakeLock: true });
      // The system drops it when the page is hidden; `visible` takes it again.
      this.wake.addEventListener('release', () => this.set({ wakeLock: document.visibilityState === 'hidden' && this.status.value.wakeLock }));
    } catch {
      this.set({ wakeLock: false });
    }
  }

  private async lockKeyboard(): Promise<void> {
    if (!this.options.pc || this.status.value.keyboardLock || document.fullscreenElement === null) return;
    const kb = (navigator as Navigator & { keyboard?: { lock(keys?: string[]): Promise<void> } }).keyboard;
    if (!kb) return;
    try {
      // Chromium, in full screen: Escape, Alt+Tab and the like reach the flow.
      await kb.lock();
      this.set({ keyboardLock: true });
    } catch {
      this.set({ keyboardLock: false });
    }
  }
}
