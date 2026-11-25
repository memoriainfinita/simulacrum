// SPDX-License-Identifier: GPL-3.0-or-later
// Offset to the central device by ping-pong with four timestamps per sample:
// t0 local send, t1 central receive, t2 central send, t3 local receive.
// Assumes a symmetric route, as in the 2026-11-04 test.

export interface PingSample {
  t0: number;
  t1: number;
  t2: number;
  t3: number;
}

export interface OffsetEstimate {
  /** central = local + offsetUs */
  offsetUs: number;
  rttUs: number;
  samples: number;
}

export function estimateOffset(samples: readonly PingSample[]): OffsetEstimate | null {
  const valid = samples
    .map((s) => ({ offset: (s.t1 - s.t0 + (s.t2 - s.t3)) / 2, rtt: s.t3 - s.t0 - (s.t2 - s.t1) }))
    .filter((s) => s.rtt >= 0);
  if (valid.length === 0) return null;
  // Keep the faster half: queueing delay inflates RTT and skews the offset.
  valid.sort((a, b) => a.rtt - b.rtt);
  const best = valid.slice(0, Math.max(1, Math.ceil(valid.length / 2)));
  const offsets = best.map((s) => s.offset).sort((a, b) => a - b);
  const mid = offsets.length >> 1;
  const median = offsets.length % 2 ? offsets[mid]! : (offsets[mid - 1]! + offsets[mid]!) / 2;
  return { offsetUs: Math.round(median), rttUs: Math.round(best[0]!.rtt), samples: valid.length };
}
