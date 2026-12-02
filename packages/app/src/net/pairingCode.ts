// SPDX-License-Identifier: GPL-3.0-or-later
// The pairing code (board F): a WebRTC session description, offer or answer,
// carried by hand (QR or copied text) because there is no server. The whole
// SDP is compressed rather than rebuilt from its fields: Chrome and Firefox do
// not accept the same trimmed SDP, and the whole one fits a QR comfortably.
// Format: "1" (code version), "o" or "a", then deflate-raw of the SDP in
// base64url.

export type DescriptionType = 'offer' | 'answer';

export interface Description {
  type: DescriptionType;
  sdp: string;
}

const VERSION = '1';

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function encodeDescription(d: Description): Promise<string> {
  const packed = await pipe(new TextEncoder().encode(d.sdp), new CompressionStream('deflate-raw'));
  return VERSION + (d.type === 'offer' ? 'o' : 'a') + toBase64Url(packed);
}

export type DecodeResult = { status: 'ok'; description: Description } | { status: 'invalid' } | { status: 'newer' };

/**
 * Reads a code as typed, pasted or scanned: spaces and line breaks are
 * ignored, and a whole join address is accepted (the code is after "#").
 */
export async function decodeDescription(input: string): Promise<DecodeResult> {
  let text = input.trim();
  const hash = text.lastIndexOf('#');
  if (hash >= 0) text = text.slice(hash + 1);
  text = text.replace(/\s+/g, '');
  if (!/^[0-9][oa][A-Za-z0-9_-]+$/.test(text)) return { status: 'invalid' };
  if (text[0] !== VERSION) return { status: 'newer' };
  try {
    const sdp = new TextDecoder('utf-8', { fatal: true }).decode(await pipe(fromBase64Url(text.slice(2)), new DecompressionStream('deflate-raw')));
    if (!sdp.startsWith('v=0')) return { status: 'invalid' };
    return { status: 'ok', description: { type: text[1] === 'o' ? 'offer' : 'answer', sdp } };
  } catch {
    return { status: 'invalid' };
  }
}

/** The address a device opens to join: the app itself, with the offer after "#" (never sent to any server). */
export function joinUrl(appUrl: string, code: string): string {
  const u = new URL(appUrl);
  u.search = '?join';
  u.hash = code;
  return u.href;
}
