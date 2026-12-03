// SPDX-License-Identifier: GPL-3.0-or-later
// Shooting layers (boards K and AK), over the whole real screen and above the
// scene: the tracking image, then the calibration's colour temperature and
// brightness. They are for the camera only: everything here sits under
// `[data-shoot]`, which the clean video leaves out, apart from the flow's own
// brightness (`setBrightness`), which is fiction and drawn with the scene.
import type { CSSProperties } from 'preact';
import { KELVIN, NEUTRAL_IMAGE, type Calibration, type Device, type EngineContext, type Tracking } from '@simulacrum/core';
import type { MediaFiles } from '../ports/mediaFiles.ts';
import { useMediaUrl } from './media.ts';

/** What the camera sees on top of the scene; the operator changes it live. */
export interface ShootState {
  tracking: boolean;
  colorTemperatureK: number;
  brightness: number;
}

export function initialShoot(device: Pick<Device, 'tracking' | 'calibration'>): ShootState {
  const image: Pick<Calibration, 'colorTemperatureK' | 'brightness'> = device.calibration ?? NEUTRAL_IMAGE;
  return { tracking: device.tracking?.enabled ?? false, colorTemperatureK: image.colorTemperatureK, brightness: image.brightness };
}

/**
 * Colour of a black body at `k` kelvin, as 0..255 channels (the usual fit of
 * the Planckian locus by Tanner Helland, good to about 1 % in this range).
 */
function blackBody(k: number): [number, number, number] {
  const t = k / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const clamp = (x: number) => Math.max(0, Math.min(255, x));
  return [clamp(r), clamp(g), clamp(b)];
}

/**
 * The multiply colour that moves the screen's white from neutral (6500 K) to
 * `k`: each channel relative to neutral, scaled so the strongest stays 1.
 * Multiplying can only take light away, which is what a correction filter does.
 */
export function temperatureTint(k: number): [number, number, number] {
  const kk = Math.max(KELVIN.min, Math.min(KELVIN.max, k));
  const at = blackBody(kk);
  const ref = blackBody(KELVIN.neutral);
  const rel = at.map((c, i) => c / ref[i]!) as [number, number, number];
  const top = Math.max(...rel);
  return rel.map((c) => Math.round((c / top) * 255)) as [number, number, number];
}

const cover: CSSProperties = { position: 'absolute', inset: 0, pointerEvents: 'none' };

export function ShootLayers({ ctx, files, state, slate }: { ctx: EngineContext; files: MediaFiles; state: ShootState; slate: boolean }) {
  const tracking = ctx.device.tracking;
  // The slate must reach the camera: tracking waits until it ends.
  const showTracking = state.tracking && tracking !== undefined && !slate;
  const neutral = state.colorTemperatureK === KELVIN.neutral;
  if (!showTracking && neutral && state.brightness >= 1) return null;
  const [r, g, b] = temperatureTint(state.colorTemperatureK);
  return (
    <div data-shoot aria-hidden="true" style={cover}>
      {showTracking && <TrackingImage ctx={ctx} files={files} tracking={tracking} />}
      {!neutral && <div data-shoot-temperature style={{ ...cover, background: `rgb(${r}, ${g}, ${b})`, mixBlendMode: 'multiply' }} />}
      {state.brightness < 1 && <div data-shoot-brightness style={{ ...cover, background: '#000', opacity: 1 - Math.max(0, state.brightness) }} />}
    </div>
  );
}

const SIZES: Record<Tracking['fit'], string> = { cover: 'cover', contain: 'contain', stretch: '100% 100%', tile: '' };

function TrackingImage({ ctx, files, tracking }: { ctx: EngineContext; files: MediaFiles; tracking: Tracking }) {
  return <TrackingLayer url={useMediaUrl(ctx, files, tracking.imageMediaId)} tracking={tracking} />;
}

/** The tracking image (`url`), or the generated cross markers without one, inside the margin. */
export function TrackingLayer({ url, tracking }: { url: string | null; tracking: Tracking }) {
  const inset = `${tracking.margin * 100}cqmin`;
  const content: CSSProperties = { position: 'absolute', inset, filter: tracking.brightness < 1 ? `brightness(${tracking.brightness})` : undefined };
  return (
    <div data-tracking style={{ ...cover, background: tracking.background, containerType: 'size' }}>
      {url ? (
        <div
          style={{
            ...content,
            backgroundImage: `url("${url}")`,
            backgroundRepeat: tracking.fit === 'tile' ? 'repeat' : 'no-repeat',
            backgroundPosition: 'center',
            backgroundSize: tracking.fit === 'tile' ? `calc(25cqmin * ${tracking.scale})` : SIZES[tracking.fit],
            transform: tracking.fit !== 'tile' && tracking.scale !== 1 ? `scale(${tracking.scale})` : undefined,
          }}
        />
      ) : (
        <Markers style={content} tracking={tracking} />
      )}
    </div>
  );
}

const CROSS = '#f2f2f2';

/** A cross of the generated pattern, centred on its point. */
function cross(size: string): string {
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 26 26'><path d='M12 0h2v26h-2zM0 12h26v2H0z' fill='${CROSS}'/></svg>`)}") center / ${size} ${size} no-repeat`;
}

/** Crosses at the corners, the middles of the sides and the centre; a grid of them in Mosaico. */
function Markers({ style, tracking }: { style: CSSProperties; tracking: Tracking }) {
  const size = `calc(8cqmin * ${tracking.scale})`;
  if (tracking.fit === 'tile') {
    // One cross in the middle of each 20 % tile, 8 % wide, as in the grid.
    const step = `calc(20cqmin * ${tracking.scale})`;
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><path d='M48.5 30h3v40h-3zM30 48.5h40v3H30z' fill='${CROSS}'/></svg>`;
    return <div data-markers="tile" style={{ ...style, background: `url("data:image/svg+xml,${encodeURIComponent(svg)}") center / ${step} ${step} repeat` }} />;
  }
  const at = [0, 50, 100];
  return (
    <div data-markers="grid" style={{ ...style, containerType: 'size' }}>
      {at.flatMap((y) =>
        at.map((x) => (
          <span
            key={`${x}-${y}`}
            style={{
              position: 'absolute',
              width: size,
              height: size,
              left: `calc(${x}% - ${size} * ${x / 100})`,
              top: `calc(${y}% - ${size} * ${y / 100})`,
              background: cross('100%'),
            }}
          />
        )),
      )}
    </div>
  );
}
