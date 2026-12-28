// SPDX-License-Identifier: GPL-3.0-or-later
// Fingerprint of what one device plays in a take, stored in the log header.
// If the flow is edited after recording, replaying the log no longer gives
// what was shot; export compares the fingerprint and warns. It detects
// changes, nothing more: it is not a cryptographic hash.
import type { EngineContext } from '../engine/context.ts';
import { notice, type Notice } from '../notice.ts';

/** Editor labels (screen, rule, element and device names, what a variable or order is for) and map positions do not change what plays. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      if (key === 'name' || key === 'map' || key === 'purpose') continue;
      out[key] = canonical((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

/** 53-bit string hash (two 32-bit lanes), as hex. */
function hash53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/**
 * What the engine reads for this device: its flow, the scene settings, the
 * take's initial state and the media it uses. Not the recordings list, which
 * grows after each take.
 */
export function flowFingerprint(ctx: EngineContext, takeId: string | null): string {
  const { scene, participant, device } = ctx;
  const take = scene.takes.find((t) => t.id === takeId);
  const used = new Set<string>();
  JSON.stringify(participant, (k, x) => {
    if (typeof x === 'string' && /mediaId$/i.test(k)) used.add(x);
    return x;
  });
  const media = [...ctx.media.values()].filter((m) => used.has(m.id)).sort((a, b) => (a.id < b.id ? -1 : 1));
  const { calibration: _c, tracking: _t, ...plays } = device;
  const subject = {
    participant,
    device: plays,
    scene: { locale: scene.locale, fiction: scene.fiction, variables: scene.variables, messages: scene.messages, commands: scene.commands, slate: scene.slate },
    take: take ? { durationUs: take.durationUs, initial: take.initial } : null,
    media,
  };
  return hash53(JSON.stringify(canonical(subject)));
}

/** Before exporting a take: null when the log was recorded with the flow as it is now. */
export function checkLogFlow(ctx: EngineContext, header: { takeId: string | null; deviceId: string; flow: string }): Notice | null {
  return flowFingerprint(ctx, header.takeId) === header.flow ? null : notice('logProjectChanged', { takeId: header.takeId ?? '', deviceId: header.deviceId });
}
