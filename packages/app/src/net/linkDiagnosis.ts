// SPDX-License-Identifier: GPL-3.0-or-later
// Why a pairing did not open, told from what ICE saw while it waited (design
// of 2026-12-22, docs/captura-2026-12-22.md). Only positive evidence changes
// the cause: a count the browser does not report (Firefox gives no
// requestsReceived) or a zero proves nothing, and ends in the neutral cause.
// Nothing here concludes that the wifi keeps the devices apart: on the PC no
// case proved it. A case measured between real devices is added here as a new
// rule; the ones below stay true.
// Measured on the PC (spikes/results/ice-watch/, 2026-12-22): a Chrome central
// answers the joining device's checks before it has the answer; a Chrome
// joining device then reaches ICE "connected" and its counters rise every few
// seconds, and when the central closes it goes "disconnected" some 9 s later.
// A Firefox joining device checks once and waits quietly. A Firefox central
// answers nothing before it has the answer.

export type IceState = 'new' | 'checking' | 'connected' | 'completed' | 'disconnected' | 'failed' | 'closed';

/** One reading of a connection's candidate pairs, summed. undefined: the browser does not report it. */
export interface IceSample {
  ice: IceState;
  requestsReceived: number | undefined;
  responsesReceived: number | undefined;
}

export interface IceEvidence {
  /** The other side answered this side's checks: it is reachable. */
  seen: boolean;
  /** This side reached ICE "connected" (a Chrome device joining a Chrome central does before the answer is in). */
  wasConnected: boolean;
  /** Checks arrived from the other side. */
  requests: boolean;
  /** Readings in a row "disconnected" after having been connected. */
  lostStreak: number;
  /** Connected once, and now failed or disconnected long enough: the other side has gone. */
  gone: boolean;
}

export const NO_EVIDENCE: IceEvidence = { seen: false, wasConnected: false, requests: false, lostStreak: 0, gone: false };

/** Readings "disconnected" in a row (one a second) before the other side counts as gone: a short cut of the wifi recovers. */
export const GONE_AFTER = 3;

const positive = (n: number | undefined) => n !== undefined && n > 0;

export function addSample(e: IceEvidence, s: IceSample): IceEvidence {
  const connected = s.ice === 'connected' || s.ice === 'completed';
  const wasConnected = e.wasConnected || connected;
  const lostStreak = wasConnected && s.ice === 'disconnected' ? e.lostStreak + 1 : 0;
  return {
    seen: e.seen || connected || positive(s.responsesReceived),
    wasConnected,
    requests: e.requests || positive(s.requestsReceived),
    lostStreak,
    gone: e.gone || lostStreak >= GONE_AFTER || (wasConnected && s.ice === 'failed'),
  };
}

/** The joining device's link failed on its own: the central had seen it and did not take the answer in time, or nothing is known. */
export function joinFailure(e: IceEvidence): 'centralGone' | 'expired' | 'unreachable' {
  if (e.gone) return 'centralGone';
  return e.seen ? 'expired' : 'unreachable';
}

/** The central's link did not open after the answer went in. */
export function centralFailure(e: IceEvidence): 'contacted' | 'unreachable' {
  return e.requests ? 'contacted' : 'unreachable';
}
