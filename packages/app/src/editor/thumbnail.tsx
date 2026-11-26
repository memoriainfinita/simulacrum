// SPDX-License-Identifier: GPL-3.0-or-later
// A screen drawn still and small, with the actor's own drawing code: what the
// map shows is what the device shows at 00:00 of that screen.
import { createContext as createPreactContext } from 'preact';
import { memo } from 'preact/compat';
import { useContext, useMemo } from 'preact/hooks';
import { createContext, createDeviceState, frameView, type EngineContext, type Screen, type SystemPack } from '@simulacrum/core';
import { ScreenView } from '../actor/stage.tsx';
import type { DrawContext } from '../actor/elements.tsx';
import { fit } from '../actor/geometry.ts';
import { role } from '../actor/styles.ts';
import type { MediaFiles } from '../ports/mediaFiles.ts';

export interface StillBase {
  ctx: EngineContext;
  pack: SystemPack | null;
  files: MediaFiles;
}

/** What every thumbnail of one map shares: the flow's indexes, the pack and the files. */
export const StillContext = createPreactContext<StillBase | null>(null);

export function stillBase(project: Parameters<typeof createContext>[0], sceneId: string, deviceId: string, pack: SystemPack | null, files: MediaFiles): StillBase | null {
  try {
    return { ctx: createContext(project, sceneId, deviceId), pack, files };
  } catch {
    return null;
  }
}

const noop = () => {};

function draw(base: StillBase, screen: Screen): DrawContext {
  const state = createDeviceState(base.ctx, { mode: 'preview', autoStart: false, startScreenId: screen.id, centralUs: 0 });
  const view = frameView(base.ctx, state, 0);
  return {
    ctx: base.ctx,
    state,
    centralUs: 0,
    pack: base.pack,
    files: base.files,
    playing: false,
    videos: new Map(),
    fiction: view.fiction,
    raise: noop,
    muted: true,
    pressed: null,
  };
}

/** The screen fitted into a box of `width` × `height`. */
export const ScreenStill = memo(function ScreenStill({ screen, width, height }: { screen: Screen; width: number; height: number }) {
  const base = useContext(StillContext);
  const d = useMemo(() => (base ? draw(base, screen) : null), [base, screen]);
  if (!base || !d) return <div class="sim-still" style={{ width: `${width}px`, height: `${height}px` }} />;
  const { width: W, height: H } = base.ctx.device.profile;
  const f = fit(W, H, width, height);
  return (
    <div class="sim-still" aria-hidden="true" style={{ width: `${width}px`, height: `${height}px` }}>
      <div
        inert
        style={{
          position: 'absolute',
          left: `${f.x}px`,
          top: `${f.y}px`,
          width: `${W}px`,
          height: `${H}px`,
          transformOrigin: '0 0',
          transform: `scale(${f.scale})`,
          overflow: 'hidden',
          background: screen.kind === 'overlay' ? 'transparent' : role(base.pack, 'color.background', '#000'),
          pointerEvents: 'none',
        }}
      >
        <ScreenView screen={screen} d={d} />
      </div>
    </div>
  );
});
