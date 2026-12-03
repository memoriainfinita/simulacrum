// SPDX-License-Identifier: GPL-3.0-or-later
// Output windows on the central's own computer (board AI): "Abrir ventana de
// salida" opens a window of this browser with the central's offer; the window
// answers it and hands the answer back over BroadcastChannel, so no QR or
// code is read. The window is dragged to the extended monitor and put in full
// screen by hand: the app does not choose the monitor. Each window gets an
// instance id of its own (`win`), since windows of one browser share storage.
import type { CentralNet } from './central.ts';

const CHANNEL = 'simulacrum-local-pair';

interface LocalAnswer {
  offer: string;
  answer: string;
}

const isAnswer = (x: unknown): x is LocalAnswer => typeof x === 'object' && x !== null && typeof (x as LocalAnswer).offer === 'string' && typeof (x as LocalAnswer).answer === 'string';

/** On the central: answers from its own windows are taken as if read from a QR. Only for the offer it is showing. */
export function listenLocalAnswers(net: CentralNet): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (e: MessageEvent) => {
    const offer = net.offer.peek();
    if (!isAnswer(e.data) || offer.status !== 'ready' || offer.code !== e.data.offer) return;
    void net.accept(e.data.answer);
  };
  return () => channel.close();
}

/** On the window: its answer, back to the central that opened it. */
export function sendLocalAnswer(offer: string, answer: string): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ offer, answer } satisfies LocalAnswer);
  channel.close();
}

const randomWin = () => [...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** The address of a new output window: the offer, joining as actor, local, with a window id of its own. */
export function outputWindowUrl(offerUrl: string, win: string = randomWin()): string {
  const u = new URL(offerUrl);
  u.search = `?join&as=actor&local&win=${win}`;
  return u.href;
}

/** Opens it as a window of its own, to drag to the monitor. */
export function openOutputWindow(offerUrl: string): boolean {
  return window.open(outputWindowUrl(offerUrl), '_blank', 'popup,width=960,height=540') !== null;
}
