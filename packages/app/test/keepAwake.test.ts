// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { keepScreenOn } from '../src/export/keepAwake.ts';

/** A Wake Lock that counts its locks, and a document whose visibility the test sets. */
function fakes(refuse = false) {
  const locks: { released: boolean; release(): Promise<void> }[] = [];
  const wakeLock = {
    request: async () => {
      if (refuse) throw new DOMException('no', 'NotAllowedError');
      const s = { released: false, release: async () => void (s.released = true) };
      locks.push(s);
      return s;
    },
  };
  const target = new EventTarget();
  const doc = Object.assign(target, { visibilityState: 'visible' as DocumentVisibilityState }) as unknown as Document & { visibilityState: DocumentVisibilityState };
  const show = (state: DocumentVisibilityState) => {
    (doc as { visibilityState: DocumentVisibilityState }).visibilityState = state;
    doc.dispatchEvent(new Event('visibilitychange'));
  };
  return { locks, wakeLock, doc, show };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('the screen kept on while exporting', () => {
  it('takes the lock, takes it again when the page is shown after the system let it go, and lets it go at the end', async () => {
    const f = fakes();
    const stop = keepScreenOn(f.wakeLock, f.doc);
    await tick();
    expect(f.locks).toHaveLength(1);
    // Hidden: the system releases it; visible again: a new one.
    f.locks[0]!.released = true;
    f.show('hidden');
    await tick();
    expect(f.locks).toHaveLength(1);
    f.show('visible');
    await tick();
    expect(f.locks).toHaveLength(2);
    // Visible while it still holds one: no second lock.
    f.show('visible');
    await tick();
    expect(f.locks).toHaveLength(2);
    stop();
    expect(f.locks[1]!.released).toBe(true);
    f.show('visible');
    await tick();
    expect(f.locks).toHaveLength(2);
  });

  it('a lock that arrives after the end is let go at once; a refusal or no Wake Lock leaves the export alone', async () => {
    const f = fakes();
    const stop = keepScreenOn(f.wakeLock, f.doc);
    stop();
    await tick();
    expect(f.locks.every((l) => l.released)).toBe(true);
    const refused = fakes(true);
    const stopRefused = keepScreenOn(refused.wakeLock, refused.doc);
    await tick();
    expect(refused.locks).toHaveLength(0);
    stopRefused();
    expect(() => keepScreenOn(undefined, f.doc)()).not.toThrow();
  });
});
