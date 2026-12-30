// SPDX-License-Identifier: GPL-3.0-or-later
// "Enviar a dispositivos" (board L) and the active scene (board BB), on the
// central. Each device gets its part of each chosen scene (projectForActor)
// as scenes/<id>.json, and the media that part uses; it says which files it
// lacks, and only those travel. Devices tell what they hold (`held`), so
// "enviada a 2 de 3" is right after a reload on either side.
import { computed, effect, signal, type ReadonlySignal } from '@preact/signals';
import { APP_FILE, guardWhileRunning, projectForActor, type Project, type Wire } from '@simulacrum/core';
import type { MediaStore } from '../ports/mediaFiles.ts';
import { projectFiles } from '../ports/projectRules.ts';
import { hashBlob } from '../ports/sha256.ts';
import { systemFiles } from '../system/packs.ts';
import { browserSubsetter } from '../system/subset.ts';
import { actorSlice, cutFont, type SubsetFile } from './fontSubsets.ts';
import { APP_VERSION } from './identity.ts';
import type { CentralNet } from './central.ts';
import { sendFiles, TransferCancelled, type ChunkChannel } from './fileStream.ts';
import type { PeerSession } from './peer.ts';
import { writeNetworkVersion } from './networkVersion.ts';

export type Delivery =
  | { status: 'offering' }
  | { status: 'sending'; sent: number; total: number }
  | { status: 'ok' }
  | { status: 'failed' }
  | { status: 'refused' }
  | { status: 'cancelled' };

export interface PlannedFile {
  path: string;
  hash: string;
  bytes: number;
  data: () => Promise<Blob | null>;
}

export const scenePath = (sceneId: string) => `scenes/${sceneId}.json`;
/** The whole project, for an operator. */
export const PROJECT_PATH = 'project.json';

/** What a device's part of the scenes holds, for its row in "Enviar a dispositivos". */
export function sliceSummary(project: Project, deviceId: string, sceneIds: readonly string[], sizes: ReadonlyMap<string, number> = new Map()): { screens: number; videos: number; bytes: number } {
  const slice = projectForActor(project, deviceId, sceneIds);
  return {
    screens: slice.scenes.reduce((n, s) => n + s.participants.reduce((m, p) => m + p.screens.length, 0), 0),
    videos: slice.media.filter((m) => m.kind === 'video').length,
    bytes: slice.media.reduce((n, m) => n + (m.bytes ?? sizes.get(m.file) ?? 0), 0),
  };
}

/** The devices that take part in a scene. */
export const sceneDevices = (project: Project, sceneId: string) => project.scenes.find((s) => s.id === sceneId)?.participants.map((p) => p.deviceId) ?? [];

/** A device's part of a scene as sent, and the fonts cut for it. */
function scenePart(project: Project, deviceId: string, sceneId: string): { text: string; subsets: SubsetFile[] } {
  const { slice, subsets } = actorSlice(project, deviceId, [sceneId], APP_VERSION);
  return { text: JSON.stringify(slice), subsets };
}

/** A font of the app, from where the app is served (the worker keeps it once read). */
async function appFont(file: string): Promise<Blob | null> {
  const res = await fetch(new URL(file.slice(APP_FILE.length), document.baseURI));
  return res.ok ? res.blob() : null;
}

const textHashes = new Map<string, Promise<string>>();
function hashText(text: string): Promise<string> {
  let h = textHashes.get(text);
  if (!h) {
    h = hashBlob(new Blob([text]));
    textHashes.set(text, h);
    if (textHashes.size > 256) textHashes.delete(textHashes.keys().next().value!);
  }
  return h;
}

/** `ms` null: as long as it takes, while the link is open. */
function waitFor<T extends Wire>(session: PeerSession, match: (m: Wire) => m is T, ms: number | null, cancelled: () => boolean): Promise<T | null> {
  return new Promise((resolve) => {
    let stop = () => {};
    const timer = ms === null ? undefined : setTimeout(() => finish(null), ms);
    const poll = setInterval(() => (cancelled() || !session.open.peek()) && finish(null), 200);
    const finish = (m: T | null) => {
      clearTimeout(timer);
      clearInterval(poll);
      stop();
      resolve(m);
    };
    stop = session.onMessage((m) => match(m) && finish(m));
  });
}

const NEED_MS = 20_000;
/** After the last byte, the device closes its files and answers. */
const DONE_MS = 30_000;
/** And writes what it still holds, on a slow storage: bytes per ms. */
const WRITE_RATE = 5_000;

type PushDone = Extract<Wire, { type: 'pushDone' }>;

/**
 * Sends the files of a transfer and waits for the device's answer. However
 * slow the network is, the wait counts from the last byte sent; a device that
 * answers before (it could not write a file) stops the sending. Null: no
 * answer, or the link closed.
 */
export async function sendAndWait(
  session: Pick<PeerSession, 'open' | 'onMessage' | 'link'>,
  transferId: string,
  files: readonly { path: string; data: Blob }[],
  onProgress: (sent: number) => void,
  cancelled: () => boolean = () => false,
): Promise<PushDone | null> {
  let answered = false;
  let over = false;
  const done = waitFor(session as PeerSession, (m): m is PushDone => m.type === 'pushDone' && m.transferId === transferId, null, () => over || cancelled()).then((m) => {
    answered = true;
    return m;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const within = (ms: number) => Promise.race([done, new Promise<null>((r) => (timer = setTimeout(() => r(null), ms)))]);
  try {
    await sendFiles(session.link.files as unknown as ChunkChannel, transferId, files, onProgress, () => cancelled() || answered);
    return await within(DONE_MS + files.reduce((n, f) => n + f.data.size, 0) / WRITE_RATE);
  } catch (e) {
    if (!(e instanceof TransferCancelled)) throw e;
    // Answered already, or the link closed: a moment for an answer on its way.
    return await within(1000);
  } finally {
    over = true;
    clearTimeout(timer);
  }
}

export class Deliveries {
  /** deviceId → the transfer under way or the last one. */
  readonly state = signal<Record<string, Delivery>>({});
  readonly activeSceneId = signal<string | null>(null);
  /** instanceId → sceneId → hash of the part it holds, for the project being edited. */
  readonly held = signal<Record<string, Record<string, string>>>({});
  /** deviceId → sceneId → hash of the part it should hold now. */
  readonly current = signal<Record<string, Record<string, string>>>({});
  /** file → bytes, for media saved without their size. */
  readonly sizes = signal<ReadonlyMap<string, number>>(new Map());
  private readonly cancels = new Map<string, () => void>();
  private readonly hashes = new Map<string, string>();
  private stops: (() => void)[] = [];
  private seen = new WeakSet<PeerSession>();

  constructor(
    private readonly net: CentralNet,
    private readonly project: ReadonlySignal<Project>,
    private readonly store: MediaStore,
    private readonly clockRunning: ReadonlySignal<boolean>,
  ) {
    // The part each device should hold, hashed a moment after the edits stop.
    let timer: ReturnType<typeof setTimeout> | undefined;
    this.stops.push(
      effect(() => {
        const p = this.project.value;
        clearTimeout(timer);
        timer = setTimeout(() => void this.rehash(p), 300);
      }),
      () => clearTimeout(timer),
      effect(() => {
        for (const s of this.net.peers.value) {
          if (this.seen.has(s)) continue;
          this.seen.add(s);
          s.onMessage((m) => this.receive(s, m));
        }
      }),
      // Every actor learns the active scene when it links and when it changes.
      effect(() => {
        const sceneId = this.activeSceneId.value;
        const scene = this.project.value.scenes.find((s) => s.id === sceneId);
        if (!scene) return;
        const m: Wire = { type: 'activateScene', sceneId: scene.id, name: scene.name, deviceIds: scene.participants.map((p) => p.deviceId) };
        for (const s of this.net.peers.value) if (s.open.value && s.remote.value?.role === 'actor') s.send(m);
      }),
    );
  }

  dispose(): void {
    for (const c of this.cancels.values()) c();
    for (const s of this.stops) s();
  }

  projectNow(): Project {
    return this.project.value;
  }

  /** The linked session playing a device, if any. */
  sessionOf(deviceId: string): PeerSession | null {
    const instance = this.net.assignments.value[deviceId];
    if (!instance) return null;
    return this.net.peers.value.find((s) => s.open.value && s.remote.value?.instanceId === instance) ?? null;
  }

  /** Whether a device holds the scene as it is now. */
  holds(deviceId: string, sceneId: string): 'current' | 'outdated' | 'missing' {
    const instance = this.net.assignments.value[deviceId];
    const held = instance ? this.held.value[instance]?.[sceneId] : undefined;
    if (held === undefined) return 'missing';
    return held === this.current.value[deviceId]?.[sceneId] ? 'current' : 'outdated';
  }

  /** "enviada a 2 de 3", "enviando 64 %", "sin enviar" for the scene menu. */
  readonly sceneStatus = computed(() => {
    const p = this.project.value;
    const state = this.state.value;
    void this.held.value;
    void this.current.value;
    const out: Record<string, { held: number; of: number; sending: number | null }> = {};
    for (const scene of p.scenes) {
      const devices = sceneDevices(p, scene.id);
      let sent = 0;
      let total = 0;
      let sending = false;
      for (const d of devices) {
        const st = state[d];
        if (st && (st.status === 'offering' || st.status === 'sending') && this.sending.get(d)?.includes(scene.id)) {
          sending = true;
          if (st.status === 'sending') {
            sent += st.sent;
            total += st.total;
          }
        }
      }
      out[scene.id] = {
        held: devices.filter((d) => this.holds(d, scene.id) === 'current').length,
        of: devices.length,
        sending: sending ? (total > 0 ? Math.floor((sent / total) * 100) : 0) : null,
      };
    }
    return out;
  });
  private readonly sending = new Map<string, readonly string[]>();

  /** Devices of a scene that do not hold it as it is now, for "no tiene Escena 01". */
  lacking(sceneId: string): string[] {
    return sceneDevices(this.project.peek(), sceneId).filter((d) => this.holds(d, sceneId) !== 'current');
  }

  activate(sceneId: string): boolean {
    if (guardWhileRunning(this.clockRunning.peek(), 'activateScene')) return false;
    this.activeSceneId.value = sceneId;
    return true;
  }

  /** Sends to each device its part of the scenes; returns when every transfer has ended. */
  async send(deviceIds: readonly string[], sceneIds: readonly string[], changedOnly: boolean): Promise<void> {
    if (guardWhileRunning(this.clockRunning.peek(), 'push')) return;
    await Promise.all(deviceIds.map((d) => this.sendOne(d, sceneIds, changedOnly)));
  }

  cancel(deviceId?: string): void {
    if (deviceId === undefined) for (const c of this.cancels.values()) c();
    else this.cancels.get(deviceId)?.();
  }

  updateApp(deviceId: string): void {
    this.sessionOf(deviceId)?.send({ type: 'updateApp' });
  }

  private set(deviceId: string, d: Delivery) {
    this.state.value = { ...this.state.peek(), [deviceId]: d };
  }

  private async sendOne(deviceId: string, sceneIds: readonly string[], changedOnly: boolean): Promise<void> {
    const session = this.sessionOf(deviceId);
    if (!session) return;
    this.cancels.get(deviceId)?.();
    const project = this.project.peek();
    const mine = sceneIds.filter((id) => sceneDevices(project, id).includes(deviceId));
    if (mine.length === 0) return;
    let cancelled = false;
    const transferId = `t-${crypto.randomUUID().slice(0, 8)}`;
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      session.send({ type: 'pushCancel', transferId });
      this.set(deviceId, { status: 'cancelled' });
    };
    this.cancels.set(deviceId, cancel);
    this.sending.set(deviceId, mine);
    this.set(deviceId, { status: 'offering' });
    try {
      const files = await this.plan(project, deviceId, mine);
      if (cancelled) return;
      session.send({ type: 'push', transferId, projectId: project.id, sceneIds: mine, files: files.map(({ path, hash, bytes }) => ({ path, hash, bytes })), changedOnly });
      const answer = await waitFor(session, (m): m is Extract<Wire, { type: 'pushNeed' | 'pushDone' }> => (m.type === 'pushNeed' || m.type === 'pushDone') && m.transferId === transferId, NEED_MS, () => cancelled);
      if (cancelled) return;
      if (!answer) return this.set(deviceId, { status: 'failed' });
      if (answer.type === 'pushDone') return this.set(deviceId, { status: answer.status === 'ok' ? 'ok' : answer.status });
      const need = new Set(answer.need);
      const out: { path: string; data: Blob }[] = [];
      for (const f of files) {
        if (!need.has(f.path)) continue;
        const data = await f.data();
        if (!data) return this.set(deviceId, { status: 'failed' });
        out.push({ path: f.path, data });
      }
      const total = out.reduce((n, f) => n + f.data.size, 0);
      this.set(deviceId, { status: 'sending', sent: 0, total });
      let last = 0;
      const result = await sendAndWait(session, transferId, out, (sent) => {
        const now = performance.now();
        if (now - last < 100 && sent < total) return;
        last = now;
        if (!cancelled) this.set(deviceId, { status: 'sending', sent, total });
      }, () => cancelled);
      if (cancelled) return;
      this.set(deviceId, result ? { status: result.status === 'ok' ? 'ok' : result.status } : { status: 'failed' });
    } catch {
      if (!cancelled) this.set(deviceId, { status: 'failed' });
    } finally {
      if (this.cancels.get(deviceId) === cancel) {
        this.cancels.delete(deviceId);
        this.sending.delete(deviceId);
        // The scene status reads `sending`: recomputed now it ended.
        this.state.value = { ...this.state.peek() };
      }
    }
  }

  /**
   * The whole project for an operator (board AV: "proyecto completo"), as
   * project.json and every medium, by the same push; what it holds already
   * does not travel. Resolves with whether it arrived.
   */
  async sendProject(session: PeerSession): Promise<boolean> {
    const project = this.project.peek();
    const text = JSON.stringify(project);
    const blob = new Blob([text], { type: 'application/json' });
    const files: PlannedFile[] = [{ path: PROJECT_PATH, hash: await hashText(text), bytes: blob.size, data: async () => blob }];
    // Media and the files of the project's own packs, whole: an operator may edit and send them on.
    const media = new Map(project.media.map((m) => [m.file, m]));
    for (const file of projectFiles(project)) {
      if (files.some((f) => f.path === file)) continue;
      const m = media.get(file);
      let hash = m?.hash ?? this.hashes.get(file);
      let bytes = m?.bytes;
      if (hash === undefined || bytes === undefined) {
        const f = await this.store.read(file).catch(() => null);
        if (!f) continue;
        hash ??= await hashBlob(f);
        bytes ??= f.size;
      }
      this.hashes.set(file, hash);
      files.push({ path: file, hash, bytes, data: () => this.store.read(file) });
    }
    // This version is the network's now: if this browser comes back as operator, it has nothing of its own to keep.
    writeNetworkVersion(project.id, files[0]!.hash);
    const transferId = `p-${crypto.randomUUID().slice(0, 8)}`;
    session.send({ type: 'push', transferId, projectId: project.id, sceneIds: [], files: files.map(({ path, hash, bytes }) => ({ path, hash, bytes })), changedOnly: true });
    const gone = () => !session.open.peek();
    const answer = await waitFor(session, (m): m is Extract<Wire, { type: 'pushNeed' | 'pushDone' }> => (m.type === 'pushNeed' || m.type === 'pushDone') && m.transferId === transferId, NEED_MS, gone);
    if (!answer) return false;
    if (answer.type === 'pushDone') return answer.status === 'ok';
    const need = new Set(answer.need);
    const out: { path: string; data: Blob }[] = [];
    for (const f of files) {
      if (!need.has(f.path)) continue;
      const data = await f.data();
      if (data) out.push({ path: f.path, data });
    }
    const done = await sendAndWait(session, transferId, out, () => {}, gone).catch(() => null);
    return done?.status === 'ok';
  }

  private async plan(project: Project, deviceId: string, sceneIds: readonly string[]): Promise<PlannedFile[]> {
    const out: PlannedFile[] = [];
    const fonts = new Map<string, SubsetFile>();
    for (const id of sceneIds) {
      const { text, subsets } = scenePart(project, deviceId, id);
      const blob = new Blob([text], { type: 'application/json' });
      out.push({ path: scenePath(id), hash: await hashText(text), bytes: blob.size, data: async () => blob });
      for (const s of subsets) fonts.set(s.path, s);
    }
    for (const s of fonts.values()) {
      const data = await this.subset(s);
      // The name is made from the font and its characters: it stands for the content.
      if (data) out.push({ path: s.path, hash: s.path.slice('subsets/'.length).split('.')[0]!, bytes: data.size, data: async () => data });
    }
    const slice = projectForActor(project, deviceId, sceneIds);
    // The files of the device's own pack go whole, but for the fonts that went cut.
    const cut = new Set([...fonts.values()].map((s) => s.font));
    const packWhole = slice.systems.flatMap(systemFiles).filter((f) => !cut.has(f));
    for (const m of [...slice.media, ...packWhole.map((file) => ({ file, hash: undefined, bytes: undefined }))]) {
      const file = m.file;
      let hash = m.hash ?? this.hashes.get(file);
      let bytes = m.bytes;
      if (hash === undefined || bytes === undefined) {
        const f = await this.store.read(file);
        if (!f) continue;
        hash ??= await hashBlob(f);
        bytes ??= f.size;
      }
      // A path is never written over, so its hash stays.
      this.hashes.set(file, hash);
      out.push({ path: file, hash, bytes, data: () => this.store.read(file) });
    }
    return out;
  }

  private readonly cuts = new Map<string, Promise<Blob | null>>();

  /** A font cut for a device, once per name while this central runs. */
  private subset(file: SubsetFile): Promise<Blob | null> {
    let hit = this.cuts.get(file.path);
    if (!hit) {
      hit = cutFont(file, (font) => (font.startsWith(APP_FILE) ? appFont(font) : this.store.read(font)), browserSubsetter);
      this.cuts.set(file.path, hit);
      void hit.then((b) => b === null && this.cuts.delete(file.path));
      if (this.cuts.size > 64) this.cuts.delete(this.cuts.keys().next().value!);
    }
    return hit;
  }

  private async rehash(project: Project) {
    // Media saved without their size (older projects, the example): read from the files once.
    const unsized = project.media.filter((m) => m.bytes === undefined && !this.sizes.peek().has(m.file));
    if (unsized.length > 0) {
      const sizes = new Map(this.sizes.peek());
      for (const m of unsized) {
        const f = await this.store.read(m.file).catch(() => null);
        if (f) sizes.set(m.file, f.size);
      }
      this.sizes.value = sizes;
    }
    const out: Record<string, Record<string, string>> = {};
    for (const scene of project.scenes) {
      for (const p of scene.participants) (out[p.deviceId] ??= {})[scene.id] = await hashText(scenePart(project, p.deviceId, scene.id).text);
    }
    if (this.project.peek() === project) this.current.value = out;
  }

  private receive(session: PeerSession, m: Wire) {
    // A device follows this central after a takeover (board AV): the active scene again.
    if (m.type === 'takeover' && session.remote.peek()?.role === 'actor') {
      const scene = this.project.peek().scenes.find((s) => s.id === this.activeSceneId.peek());
      if (scene) session.send({ type: 'activateScene', sceneId: scene.id, name: scene.name, deviceIds: scene.participants.map((p) => p.deviceId) });
      return;
    }
    if (m.type !== 'held') return;
    const instance = session.remote.peek()?.instanceId;
    if (!instance || m.projectId !== this.project.peek().id) return;
    this.held.value = { ...this.held.peek(), [instance]: m.scenes };
  }
}
