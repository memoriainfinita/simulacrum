// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import encodeQR from 'qr';
import decodeQR from 'qr/decode.js';
import { decodeDescription, encodeDescription, joinUrl } from '../src/net/pairingCode.ts';
import { defaultDeviceName, windowSuffix } from '../src/net/identity.ts';
import { outputWindowUrl } from '../src/net/localPair.ts';

// An offer as Chrome writes it, with one mDNS host candidate (586 bytes in the 2026-11-04 test).
const SDP = [
  'v=0',
  'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0',
  'a=extmap-allow-mixed',
  'a=msid-semantic: WMS',
  'm=application 53411 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 0.0.0.0',
  'a=candidate:1467250027 1 udp 2122260223 3f1b7a52-8e1c-4f0e-9d0c-2b7e9a1c4d55.local 53411 typ host generation 0 network-id 1',
  'a=ice-ufrag:Hq7c',
  'a=ice-pwd:3rKxWq9yZ1vB2nT5mL8pR4sD',
  'a=ice-options:trickle',
  'a=fingerprint:sha-256 4A:1B:9C:2D:7E:3F:60:81:A2:B3:C4:D5:E6:F7:08:19:2A:3B:4C:5D:6E:7F:80:91:A2:B3:C4:D5:E6:F7:08:19',
  'a=setup:actpass',
  'a=mid:0',
  'a=sctp-port:5000',
  'a=max-message-size:262144',
  '',
].join('\r\n');

describe('pairing code', () => {
  it('round-trips an offer and an answer', async () => {
    for (const type of ['offer', 'answer'] as const) {
      const code = await encodeDescription({ type, sdp: SDP });
      expect(code).toMatch(/^1[oa][A-Za-z0-9_-]+$/);
      expect(code.length).toBeLessThan(SDP.length);
      expect(await decodeDescription(code)).toEqual({ status: 'ok', description: { type, sdp: SDP } });
    }
  });

  it('reads a whole join address and ignores spaces and line breaks', async () => {
    const code = await encodeDescription({ type: 'offer', sdp: SDP });
    const url = joinUrl('https://example.org/simulacrum/?editor&project=p-1', code);
    expect(url).toBe(`https://example.org/simulacrum/?join#${code}`);
    expect((await decodeDescription(`  ${url}\n`)).status).toBe('ok');
    const broken = code.slice(0, 20) + '\n ' + code.slice(20);
    expect((await decodeDescription(broken)).status).toBe('ok');
  });

  it('refuses what is not a code, and a code from a newer version', async () => {
    expect(await decodeDescription('hola')).toEqual({ status: 'invalid' });
    expect(await decodeDescription('1oAAAA')).toEqual({ status: 'invalid' });
    const code = await encodeDescription({ type: 'offer', sdp: SDP });
    expect(await decodeDescription('2' + code.slice(1))).toEqual({ status: 'newer' });
    // Compressed text that is not an SDP.
    const other = await encodeDescription({ type: 'offer', sdp: 'no es un sdp' });
    expect(await decodeDescription(other)).toEqual({ status: 'invalid' });
  });

  it('fits a QR that the reader reads back', async () => {
    const url = joinUrl('https://example.org/simulacrum/', await encodeDescription({ type: 'offer', sdp: SDP }));
    const bits = encodeQR(url, 'raw', { ecc: 'medium', border: 2 });
    const scale = 4;
    const size = bits.length * scale;
    const data = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const v = bits[Math.floor(y / scale)]![Math.floor(x / scale)] ? 0 : 255;
        const i = (y * size + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = v;
        data[i + 3] = 255;
      }
    expect(decodeQR({ width: size, height: size, data })).toBe(url);
  });
});

describe('device name', () => {
  it('names the browser and the system until the user gives a name', () => {
    expect(defaultDeviceName('Mozilla/5.0 (Linux; Android 14; 23078PND5G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36')).toBe('Chrome · Android');
    expect(defaultDeviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:155.0) Gecko/20100101 Firefox/155.0')).toBe('Firefox · Windows');
  });
});

describe('output windows (AI)', () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };

  it('a window opened by the central joins as actor, locally, with an id of its own and the offer after #', () => {
    const u = new URL(outputWindowUrl('https://example.org/app/?join#OFFER', 'a1b2c3'));
    expect(u.searchParams.get('as')).toBe('actor');
    expect(u.searchParams.has('local')).toBe(true);
    expect(u.searchParams.get('win')).toBe('a1b2c3');
    expect(u.hash).toBe('#OFFER');
  });

  it('the window keeps its part of the id across reloads; an ordinary window has none', () => {
    const store = memory();
    expect(windowSuffix('?join&win=a1b2c3', store)).toBe('a1b2c3');
    expect(windowSuffix('?join', store)).toBe('a1b2c3');
    expect(windowSuffix('?join', memory())).toBeNull();
    expect(windowSuffix('?join&win=../x', memory())).toBeNull();
  });
});
