// SPDX-License-Identifier: GPL-3.0-or-later
// The rest screen's hidden gesture (boards AV, AW): the same corner, hold and
// keys as the device's simulation open the actor's menu, with what makes sense
// out of the scene: Reemparejar when the central is gone, and Salir.
import { useEffect, useState } from 'preact/hooks';
import type { Device } from '@simulacrum/core';
import { ActorMenu } from './ActorApp.tsx';

type Gesture = Device['simulation']['hiddenGesture'];

/** When the rest screen has no device to read it from. */
const FALLBACK: Gesture = { corner: 'topRight', holdUs: 2_000_000, sizePx: 64, keys: [] };

export function RestMenu({ gesture, onExit, onRePair }: { gesture: Gesture | null; onExit: () => void; onRePair: (() => void) | null }) {
  const g = gesture ?? FALLBACK;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const start = () => {
      stop();
      timer = setTimeout(() => setOpen(true), g.holdUs / 1000);
    };
    // The rest screen fills the window: the corner is measured on it.
    const inCorner = (x: number, y: number) => {
      const left = g.corner === 'topLeft' || g.corner === 'bottomLeft';
      const top = g.corner === 'topLeft' || g.corner === 'topRight';
      return (left ? x <= g.sizePx : x >= innerWidth - g.sizePx) && (top ? y <= g.sizePx : y >= innerHeight - g.sizePx);
    };
    const down = (e: PointerEvent) => (inCorner(e.clientX, e.clientY) ? start() : stop());
    const move = (e: PointerEvent) => timer && !inCorner(e.clientX, e.clientY) && stop();
    const held = new Set<string>();
    const keys = () => (g.keys.length > 0 && g.keys.every((k) => held.has(k)) ? start() : stop());
    const keyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      held.add(e.key);
      keys();
    };
    const keyUp = (e: KeyboardEvent) => {
      held.delete(e.key);
      keys();
    };
    addEventListener('pointerdown', down);
    addEventListener('pointermove', move);
    addEventListener('pointerup', stop);
    addEventListener('pointercancel', stop);
    addEventListener('keydown', keyDown);
    addEventListener('keyup', keyUp);
    return () => {
      stop();
      removeEventListener('pointerdown', down);
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', stop);
      removeEventListener('pointercancel', stop);
      removeEventListener('keydown', keyDown);
      removeEventListener('keyup', keyUp);
    };
  }, [open, g.corner, g.holdUs, g.sizePx, g.keys.join('\n')]);
  if (!open) return null;
  return (
    <ActorMenu
      onRestart={null}
      onExit={() => (setOpen(false), onExit())}
      onCancel={() => setOpen(false)}
      onUpdate={null}
      onRePair={onRePair && (() => (setOpen(false), onRePair()))}
    />
  );
}
