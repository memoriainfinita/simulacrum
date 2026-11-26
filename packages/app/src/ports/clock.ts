// SPDX-License-Identifier: GPL-3.0-or-later
import type { Clock } from '@simulacrum/core';

/** Monotonic from performance.now() (restarts with the page); wall from Date.now(). */
export const browserClock: Clock = {
  monotonic: () => Math.round(performance.now() * 1000),
  wall: () => Date.now() * 1000,
};
