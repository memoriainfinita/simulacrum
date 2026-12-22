// SPDX-License-Identifier: GPL-3.0-or-later
// Readings as measured on the PC (spikes/results/ice-watch/, 2026-12-22), and
// the ones it could not show: no zero or missing count may conclude a cause.
import { describe, expect, it } from 'vitest';
import { addSample, centralFailure, GONE_AFTER, joinFailure, NO_EVIDENCE, type IceSample } from '../src/net/linkDiagnosis.ts';

const run = (samples: IceSample[]) => samples.reduce(addSample, NO_EVIDENCE);
const s = (ice: IceSample['ice'], requestsReceived: number | undefined, responsesReceived: number | undefined): IceSample => ({ ice, requestsReceived, responsesReceived });

describe('joining device', () => {
  it('Chrome joining a Chrome central: connected before the answer, then the central closes', () => {
    const waiting = run([s('connected', 0, 5), s('connected', 0, 6), s('connected', 0, 7)]);
    expect(waiting.seen).toBe(true);
    expect(waiting.gone).toBe(false);
    const closed = [s('connected', 0, 15), ...Array.from({ length: GONE_AFTER }, () => s('disconnected', 0, 15))];
    expect(joinFailure(run([...[s('connected', 0, 5)], ...closed]))).toBe('centralGone');
  });

  it('a short disconnection is not the central going', () => {
    const e = run([s('connected', 0, 5), s('disconnected', 0, 5), s('disconnected', 0, 5), s('connected', 0, 6)]);
    expect(e.gone).toBe(false);
    expect(e.lostStreak).toBe(0);
  });

  it('failed after connected: gone', () => {
    expect(run([s('connected', 0, 3), s('failed', 0, 3)]).gone).toBe(true);
  });

  it('Firefox joining a Chrome central: one answered check, then quiet; if it gives up, the answer expired', () => {
    const e = run([s('checking', undefined, 1), s('checking', undefined, 1), s('checking', undefined, 1)]);
    expect(e.seen).toBe(true);
    expect(e.gone).toBe(false);
    expect(joinFailure(e)).toBe('expired');
  });

  it('Chrome joining a Firefox central: nothing seen, neutral', () => {
    expect(joinFailure(run([s('new', 0, 0), s('new', 0, 0)]))).toBe('unreachable');
  });

  it('Firefox with Firefox: fails without pairs, neutral', () => {
    expect(joinFailure(run([s('new', 0, 0), s('failed', 0, 0)]))).toBe('unreachable');
  });

  it('candidates that lead nowhere (isolated): neutral, never the wifi', () => {
    expect(joinFailure(run([s('checking', 0, 0), s('checking', 0, 0), s('failed', 0, 0)]))).toBe('unreachable');
  });

  it('a missing count is no evidence', () => {
    expect(joinFailure(run([s('checking', undefined, undefined), s('failed', undefined, undefined)]))).toBe('unreachable');
  });
});

describe('central', () => {
  it('Chrome central: checks arrived from a device, the link did not open', () => {
    expect(centralFailure(run([s('checking', 1, 0), s('checking', 3, 0), s('closed', 0, 0)]))).toBe('contacted');
  });

  it('Firefox central does not report requestsReceived: neutral', () => {
    expect(centralFailure(run([s('new', undefined, 0), s('checking', undefined, 0)]))).toBe('unreachable');
  });

  it('nothing arrived: neutral', () => {
    expect(centralFailure(run([s('checking', 0, 0), s('failed', 0, 0)]))).toBe('unreachable');
  });
});
