// SPDX-License-Identifier: GPL-3.0-or-later
// The actor's page: the stage with its input, and the menu the hidden gesture opens.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ReadonlySignal } from '@preact/signals';
import type { SystemPack } from '@simulacrum/core';
import { mayOfferUpdate } from '../sw/logic.ts';
import type { ApplyUpdate } from '../sw/register.ts';
import { t } from '../i18n.ts';
import type { MediaFiles } from '../ports/mediaFiles.ts';
import type { ActorHost } from './host.ts';
import { InputController } from './input.ts';
import { Stage } from './stage.tsx';

export function ActorApp({
  host,
  pack,
  files,
  onExit,
  onRePair = null,
  update,
  closeWatcher = false,
}: {
  host: ActorHost;
  pack: SystemPack | null;
  files: MediaFiles;
  onExit: () => void;
  /** Joined and without the central (board AV): read its code here, without leaving. */
  onRePair?: (() => void) | null;
  /** A new version waiting to be accepted. */
  update: ReadonlySignal<ApplyUpdate | null>;
  closeWatcher?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState<InputController | null>(null);
  useEffect(() => {
    const c = new InputController(host, root.current!, { closeWatcher });
    setInput(c);
    return () => c.dispose();
  }, [host, closeWatcher]);
  const apply = update.value;
  return (
    <div ref={root} style={{ position: 'fixed', inset: 0 }}>
      <Stage
        host={host}
        pack={pack}
        files={files}
        pressed={input?.pressed.value ?? null}
        pressedKey={input?.pressedKey.value ?? null}
        notificationPressed={input?.notificationPressed.value ?? false}
      />
      {input?.menuOpen.value && (
        <ActorMenu
          onRestart={() => {
            input.closeMenu();
            host.input({ type: 'restartTake' });
          }}
          onExit={() => {
            input.closeMenu();
            onExit();
          }}
          onCancel={() => input.closeMenu()}
          onUpdate={apply && mayOfferUpdate(true, host.frame.value?.state.clock.running ?? false) ? apply : null}
          onRePair={
            onRePair &&
            (() => {
              input.closeMenu();
              onRePair();
            })
          }
        />
      )}
    </div>
  );
}

export function ActorMenu({ onRestart, onExit, onCancel, onUpdate, onRePair }: { onRestart: (() => void) | null; onExit: () => void; onCancel: () => void; onUpdate: (() => void) | null; onRePair: (() => void) | null }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => list.current?.querySelector('button')?.focus(), []);
  const button = { display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start', textAlign: 'start', width: '100%', padding: '16px 18px', borderRadius: '12px', border: '1px solid #3a4560', background: '#1b2337', color: '#eef0f4', font: '600 17px system-ui, sans-serif', cursor: 'pointer' } as const;
  const hint = { font: '400 13px system-ui, sans-serif', color: '#b4bccb' } as const;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="actor-menu-title"
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.78)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', zIndex: 10 }}
    >
      <div ref={list} style={{ width: 'min(420px, 100%)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <h2 id="actor-menu-title" style={{ margin: '0 0 4px', font: '600 15px system-ui, sans-serif', color: '#b4bccb' }}>
          {t.menuTitle}
        </h2>
        {/* Out of the scene (the rest screen) there is no take to restart. */}
        {onRestart && (
          <button type="button" style={button} onClick={onRestart}>
            {t.restartTake}
            <span style={hint}>{t.restartTakeHint}</span>
          </button>
        )}
        {onRePair && (
          <button type="button" style={button} onClick={onRePair}>
            {t.rePair}
            <span style={hint}>{t.rePairHint}</span>
          </button>
        )}
        <button type="button" style={button} onClick={onExit}>
          {t.exit}
          <span style={hint}>{t.exitHint}</span>
        </button>
        {onUpdate && (
          <button type="button" style={button} onClick={onUpdate}>
            {t.update}
            <span style={hint}>{t.updateHint}</span>
          </button>
        )}
        <button type="button" style={{ ...button, background: 'transparent', alignItems: 'center' }} onClick={onCancel}>
          {t.cancel}
        </button>
      </div>
    </div>
  );
}
