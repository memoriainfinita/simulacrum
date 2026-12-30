// SPDX-License-Identifier: GPL-3.0-or-later
// The nine element types, drawn from the state at one instant. Every element
// carries data-element with its id: input finds the target from there. They
// are real controls with accessible names so a screen reader can follow.
import type { CSSProperties } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import {
  conversationView,
  fieldText,
  isVisible,
  renderText,
  type DeviceState,
  type Element,
  type EngineContext,
  type Notice,
  type SystemPack,
  notice,
} from '@simulacrum/core';
import { componentFor, PartView, type Slots } from '../system/part.tsx';
import { packFileUrl } from '../system/fonts.ts';
import type { MediaFiles } from '../ports/mediaFiles.ts';
import { useMediaUrl } from './media.ts';
import { elementCss, readableOn, role } from './styles.ts';

export interface DrawContext {
  ctx: EngineContext;
  state: DeviceState;
  centralUs: number;
  pack: SystemPack | null;
  files: MediaFiles;
  /** Scene clock running and past 00:00: videos play. */
  playing: boolean;
  /** Videos that should be playing, by element, with their position. */
  videos: Map<string, { offsetUs: number; loop: boolean }>;
  /** Time and date of the fiction now, formatted. */
  fiction: { time: string; date: string };
  /** Reports a notice to this device's panel and the operator. */
  raise: (n: Notice) => void;
  /** Silent output (videos too). */
  muted: boolean;
  /** Element held down right now (input draws it pressed). */
  pressed: string | null;
  /**
   * The clean video: videos do not play, each frame puts them at its instant
   * and adds the wait for that picture here.
   */
  seeks?: Set<Promise<void>>;
  /**
   * The focused conversation and how much of its bottom the emulated keyboard
   * covers: it gets shorter by that much, so its composer stays above the
   * keyboard and the rest of the screen does not move (2026-12-24).
   */
  keyboardCover?: { elementId: string; px: number };
}

const frameCss = (el: Element): CSSProperties => ({
  position: 'absolute',
  left: `${el.frame.x}px`,
  top: `${el.frame.y}px`,
  width: `${el.frame.w}px`,
  height: `${el.frame.h}px`,
  boxSizing: 'border-box',
});

export function ElementView({ el, screenId, d }: { el: Element; screenId: string; d: DrawContext }) {
  if (!isVisible(d.state, el)) return null;
  const custom = elementCss(d.pack, el.style);
  const base: CSSProperties = { ...frameCss(el), font: role(d.pack, 'typography.body', '16px system-ui, sans-serif'), color: role(d.pack, 'color.text', '#fff') };
  const text = (segments: Parameters<typeof renderText>[2]) => renderText(d.ctx, d.state, segments, d.centralUs, screenId);
  const pressed = d.pressed === el.id;
  const common = { 'data-element': el.id, 'data-type': el.type };
  switch (el.type) {
    case 'image':
      return <ImageElement el={el} d={d} style={{ ...base, ...custom }} common={common} />;
    case 'text':
      return (
        <div {...common} style={{ ...base, whiteSpace: 'pre-wrap', overflow: 'hidden', ...custom }}>
          {text(el.content)}
        </div>
      );
    case 'button': {
      const label = text(el.label);
      return (
        <button
          {...common}
          type="button"
          tabIndex={-1}
          style={{
            ...base,
            border: 'none',
            margin: 0,
            padding: '0 12px',
            cursor: 'inherit',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            background: role(d.pack, pressed ? 'color.pressed' : 'color.surface', pressed ? '#26335a' : '#1f2a44'),
            borderRadius: role(d.pack, 'shape.radius', '12') + 'px',
            ...custom,
            ...(pressed ? { filter: 'brightness(1.25)' } : {}),
          }}
        >
          {label}
        </button>
      );
    }
    case 'field': {
      const typed = fieldText(d.ctx, d.state, el.id);
      const focused = d.state.focus === el.id;
      return (
        <div
          {...common}
          role="textbox"
          aria-readonly="true"
          aria-label={el.name ?? el.placeholder ?? ''}
          style={{
            ...base,
            display: 'flex',
            alignItems: 'center',
            padding: '0 12px',
            background: role(d.pack, 'color.surface', '#1f2a44'),
            borderRadius: role(d.pack, 'shape.radius', '12') + 'px',
            outline: focused ? `2px solid ${role(d.pack, 'color.accent', '#4a5a8f')}` : 'none',
            overflow: 'hidden',
            whiteSpace: 'pre',
            ...custom,
          }}
        >
          {typed === '' && !focused ? <span style={{ opacity: 0.5 }}>{el.placeholder ?? ''}</span> : typed}
          {focused && <Caret />}
        </div>
      );
    }
    case 'list':
      return (
        <div {...common} role="list" style={{ ...base, overflow: 'hidden', ...custom }}>
          <div style={{ transform: `translateY(${-(d.state.screenStates[screenId]?.scroll[el.id] ?? 0)}px)` }}>
            {el.items.map((item, i) => (
              <div key={i} role="listitem" style={{ padding: '12px 16px', borderBottom: `1px solid ${role(d.pack, 'color.surface', '#1f2a44')}` }}>
                {text(item)}
              </div>
            ))}
          </div>
        </div>
      );
    case 'conversation':
      return <ConversationElement el={el} d={d} style={{ ...base, ...custom }} common={common} />;
    case 'video':
      return <VideoElement el={el} d={d} style={{ ...base, ...custom }} common={common} />;
    case 'shape':
      return <div {...common} aria-hidden="true" style={{ ...base, background: role(d.pack, 'color.surface', '#1f2a44'), ...custom }} />;
    case 'system':
      return <SystemElement el={el} d={d} screenId={screenId} pressed={pressed} common={common} />;
    case 'touchZone': {
      // A free zone is clipped to its polygon: the browser's hit test follows the clip, so touches outside it fall through.
      const clip = el.points ? { clipPath: `polygon(${el.points.map((p) => `${p.x}px ${p.y}px`).join(', ')})` } : {};
      const shade = pressed && (el.feedback ?? 'press') === 'press' ? { background: 'rgba(255,255,255,0.08)' } : {};
      return <div {...common} role="button" aria-label={el.name ?? ''} style={{ ...frameCss(el), ...clip, ...shade }} />;
    }
  }
}


/** A component of the device's pack, placed by the author, filled with the element's texts. */
function SystemElement({ el, d, screenId, pressed, common }: { el: Extract<Element, { type: 'system' }>; d: DrawContext; screenId: string; pressed: boolean; common: Common }) {
  const icon = useMediaUrl(d.ctx, d.files, el.iconMediaId);
  const component = d.pack ? componentFor(d.pack, el.role, d.ctx.device.type) : null;
  const missing = component === null;
  useEffect(() => {
    if (missing) d.raise(notice('componentMissing', { elementId: el.id, role: el.role, systemId: d.ctx.device.profile.systemId }));
  }, [missing, el.id, el.role]);
  const text = (segments: Parameters<typeof renderText>[2] | undefined) => (segments ? renderText(d.ctx, d.state, segments, d.centralUs, screenId) : undefined);
  const view = d.state.vars.values;
  const level = (id: string, fallback: number) => (typeof view[id] === 'number' ? (view[id] as number) : fallback);
  const fiction = d.fiction;
  const slots: Slots = {
    time: fiction.time,
    date: fiction.date,
    battery: level('system:battery', 100),
    signal: level('system:signal', 4),
    wifi: level('system:wifi', 3),
    icon,
    ...(el.texts.app ? { app: text(el.texts.app)! } : {}),
    ...(el.texts.title ? { title: text(el.texts.title)! } : {}),
    ...(el.texts.text ? { text: text(el.texts.text)! } : {}),
  };
  const label = [slots.title, slots.text].filter(Boolean).join(', ') || el.name || el.role;
  return (
    <div {...common} data-role={el.role} role="group" aria-label={label} style={{ ...frameCss(el), display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {component && d.pack && <PartView part={component.root} ctx={{ pack: d.pack, slots, states: new Set(pressed ? ['pressed'] : []), packFile: (p) => packFileUrl(p, d.files) }} />}
    </div>
  );
}

function Caret() {
  return <span aria-hidden="true" style={{ display: 'inline-block', width: '2px', height: '1.1em', marginLeft: '1px', background: 'currentColor', animation: 'sim-caret 1s steps(1) infinite' }} />;
}

type Common = { 'data-element': string; 'data-type': string };

function ImageElement({ el, d, style, common }: { el: Extract<Element, { type: 'image' }>; d: DrawContext; style: CSSProperties; common: Common }) {
  const url = useMediaUrl(d.ctx, d.files, el.mediaId);
  const name = el.name ?? d.ctx.media.get(el.mediaId)?.name ?? '';
  return url ? <img {...common} src={url} alt={name} draggable={false} style={{ ...style, objectFit: 'cover', display: 'block' }} /> : <div {...common} role="img" aria-label={name} style={style} />;
}

/** When the event comes, or the video turns out not to be readable. */
function eventOrError(v: HTMLVideoElement, event: 'loadeddata' | 'seeked'): Promise<void> {
  if (v.error) return Promise.resolve();
  return new Promise((resolve) => {
    const end = () => {
      v.removeEventListener(event, end);
      v.removeEventListener('error', end);
      resolve();
    };
    v.addEventListener(event, end);
    v.addEventListener('error', end);
  });
}

/** Seconds between where a video is and where it should be; in a loop (`length`), the short way round. */
export function drift(current: number, at: number, length: number | null): number {
  const d = Math.abs(current - at);
  return length === null ? d : Math.min(d, Math.abs(length - d));
}

function VideoElement({ el, d, style, common }: { el: Extract<Element, { type: 'video' }>; d: DrawContext; style: CSSProperties; common: Common }) {
  const url = useMediaUrl(d.ctx, d.files, el.mediaId);
  const ref = useRef<HTMLVideoElement>(null);
  const want = d.videos.get(el.id);
  useEffect(() => {
    const v = ref.current;
    if (!v || !url) return;
    if (!want) {
      if (!v.paused) v.pause();
      if (v.currentTime !== 0) v.currentTime = 0;
      return;
    }
    const duration = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : null;
    let at = Math.max(0, want.offsetUs / 1e6);
    if (duration !== null) at = want.loop ? at % duration : Math.min(at, duration);
    if (d.seeks) {
      // The clean video: the picture of this very instant, waited for before the frame is taken.
      if (!v.paused) v.pause();
      v.muted = true;
      const ready = v.readyState >= 2 ? Promise.resolve() : eventOrError(v, 'loadeddata');
      d.seeks.add(
        ready.then(
          () =>
            {
              // A video this browser cannot read shows as the device shows it, with no picture: the export goes on.
              if (v.error) return;
              const end = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : null;
              const target = end === null ? at : want.loop ? (want.offsetUs / 1e6) % end : Math.min(want.offsetUs / 1e6, end);
              if (Math.abs(v.currentTime - target) < 0.0005) return;
              const there = eventOrError(v, 'seeked');
              v.currentTime = target;
              return there;
            },
        ),
      );
      return;
    }
    if (drift(v.currentTime, at, want.loop ? duration : null) > 0.25) v.currentTime = at;
    v.loop = want.loop;
    v.muted = d.muted;
    if (d.playing && v.paused) void v.play().catch(() => {});
    if (!d.playing && !v.paused) v.pause();
  });
  return <video {...common} ref={ref} src={url ?? undefined} playsInline preload="auto" aria-label={el.name ?? d.ctx.media.get(el.mediaId)?.name ?? ''} style={{ ...style, objectFit: 'cover', display: 'block', background: '#000' }} />;
}

function ConversationElement({ el, d, style, common }: { el: Extract<Element, { type: 'conversation' }>; d: DrawContext; style: CSSProperties; common: Common }) {
  const view = conversationView(d.ctx, d.state, el.id, d.centralUs);
  const composing = fieldText(d.ctx, d.state, el.id);
  const focused = d.state.focus === el.id;
  const surface = role(d.pack, 'color.surface', '#1f2a44');
  const accent = role(d.pack, 'color.accent', '#4a5a8f');
  const muted = role(d.pack, 'color.muted', '#a3aab6');
  // The actor's bubbles are the accent colour: their text reads on it, whatever the pack's text colour is.
  const onAccent = readableOn(accent);
  const radius = role(d.pack, 'shape.card', '16') + 'px';
  const listRef = useRef<HTMLDivElement>(null);
  const cover = d.keyboardCover?.elementId === el.id ? d.keyboardCover.px : 0;
  if (cover > 0) style = { ...style, height: `${Math.max(0, el.frame.h - cover)}px` };
  // The scroll counts from the end: new messages keep the end in view, as a messaging app does.
  const fromEnd = view?.scroll ?? 0;
  useEffect(() => {
    const l = listRef.current;
    if (l) l.scrollTop = Math.max(0, l.scrollHeight - l.clientHeight - fromEnd);
  });
  return (
    <div {...common} role="log" aria-label={el.contact} style={{ ...style, display: 'flex', flexDirection: 'column' }}>
      <div ref={listRef} style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px' }}>
        <div style={{ flex: 1 }} />
        {view?.items.map((i) => (
          <div key={i.id} style={{ alignSelf: i.from === 'actor' ? 'flex-end' : 'flex-start', maxWidth: '78%', display: 'flex', flexDirection: 'column', alignItems: i.from === 'actor' ? 'flex-end' : 'flex-start' }}>
            <div style={{ padding: '10px 14px', borderRadius: radius, background: i.from === 'actor' ? accent : surface, color: i.from === 'actor' ? onAccent : undefined, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{i.text}</div>
            {i.from === 'actor' && i.read && <span style={{ font: role(d.pack, 'typography.small', '12px system-ui'), color: muted, marginTop: '2px' }}>✓✓</span>}
          </div>
        ))}
        {view?.typing && (
          <div aria-label="…" style={{ alignSelf: 'flex-start', padding: '10px 14px', borderRadius: radius, background: surface, color: muted, letterSpacing: '2px' }}>
            •••
          </div>
        )}
      </div>
      <div data-composer={el.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 12px' }}>
        <div
          role="textbox"
          aria-readonly="true"
          style={{ flex: 1, minHeight: '40px', display: 'flex', alignItems: 'center', padding: '0 14px', borderRadius: '20px', background: surface, outline: focused ? `2px solid ${accent}` : 'none', whiteSpace: 'pre-wrap', overflow: 'hidden' }}
        >
          {composing}
          {focused && <Caret />}
        </div>
      </div>
    </div>
  );
}
