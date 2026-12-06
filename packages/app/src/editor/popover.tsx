// SPDX-License-Identifier: GPL-3.0-or-later
// Menus that open under a button of the top bar, and modal dialogs. On a
// phone both come up from the bottom as sheets (editor.css).
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

/** Closes on Escape or a press outside, and gives the focus back. */
export function usePopover(ref: { current: HTMLElement | null }, onClose: () => void): void {
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button:not(:disabled), input')?.focus();
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
    };
  }, []);
}

/**
 * Focuses an element once a modal dialog being closed is gone: while it is open
 * the rest of the page is inert, and closing it hands the focus back to what
 * was focused before it opened, which may no longer exist.
 */
export function focusAfterModal(find: () => HTMLElement | null): void {
  setTimeout(() => find()?.focus(), 0);
}

/** A modal dialog: the rest of the editor waits; Escape or a press outside closes it. */
export function Modal({ label, onClose, children, wide }: { label: string; onClose: () => void; children: ComponentChildren; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      class={wide ? 'sim-modal sim-modal-wide' : 'sim-modal'}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {children}
    </dialog>
  );
}
