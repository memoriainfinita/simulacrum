// SPDX-License-Identifier: GPL-3.0-or-later
// Development traces for the e2e tests: a short ring kept on `globalThis.simTrace`
// that a test dumps when it fails. In a production build `import.meta.env.DEV`
// is false and every call is dropped with the module.
const KEEP = 300;

export interface TraceEntry {
  /** performance.now() of the page, in ms. */
  t: number;
  tag: string;
  data: unknown;
}

export function trace(tag: string, data: unknown): void {
  if (!import.meta.env.DEV) return;
  const g = globalThis as { simTrace?: TraceEntry[] };
  const ring = (g.simTrace ??= []);
  ring.push({ t: Math.round(performance.now()), tag, data });
  if (ring.length > KEEP) ring.splice(0, ring.length - KEEP);
}
