// SPDX-License-Identifier: GPL-3.0-or-later
// A direct WebRTC link between two devices of the local network, opened with
// codes carried by hand (pairingCode.ts). No ICE servers: the devices are on
// the same network. The offer and the answer wait until every candidate is
// gathered, since nothing carries candidates afterwards.
// Two channels, both negotiated (same ids on both sides, no announcement):
// "control" for protocol messages, reliable and ordered; "files" for media and
// projects in chunks, so a large file never holds up a clock command.
import { computed, signal, type ReadonlySignal } from '@preact/signals';
import { parseWire, type Transport, type Wire } from '@simulacrum/core';
import { encodeDescription, type Description } from './pairingCode.ts';
import { addSample, centralFailure, joinFailure, NO_EVIDENCE, type IceEvidence, type IceSample, type IceState } from './linkDiagnosis.ts';

const CONFIG: RTCConfiguration = { iceServers: [] };
const GATHER_MS = 4000;
/** After the answer is in, how long the two sides have to find each other. */
const OPEN_MS = 15000;
/** How often ICE is read while a side waits (linkDiagnosis.ts). */
const SAMPLE_MS = 1000;

/**
 * unreachable: nothing is known (the neutral cause). expired: the joining
 * device had been seen by the central, which did not take its answer in time.
 * centralGone: the central closed the offer this device answered. contacted:
 * on the central, a device had reached it, but the link did not open.
 */
export type LinkError = 'noNetwork' | 'unreachable' | 'cancelled' | 'expired' | 'centralGone' | 'contacted';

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
  /** Checks have arrived from a device that read this offer (only a Chrome central sees them before the answer). */
  contact: ReadonlySignal<boolean>;
  /** Takes the answer of the device that read this offer. */
  accept(answer: Description): Promise<PeerLink>;
  cancel(): void;
}

export interface PendingAnswer {
  code: string;
  /** What ICE has seen while this answer waits for the central. */
  evidence: ReadonlySignal<IceEvidence>;
  /** This browser is Firefox (its own description says so). */
  firefox: boolean;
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

async function sample(pc: RTCPeerConnection): Promise<IceSample | null> {
  if (pc.signalingState === 'closed') return null;
  const report = await pc.getStats();
  let requestsReceived: number | undefined = 0;
  let responsesReceived: number | undefined = 0;
  report.forEach((s: RTCIceCandidatePairStats) => {
    if (s.type !== 'candidate-pair') return;
    requestsReceived = requestsReceived === undefined || s.requestsReceived === undefined ? undefined : requestsReceived + s.requestsReceived;
    responsesReceived = responsesReceived === undefined || s.responsesReceived === undefined ? undefined : responsesReceived + s.responsesReceived;
  });
  return { ice: pc.iceConnectionState as IceState, requestsReceived, responsesReceived };
}

/** Reads ICE every second into the evidence until stopped or the connection closes. */
function watchIce(pc: RTCPeerConnection, onChange?: (e: IceEvidence) => void) {
  const evidence = signal(NO_EVIDENCE);
  let busy = false;
  let stopped = false;
  const timer = setInterval(() => {
    if (busy || stopped) return;
    busy = true;
    sample(pc).then(
      (s) => {
        busy = false;
        if (stopped) return;
        if (!s) return stop();
        evidence.value = addSample(evidence.peek(), s);
        onChange?.(evidence.peek());
      },
      () => (busy = false),
    );
  }, SAMPLE_MS);
  const stop = () => {
    stopped = true;
    clearInterval(timer);
  };
  return { evidence, stop };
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
  // Read from the start: checks that arrive before the answer is in are the only sign a device has reached this one.
  const watch = watchIce(pc);
  const contact = computed(() => watch.evidence.value.requests);
  return {
    code,
    contact,
    async accept(answer) {
      try {
        await pc.setRemoteDescription(answer);
        await withTimeout(Promise.all([opened(control), opened(files)]), OPEN_MS, () => pc.close());
      } catch (e) {
        if (e instanceof LinkFailed && e.reason === 'unreachable') throw new LinkFailed(centralFailure(watch.evidence.peek()));
        throw e;
      } finally {
        watch.stop();
      }
      return makeLink(pc, control, files, early);
    },
    cancel: () => {
      watch.stop();
      pc.close();
    },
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
  const firefox = /^o=mozilla/m.test(pc.localDescription?.sdp ?? '');
  let cancel: () => void = () => {};
  let fail: (reason: LinkError) => void = () => {};
  const ended = new Promise<never>((_, reject) => {
    fail = (reason) => {
      watch.stop();
      pc.close();
      reject(new LinkFailed(reason));
    };
    cancel = () => fail('cancelled');
  });
  // The answer is dropped as soon as it cannot work: the central closed the offer, or this browser gave up on its own.
  const watch = watchIce(pc, (e) => {
    if (e.gone) fail('centralGone');
    else if (pc.iceConnectionState === 'failed') fail(joinFailure(e));
  });
  const channelsOpen = Promise.all([opened(control), opened(files)]).then(
    () => {
      watch.stop();
      return makeLink(pc, control, files, early);
    },
    (e: unknown) => {
      if (e instanceof LinkFailed && e.reason === 'unreachable') fail(joinFailure(watch.evidence.peek()));
      throw e;
    },
  );
  channelsOpen.catch(() => {});
  const link = Promise.race([channelsOpen, ended]);
  // An unanswered promise must not surface as an unhandled rejection when cancelled.
  link.catch(() => {});
  return { code, evidence: watch.evidence, firefox, link, cancel };
}

// ------------------------------------------------------------ coming back (design of 2026-12-22)
// A device whose page closes or reloads comes back without a QR when both
// sides settled the link beforehand (spikes/tests/rejoin.mjs): the central keeps
// a standby connection with the device's future answer already set; the device
// keeps an RTCCertificate and fixed ICE credentials, and after reloading gives
// the same answer again. Works with a Chrome central (measured with Chrome and
// Firefox devices); a Firefox central's standby fails within seconds, and the
// device then comes back with Reemparejar.

export const stripCandidates = (sdp: string) => sdp.replace(/^a=candidate:.*\r?\n/gm, '');
export const setCreds = (sdp: string, c: IceCredentials) => sdp.replace(/^a=ice-ufrag:.*$/m, `a=ice-ufrag:${c.ufrag}`).replace(/^a=ice-pwd:.*$/m, `a=ice-pwd:${c.pwd}`);
export const credsOf = (sdp: string): IceCredentials | null => {
  const ufrag = /^a=ice-ufrag:(.*)$/m.exec(sdp)?.[1]?.trim();
  const pwd = /^a=ice-pwd:(.*)$/m.exec(sdp)?.[1]?.trim();
  return ufrag && pwd ? { ufrag, pwd } : null;
};

export interface IceCredentials {
  ufrag: string;
  pwd: string;
}

/** Fresh credentials within ICE's limits (ufrag 4-256 characters, pwd 22-256), of ice-char only. */
export function newCredentials(): IceCredentials {
  const pick = (n: number) => {
    const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    return [...crypto.getRandomValues(new Uint8Array(n))].map((b) => abc[b % abc.length]).join('');
  };
  return { ufrag: pick(16), pwd: pick(32) };
}

export interface Reserve {
  /** The offer, sent to the device over the live link. */
  code: string;
  /** The device's future answer, without candidates (it brings them when it comes back). */
  setAnswer(answer: Description): Promise<void>;
  /** Settles when the device comes back on it. */
  link: Promise<PeerLink>;
  /** The standby failed (a Firefox central): it will not take the device back. */
  failed: ReadonlySignal<boolean>;
  /** Made by Firefox, whose standby fails within seconds (spikes/tests/rejoin.mjs). */
  firefox: boolean;
  cancel(): void;
}

/** The central's side: a standby connection for one actor. */
export async function createReserve(): Promise<Reserve> {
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
  const failed = signal(false);
  pc.addEventListener('iceconnectionstatechange', () => {
    if (pc.iceConnectionState === 'failed') failed.value = true;
  });
  const link = Promise.all([opened(control), opened(files)]).then(() => makeLink(pc, control, files, early));
  link.catch(() => {});
  return {
    code,
    async setAnswer(answer) {
      await pc.setRemoteDescription({ type: 'answer', sdp: stripCandidates(answer.sdp) });
    },
    link,
    failed,
    firefox: /^o=mozilla/m.test(pc.localDescription?.sdp ?? ''),
    cancel: () => pc.close(),
  };
}

/** What the device keeps to come back: its certificate, its credentials and the central's offer. */
export interface ReturnKey {
  certificate: RTCCertificate;
  creds: IceCredentials;
  offer: Description;
}

/**
 * The device's side, while linked: the answer it will give again after
 * reloading, made on the offer without its candidates so this rehearsal never
 * reaches the central (it would leave a DTLS handshake hanging there). null if
 * this browser refuses or ignores the fixed credentials.
 */
export async function rehearseReturn(key: ReturnKey): Promise<Description | null> {
  const pc = new RTCPeerConnection({ ...CONFIG, certificates: [key.certificate] });
  channels(pc);
  try {
    await pc.setRemoteDescription({ type: 'offer', sdp: stripCandidates(key.offer.sdp) });
    const answer = await pc.createAnswer();
    try {
      await pc.setLocalDescription({ type: 'answer', sdp: setCreds(answer.sdp ?? '', key.creds) });
    } catch {
      return null;
    }
    const got = credsOf(pc.localDescription?.sdp ?? '');
    if (!got || got.ufrag !== key.creds.ufrag || got.pwd !== key.creds.pwd) return null;
    return { type: 'answer', sdp: stripCandidates(pc.localDescription!.sdp) };
  } finally {
    pc.close();
  }
}

/** The device's side, after reloading: the same answer again; settles when the central's standby takes it. */
export async function comeBack(key: ReturnKey): Promise<PendingAnswer> {
  const pc = new RTCPeerConnection({ ...CONFIG, certificates: [key.certificate] });
  const { control, files, early } = channels(pc);
  await pc.setRemoteDescription(key.offer);
  const answer = await pc.createAnswer();
  await pc.setLocalDescription({ type: 'answer', sdp: setCreds(answer.sdp ?? '', key.creds) });
  const watch = watchIce(pc);
  let cancel: () => void = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => {
      watch.stop();
      pc.close();
      reject(new LinkFailed('cancelled'));
    };
  });
  const link = Promise.race([
    Promise.all([opened(control), opened(files)]).then(() => {
      watch.stop();
      return makeLink(pc, control, files, early);
    }),
    cancelled,
  ]);
  link.catch(() => {});
  return { code: '', evidence: watch.evidence, firefox: /^o=mozilla/m.test(pc.localDescription?.sdp ?? ''), link, cancel };
}
