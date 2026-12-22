// SPDX-License-Identifier: GPL-3.0-or-later
// Coming back after leaving the page by accident (design of 2026-12-22).
// While an actor plays, the central keeps a standby connection for it (Reserves) and the actor keeps what it needs to
// come back on it (ReturnKeeper, in IndexedDB): reopened, the app goes to
// "Volver a la escena" and links again without a QR. Where the central cannot
// keep one (a Firefox central), or the device's browser cannot fix its ICE
// credentials, the device comes back with Reemparejar.
import { effect, signal, type ReadonlySignal } from '@preact/signals';
import type { Wire } from '@simulacrum/core';
import { decodeDescription, encodeDescription, type Description } from './pairingCode.ts';
import { PeerSession } from './peer.ts';
import { createReserve, newCredentials, rehearseReturn, type IceCredentials, type Reserve, type ReturnKey } from './rtc.ts';
import { browserClock } from '../ports/clock.ts';
import type { CentralLink } from './centralLink.ts';

const DB = 'simulacrum-rejoin';
const STORE = 'kv';
/** A record older than this is not offered on reopening: the take it belonged to is long over. */
export const RETURN_FOR_MS = 12 * 60 * 60 * 1000;
/** How often a playing device stamps its record, so its age says when it last played. */
const STAMP_EVERY_MS = 60_000;

/** What a device in the simulation keeps to come back to it. */
export interface ReturnRecord {
  /** This browser's id on the network: the central keeps its device for it. */
  instanceId: string;
  projectId: string;
  deviceId: string;
  deviceName: string;
  /** The standby connection's offer, the credentials and the certificate; null: back with Reemparejar. */
  key: { offer: Description; creds: IceCredentials; certificate: RTCCertificate } | null;
  savedAt: number;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function get<T>(key: string): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const r = db.transaction(STORE).objectStore(STORE).get(key);
      r.onsuccess = () => resolve(r.result as T | undefined);
      r.onerror = () => reject(r.error);
    });
  } finally {
    db.close();
  }
}

async function put(key: string, value: unknown | undefined): Promise<void> {
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      if (value === undefined) tx.objectStore(STORE).delete(key);
      else tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** The record to come back with, if this browser left a simulation recently. */
export async function pendingReturn(now = Date.now()): Promise<ReturnRecord | null> {
  try {
    const r = await get<ReturnRecord>('record');
    return r && isFresh(r, now) ? r : null;
  } catch {
    return null;
  }
}

export const isFresh = (r: Pick<ReturnRecord, 'savedAt'>, now: number) => now - r.savedAt <= RETURN_FOR_MS && r.savedAt <= now + 60_000;

/** Left on purpose ("Salir", Inicio): nothing to come back to. */
export async function forgetReturn(): Promise<void> {
  try {
    await put('record', undefined);
  } catch {
    // Nothing kept, nothing to forget.
  }
}

/** One certificate for this browser, kept: the central's standby knows the device by its fingerprint. */
async function certificate(): Promise<RTCCertificate> {
  const kept = await get<RTCCertificate>('certificate').catch(() => undefined);
  if (kept && kept.expires > Date.now() + 24 * 60 * 60 * 1000) return kept;
  const made = await RTCPeerConnection.generateCertificate({ name: 'ECDSA', namedCurve: 'P-256' } as EcKeyGenParams);
  await put('certificate', made).catch(() => {});
  return made;
}

/**
 * On the joined actor: answers the central's standby offers and keeps the
 * record while the device is in the simulation; leaving it (on purpose)
 * forgets the record.
 */
export class ReturnKeeper {
  private key: ReturnRecord['key'] | undefined;
  private readonly stops: (() => void)[] = [];

  constructor(
    central: CentralLink,
    private readonly who: { instanceId: string; projectId: ReadonlySignal<string | null>; device: ReadonlySignal<{ id: string; name: string } | null>; inSimulation: ReadonlySignal<boolean> },
  ) {
    this.stops.push(
      central.onMessage((m) => {
        if (m.type === 'rejoinOffer') void this.offered(central, m);
      }),
      effect(() => {
        // Tracked: into or out of the simulation, another device, another project.
        void this.who.inSimulation.value;
        void this.who.device.value;
        void this.who.projectId.value;
        void this.save();
      }),
    );
    const timer = setInterval(() => void this.save(), STAMP_EVERY_MS);
    this.stops.push(() => clearInterval(timer));
  }

  dispose(): void {
    for (const s of this.stops.splice(0)) s();
  }

  private async offered(central: CentralLink, m: Extract<Wire, { type: 'rejoinOffer' }>): Promise<void> {
    if (m.code === null) {
      this.key = null;
      return this.save();
    }
    const d = await decodeDescription(m.code);
    if (d.status !== 'ok' || d.description.type !== 'offer') return;
    let answer: Description | null = null;
    let key: ReturnRecord['key'] = null;
    try {
      const k: ReturnKey = { certificate: await certificate(), creds: newCredentials(), offer: d.description };
      answer = await rehearseReturn(k);
      if (answer) key = k;
    } catch {
      answer = null;
    }
    central.send({ type: 'rejoinAnswer', reserveId: m.reserveId, code: answer ? await encodeDescription(answer) : null });
    this.key = key;
    await this.save();
  }

  private async save(): Promise<void> {
    const device = this.who.device.peek();
    const projectId = this.who.projectId.peek();
    try {
      if (!this.who.inSimulation.peek() || !device || !projectId) {
        // Out of the simulation: on purpose, so reopening goes to Inicio.
        if (!this.who.inSimulation.peek()) await put('record', undefined);
        return;
      }
      const record: ReturnRecord = { instanceId: this.who.instanceId, projectId, deviceId: device.id, deviceName: device.name, key: this.key ?? null, savedAt: Date.now() };
      await put('record', record);
    } catch {
      // Storage refused: the device comes back with Reemparejar.
    }
  }
}

/**
 * On the central: one standby connection per actor linked here, kept while it
 * is gone. A device that comes back on it is adopted as on pairing and gets a
 * new one.
 */
export class Reserves {
  private readonly byInstance = new Map<string, { id: string; reserve: Reserve; answered: boolean; stop: () => void }>();
  /** Instances whose standby is ready to take them back (answer in, not failed). */
  readonly ready = signal<ReadonlySet<string>>(new Set());
  private n = 0;
  /** A standby failed here: this central keeps none for the rest of the session. */
  private holds = true;

  constructor(private readonly adopt: (session: PeerSession) => void) {}

  /** A linked actor: a fresh standby for it (the one before, if any, is dropped). */
  async offerTo(session: PeerSession, instanceId: string): Promise<void> {
    this.drop(instanceId);
    let reserve: Reserve | null = null;
    try {
      if (this.holds) reserve = await createReserve();
    } catch {
      reserve = null;
    }
    // A Firefox central's standby fails within seconds, and Firefox reports it as an error: none is kept.
    if (reserve?.firefox) {
      reserve.cancel();
      reserve = null;
      this.holds = false;
    }
    if (!reserve) {
      session.send({ type: 'rejoinOffer', reserveId: `r${++this.n}`, code: null });
      return;
    }
    const id = `r${Date.now().toString(36)}${++this.n}`;
    const entry = { id, reserve, answered: false, stop: () => {} };
    this.byInstance.set(instanceId, entry);
    const offFailed = effect(() => {
      if (!reserve.failed.value) return;
      // This central's standby does not hold: the device will come back with Reemparejar, and the next ones too.
      this.holds = false;
      this.drop(instanceId);
      if (session.open.peek()) session.send({ type: 'rejoinOffer', reserveId: id, code: null });
    });
    const offAnswer = session.onMessage((m) => {
      if (m.type !== 'rejoinAnswer' || m.reserveId !== id) return;
      if (m.code === null) return this.drop(instanceId);
      void decodeDescription(m.code).then(async (d) => {
        if (d.status !== 'ok' || d.description.type !== 'answer' || this.byInstance.get(instanceId) !== entry) return;
        try {
          await reserve.setAnswer(d.description);
          entry.answered = true;
          this.mark();
        } catch {
          this.drop(instanceId);
        }
      });
    });
    entry.stop = () => {
      offFailed();
      offAnswer();
    };
    void reserve.link.then(
      (link) => {
        if (this.byInstance.get(instanceId) !== entry) return link.close();
        // Used: the device is back; it gets a new standby once it says hello.
        entry.stop();
        this.byInstance.delete(instanceId);
        this.mark();
        this.adopt(new PeerSession(link, 'central', browserClock));
      },
      () => {},
    );
    session.send({ type: 'rejoinOffer', reserveId: id, code: reserve.code });
  }

  /** The standby kept for an instance, ready to take it back. */
  canTakeBack(instanceId: string): boolean {
    return this.ready.peek().has(instanceId);
  }

  close(): void {
    for (const id of [...this.byInstance.keys()]) this.drop(id);
  }

  private drop(instanceId: string): void {
    const e = this.byInstance.get(instanceId);
    if (!e) return;
    e.stop();
    e.reserve.cancel();
    this.byInstance.delete(instanceId);
    this.mark();
  }

  private mark(): void {
    this.ready.value = new Set([...this.byInstance].filter(([, e]) => e.answered && !e.reserve.failed.peek()).map(([id]) => id));
  }
}
