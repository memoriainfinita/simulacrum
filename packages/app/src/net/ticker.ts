// SPDX-License-Identifier: GPL-3.0-or-later
// A steady tick for the links' heartbeat. A page's own timers slow down to
// once a minute after a while hidden (Chrome's intensive throttling), which
// would make the other devices take a hidden central for gone; a dedicated
// worker's timer keeps its pace, and its messages wake the page.
const ticks = new Set<() => void>();
let worker: Worker | null = null;
let fallback: ReturnType<typeof setInterval> | null = null;

const TICK_MS = 1000;

function start() {
  try {
    const src = `setInterval(() => postMessage(0), ${TICK_MS});`;
    worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    worker.onmessage = () => {
      for (const cb of ticks) cb();
    };
  } catch {
    fallback = setInterval(() => {
      for (const cb of ticks) cb();
    }, TICK_MS);
  }
}

/** Calls cb about once a second, also while the page is hidden. */
export function everySecond(cb: () => void): () => void {
  if (!worker && fallback === null) start();
  ticks.add(cb);
  return () => {
    ticks.delete(cb);
    if (ticks.size > 0) return;
    worker?.terminate();
    worker = null;
    if (fallback !== null) clearInterval(fallback);
    fallback = null;
  };
}
