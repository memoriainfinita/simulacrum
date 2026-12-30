// SPDX-License-Identifier: GPL-3.0-or-later
// Exportar vídeo limpio (board T): over the editor while it works. A take with
// attempts recorded in this browser, the attempt and the device; resolution,
// frame rate, format and audio; then the frames drawn one by one, with a
// preview, the progress and the time left, and the file to download. Only in
// Chrome, desktop or Android (HTML-in-Canvas).
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createContext, exportSpan, flowMatches, optionsOf, parseLog, type InputLog, type Scene } from '@simulacrum/core';
import { Stage } from '../actor/stage.tsx';
import { t } from '../i18n.ts';
import { listLogs, readStoredLog } from '../ports/storage.ts';
import type { EditorContext } from '../editor/panels.tsx';
import { AUDIO_FOR, canDrawElements, canEncode, EXTENSION, exportVideo, FrameSource, isNotSaved, TrackedFiles, type AudioChoice, type ExportProgress, type ExportStage, type VideoFormat } from './videoExport.ts';
import { keepScreenOn } from './keepAwake.ts';

export interface VideoRequest {
  takeId?: string;
  run?: number;
  deviceId?: string;
}

interface Attempt {
  takeId: string;
  run: number;
  deviceIds: string[];
}

const FORMATS: VideoFormat[] = ['h264', 'vp9', 'av1', 'prores'];
const RATES = [24, 30, 60] as const;
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').trim();

function Choice<T extends string | number>({ label, name, value, options, words, disabled, onChange, tips }: { label: string; name: string; value: T; options: readonly T[]; words: (x: T) => string; disabled?: boolean; onChange: (x: T) => void; tips?: (x: T) => string | undefined }) {
  return (
    <fieldset class="sim-export-choice" disabled={disabled}>
      <legend>{label}</legend>
      <div class="sim-export-seg" role="radiogroup" aria-label={label}>
        {options.map((x) => (
          <label key={String(x)} title={tips?.(x)}>
            <input type="radio" name={name} checked={x === value} onChange={() => onChange(x)} />
            <span>{words(x)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ExportView({ ctx, request, onClose }: { ctx: EditorContext; request: VideoRequest; onClose: () => void }) {
  const project = ctx.store.project.value;
  const scene: Scene = ctx.store.scene.value;
  const [attempts, setAttempts] = useState<Attempt[] | null>(null);
  const [takeId, setTakeId] = useState(request.takeId ?? '');
  const [run, setRun] = useState(request.run ?? 0);
  const [deviceId, setDeviceId] = useState(request.deviceId ?? '');
  const [log, setLog] = useState<InputLog | null>(null);
  const [scale, setScale] = useState<'1' | '1.5' | 'other'>('1');
  const [otherWidth, setOtherWidth] = useState(0);
  const [fps, setFps] = useState<(typeof RATES)[number]>(30);
  const [format, setFormat] = useState<VideoFormat>('h264');
  const [audio, setAudio] = useState<AudioChoice>('none');
  const [supported, setSupported] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<'setup' | 'running' | 'done' | 'failed'>('setup');
  const [notSaved, setNotSaved] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [loadingProres, setLoadingProres] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const element = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const seeks = useMemo(() => new Set<Promise<void>>(), []);
  const tracked = useMemo(() => new TrackedFiles(ctx.files), [ctx.files]);
  const chrome = canDrawElements();

  // The attempts of the scene's takes recorded in this browser.
  useEffect(() => {
    let live = true;
    void (async () => {
      // The previews write their logs in batches: the last inputs (a Parar) may still be in memory.
      await ctx.rehearsal.flush().catch(() => {});
      const out: Attempt[] = [];
      for (const take of scene.takes) {
        const logs = await listLogs(project.id, take.id).catch(() => []);
        const runs = new Map<number, string[]>();
        for (const l of logs) if (scene.participants.some((p) => p.deviceId === l.deviceId)) runs.set(l.run, [...(runs.get(l.run) ?? []), l.deviceId]);
        for (const [r, ids] of [...runs].sort((a, b) => b[0] - a[0])) out.push({ takeId: take.id, run: r, deviceIds: ids });
      }
      if (!live) return;
      setAttempts(out);
      const first = out.find((a) => a.takeId === request.takeId && (request.run === undefined || a.run === request.run)) ?? out[0];
      if (first) {
        setTakeId(first.takeId);
        setRun(first.run);
        setDeviceId(request.deviceId && first.deviceIds.includes(request.deviceId) ? request.deviceId : first.deviceIds[0]!);
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  // The log of the chosen attempt and device.
  useEffect(() => {
    setLog(null);
    if (!takeId || !deviceId) return;
    let live = true;
    void readStoredLog(project.id, takeId, run, deviceId).then((text) => {
      if (!live || text === null) return;
      const parsed = parseLog(text);
      if (parsed.status === 'ok') setLog(parsed.log);
    });
    return () => {
      live = false;
    };
  }, [takeId, run, deviceId]);

  const device = project.devices.find((d) => d.id === deviceId);
  const W = device?.profile.width ?? 0;
  const H = device?.profile.height ?? 0;
  const width = even(scale === '1' ? W : scale === '1.5' ? W * 1.5 : otherWidth || W);
  const height = even((width * H) / Math.max(1, W));
  const audios = AUDIO_FOR[format];
  const audioNow: AudioChoice = audios.includes(audio) ? audio : 'none';
  const engineCtx = useMemo(() => (device ? (() => { try { return createContext(project, scene.id, device.id, log ? optionsOf(log.header) : {}); } catch { return null; } })() : null), [project, scene.id, device?.id, log]);
  const span = log && engineCtx ? exportSpan(engineCtx, log) : null;
  const flowChanged = log && engineCtx ? !flowMatches(engineCtx, log.header) : false;
  const source = useMemo(() => (engineCtx ? new FrameSource(engineCtx) : null), [engineCtx]);

  useEffect(() => {
    setSupported(null);
    if (!W) return;
    let live = true;
    void canEncode(format, width, height, audioNow).then((ok) => live && setSupported(ok));
    return () => {
      live = false;
    };
  }, [format, width, height, audioNow, W]);

  const take = scene.takes.find((x) => x.id === takeId);
  const attempt = attempts?.find((a) => a.takeId === takeId && a.run === run);

  const start = async () => {
    if (!log || !device || !source || !canvas.current || !element.current) return;
    const stage: ExportStage = { canvas: canvas.current, element: element.current, source, files: tracked, seeks };
    abort.current = new AbortController();
    setPhase('running');
    setFile(null);
    setProgress({ frame: 0, frames: 0, leftS: null, paused: false });
    if (format === 'prores') setLoadingProres(true);
    // The screen stays on while it runs: a phone's screen going off would pause it.
    const awake = keepScreenOn();
    try {
      const out = await exportVideo(
        { project, sceneId: scene.id, deviceId: device.id, log, width, height, fps, format, audio: audioNow, files: ctx.files },
        stage,
        (p) => {
          setLoadingProres(false);
          setProgress(p);
          const view = preview.current;
          if (view && canvas.current) {
            const g = view.getContext('2d');
            g?.drawImage(canvas.current, 0, 0, view.width, view.height);
          }
        },
        abort.current.signal,
      );
      setFile(out);
      setPhase('done');
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === 'AbortError';
      // A video the browser did not keep is told to the user; only a warning in the console.
      const refused = isNotSaved(e);
      if (refused) console.warn(e);
      else if (!aborted) console.error(e);
      setNotSaved(refused);
      setPhase(aborted ? 'setup' : 'failed');
    } finally {
      setLoadingProres(false);
      awake();
    }
  };

  const download = () => {
    if (!file || !take || !device) return;
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName(`${scene.name} · ${take.name} · ${device.name}.${EXTENSION[format]}`);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const v = t.ex.video;
  const busy = phase === 'running';
  const previewH = 468;
  const previewW = Math.max(1, Math.round((previewH * W) / Math.max(1, H)));
  const k = W ? width / W : 1;

  return (
    <div class="sim-export" role="dialog" aria-modal="true" aria-label={v.heading} data-export>
      <header class="sim-export-bar">
        <strong class="sim-brand">simulacrum</strong>
        <span class="sim-export-scene">{scene.name}</span>
        <span aria-hidden="true" class="sim-export-sep">/</span>
        <h1>{v.heading}</h1>
        <span class="sim-spacer" />
        <button type="button" class="sim-button" onClick={onClose} disabled={busy}>
          {v.back}
        </button>
      </header>
      <div class="sim-export-body">
        <aside class="sim-export-side">
          {!chrome && <p class="sim-hint sim-bad">{v.chromeOnly}</p>}
          {attempts !== null && attempts.length === 0 && <p class="sim-hint">{v.noAttempts}</p>}
          {attempts && attempts.length > 0 && (
            <>
              <label class="sim-field">
                <span>{v.take}</span>
                <select
                  disabled={busy}
                  value={`${takeId}/${run}`}
                  onChange={(e) => {
                    const [id, r] = (e.target as HTMLSelectElement).value.split('/');
                    const a = attempts.find((x) => x.takeId === id && x.run === Number(r))!;
                    setTakeId(a.takeId);
                    setRun(a.run);
                    if (!a.deviceIds.includes(deviceId)) setDeviceId(a.deviceIds[0]!);
                  }}
                >
                  {attempts.map((a) => (
                    <option key={`${a.takeId}/${a.run}`} value={`${a.takeId}/${a.run}`}>
                      {`${scene.takes.find((x) => x.id === a.takeId)?.name ?? a.takeId} · ${t.takes.attempt(a.run)}`}
                    </option>
                  ))}
                </select>
              </label>
              <label class="sim-field">
                <span>{v.device}</span>
                <select disabled={busy} value={deviceId} onChange={(e) => setDeviceId((e.target as HTMLSelectElement).value)}>
                  {(attempt?.deviceIds ?? []).map((id) => (
                    <option key={id} value={id}>
                      {project.devices.find((d) => d.id === id)?.name ?? id}
                    </option>
                  ))}
                </select>
              </label>
              <Choice
                label={v.resolution}
                name="sim-export-scale"
                value={scale}
                options={['1', '1.5', 'other'] as const}
                words={(x) => (x === 'other' ? v.other : `${even(W * Number(x))} × ${even((even(W * Number(x)) * H) / Math.max(1, W))}`)}
                disabled={busy}
                onChange={setScale}
              />
              {scale === 'other' && (
                <label class="sim-field">
                  <span>{v.width}</span>
                  <input type="number" class="sim-mono" min={16} max={7680} step={2} disabled={busy} value={otherWidth || W} onChange={(e) => setOtherWidth(Math.max(16, Math.min(7680, Number((e.target as HTMLInputElement).value) || W)))} />
                  <span class="sim-hint sim-mono">{`${width} × ${height}`}</span>
                </label>
              )}
              <Choice label={v.fps} name="sim-export-fps" value={fps} options={RATES} words={String} disabled={busy} onChange={setFps} />
              <Choice label={v.format} name="sim-export-format" value={format} options={FORMATS} words={(x) => v.formats[x]!} disabled={busy} onChange={setFormat} tips={(x) => (x === 'prores' ? v.proresDownload : undefined)} />
              <Choice label={v.audio} name="sim-export-audio" value={audioNow} options={audios} words={(x) => v.audios[x]!} disabled={busy} onChange={setAudio} tips={(x) => (x === 'pcm' ? v.pcmOnly : undefined)} />
              {flowChanged && <p class="sim-hint sim-bad">{v.flowChanged}</p>}
              {log && !span && <p class="sim-hint sim-bad">{v.empty}</p>}
              {supported === false && <p class="sim-hint sim-bad">{v.unsupported(v.formats[format]!)}</p>}
            </>
          )}
        </aside>
        <section class="sim-export-main" aria-label={v.heading}>
          <div class="sim-export-preview" title={v.cleanTip} style={{ width: `${previewW}px`, aspectRatio: `${previewW} / ${previewH}` }}>
            <canvas ref={preview} width={previewW} height={previewH} aria-hidden="true" />
          </div>
          {progress && phase !== 'setup' && (
            <div class="sim-export-progress">
              <div class="sim-export-progress-row">
                <span class="sim-mono">{v.frame(progress.frame, progress.frames)}</span>
                <span class="sim-mono sim-export-scene">{progress.frames ? `${Math.floor((100 * progress.frame) / progress.frames)} %` : ''}</span>
              </div>
              <progress max={progress.frames || 1} value={progress.frame} aria-label={v.frame(progress.frame, progress.frames)} />
              <p class="sim-hint sim-mono" role="status">
                {loadingProres ? v.loadingProres : progress.paused ? v.hidden : phase === 'done' ? v.done : phase === 'failed' ? (notSaved ? v.notSaved : v.failed) : progress.leftS !== null ? v.left(progress.leftS) : ''}
              </p>
            </div>
          )}
          {phase === 'failed' && !progress && <p class="sim-hint sim-bad" role="status">{notSaved ? v.notSaved : v.failed}</p>}
          <div class="sim-export-actions">
            {busy ? (
              <button type="button" class="sim-button" onClick={() => abort.current?.abort()}>
                {v.cancel}
              </button>
            ) : (
              <button type="button" class={phase === 'done' ? 'sim-button' : 'sim-button sim-primary'} disabled={!chrome || !log || !span || supported !== true} onClick={() => void start()}>
                {v.start}
              </button>
            )}
            {phase === 'done' && file && (
              <button type="button" class="sim-button sim-primary" onClick={download} data-download>
                {v.download}
              </button>
            )}
          </div>
        </section>
      </div>
      {/* What is drawn into the video: laid out at the output's size, clipped to one pixel. */}
      {device && source && (
        <div class="sim-export-render" aria-hidden="true">
          <canvas ref={canvas} {...{ content: 'drawable' }} width={width} height={height} style={{ width: `${width}px`, height: `${height}px` }}>
            <div ref={element} {...{ drawable: '' }} style={{ position: 'relative', width: `${width}px`, height: `${height}px`, overflow: 'hidden' }}>
              <div style={{ position: 'absolute', left: 0, top: 0, width: `${W}px`, height: `${H}px`, transform: `scale(${k})`, transformOrigin: '0 0' }}>
                <Stage host={source} pack={ctx.packFor(device.profile.systemId, device.type)} files={tracked} contained clean={{ seeks }} />
              </div>
            </div>
          </canvas>
        </div>
      )}
    </div>
  );
}
