// SPDX-License-Identifier: GPL-3.0-or-later
// A direct WebRTC link between two devices of the local network, opened with
// codes carried by hand (pairingCode.ts). No ICE servers: the devices are on
// the same network. The offer and the answer wait until every candidate is
// gathered, since nothing carries candidates afterwards.
// Two channels, both negotiated (same ids on both sides, no announcement):
// "control" for protocol messages, reliable and ordered; "files" for media and
// projects in chunks, so a large file never holds up a clock command.
import { signal, type ReadonlySignal } from '@preact/signals';
import { parseWire, type Transport, type Wire } from '@simulacrum/core';
import { encodeDescription, type Description } from './pairingCode.ts';

const CONFIG: RTCConfiguration = { iceServers: [] };
const GATHER_MS = 4000;
/** After the answer is in, how long the two sides have to find each other. */
const OPEN_MS = 15000;

export type LinkError = 'noNetwork' | 'unreachable' | 'cancelled';

export class LinkFailed extends Error {
  readonly reason: LinkError;
  constructor(reason: LinkError) {
    super(reason);
    this.reason = reason;
  }
}

export interface PeerLink {
  readonly transport: Transport;
  /** Bulk data; binaryType is arraybuffer. */
  readonly files: RTCDataChannel;
  readonly open: ReadonlySignal<boolean>;
  onClosed(cb: () => void): () => void;
  close(): void;
}

export interface PendingOffer {
  code: string;
  /** Takes the answer of the device that read this offer. */
  accept(answer: Description): Promise<PeerLink>;
  cancel(): void;
}

export interface PendingAnswer {
  code: string;
  /** Settles once the other side has taken the answer and the channels are open. */
  link: Promise<PeerLink>;
  cancel(): void;
}

function channels(pc: RTCPeerConnection) {
  const control = pc.createDataChannel('control', { negotiated: true, id: 0, ordered: true });
  const files = pc.createDataChannel('files', { negotiated: true, id: 1, ordered: true });
  files.binaryType = 'arraybuffer';
  // What arrives before the link is handed over (the other end's hello, while the files channel still opens) waits here.
  const early: string[] = [];
  control.onmessage = (e: MessageEvent) => {
    if (typeof e.data === 'string') early.push(e.data);
  };
  return { control, files, early };
}

async function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, GATHER_MS);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState !== 'complete') return;
      clearTimeout(timer);
      resolve();
    });
  });
}

async function localCode(pc: RTCPeerConnection): Promise<string> {
  await gathered(pc);
  const d = pc.localDescription;
  if (!d || !/\na=candidate:/.test(d.sdp)) throw new LinkFailed('noNetwork');
  return encodeDescription({ type: d.type as Description['type'], sdp: d.sdp });
}

function opened(ch: RTCDataChannel): Promise<void> {
  if (ch.readyState === 'open') return Promise.resolve();
  return new Promise((resolve, reject) => {
    ch.addEventListener('open', () => resolve(), { once: true });
    ch.addEventListener('close', () => reject(new LinkFailed('unreachable')), { once: true });
  });
}

function makeLink(pc: RTCPeerConnection, control: RTCDataChannel, files: RTCDataChannel, early: string[]): PeerLink {
  const open = signal(true);
  const handlers = new Set<(m: Wire) => void>();
  const closedHandlers = new Set<() => void>();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    open.value = false;
    for (const cb of closedHandlers) cb();
  };
  /** Kept until the first listener: nothing that arrives before it is lost. */
  const waiting: Wire[] = [];
  const take = (text: string) => {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return;
    }
    const message = parseWire(data);
    if (!message) return;
    if (handlers.size === 0) waiting.push(message);
    else for (const h of handlers) h(message);
  };
  for (const text of early.splice(0)) take(text);
  control.onmessage = (e: MessageEvent) => {
    if (typeof e.data === 'string') take(e.data);
  };
  control.addEventListener('close', finish);
  pc.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') finish();
  });
  return {
    files,
    open,
    transport: {
      send(message) {
        if (control.readyState === 'open') control.send(JSON.stringify(message));
      },
      onReceive(handler) {
        handlers.add(handler);
        // After the code that subscribes has finished: the layers above the session listen by then too.
        if (waiting.length > 0)
          queueMicrotask(() => {
            for (const m of waiting.splice(0)) for (const h of handlers) h(m);
          });
        return () => handlers.delete(handler);
      },
    },
    onClosed(cb) {
      closedHandlers.add(cb);
      return () => closedHandlers.delete(cb);
    },
    close() {
      pc.close();
      finish();
    },
  };
}

function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout();
      reject(new LinkFailed('unreachable'));
    }, ms);
    p.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e)),
    );
  });
}

/** The central's side: an offer for one device. */
export async function createOffer(): Promise<PendingOffer> {
  const pc = new RTCPeerConnection(CONFIG);
  const { control, files, early } = channels(pc);
  await pc.setLocalDescription(await pc.createOffer());
  let code: string;
  try {
    code = await localCode(pc);
  } catch (e) {
    pc.close();
    throw e;
  }
  return {
    code,
    async accept(answer) {
      await pc.setRemoteDescription(answer);
      await withTimeout(Promise.all([opened(control), opened(files)]), OPEN_MS, () => pc.close());
      return makeLink(pc, control, files, early);
    },
    cancel: () => pc.close(),
  };
}

/** The joining device's side: an answer to an offer read from the central. */
export async function answerOffer(offer: Description): Promise<PendingAnswer> {
  const pc = new RTCPeerConnection(CONFIG);
  const { control, files, early } = channels(pc);
  await pc.setRemoteDescription(offer);
  await pc.setLocalDescription(await pc.createAnswer());
  let code: string;
  try {
    code = await localCode(pc);
  } catch (e) {
    pc.close();
    throw e;
  }
  let cancel: () => void = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => {
      pc.close();
      reject(new LinkFailed('cancelled'));
    };
  });
  const link = Promise.race([Promise.all([opened(control), opened(files)]).then(() => makeLink(pc, control, files, early)), cancelled]);
  // An unanswered promise must not surface as an unhandled rejection when cancelled.
  link.catch(() => {});
  return { code, link, cancel };
}
