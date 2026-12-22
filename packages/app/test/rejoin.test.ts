// SPDX-License-Identifier: GPL-3.0-or-later
// Coming back after leaving the page (design of 2026-12-22): the SDP edits and the record's age.
import { describe, expect, it } from 'vitest';
import { credsOf, newCredentials, setCreds, stripCandidates } from '../src/net/rtc.ts';
import { isFresh, RETURN_FOR_MS } from '../src/net/rejoin.ts';

const SDP = [
  'v=0',
  'o=- 1 2 IN IP4 127.0.0.1',
  'a=group:BUNDLE 0',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
  'a=candidate:1 1 udp 2122260223 192.168.1.5 50000 typ host',
  'a=ice-ufrag:abcd',
  'a=ice-pwd:0123456789012345678901',
  'a=candidate:2 1 udp 1686052607 203.0.113.9 50000 typ srflx raddr 192.168.1.5 rport 50000',
  'a=fingerprint:sha-256 AA:BB',
  '',
].join('\r\n');

describe('SDP edits', () => {
  it('strips every candidate and nothing else', () => {
    const s = stripCandidates(SDP);
    expect(s).not.toMatch(/a=candidate:/);
    expect(s.split('\r\n')).toHaveLength(SDP.split('\r\n').length - 2);
    expect(s).toContain('a=fingerprint:sha-256 AA:BB');
  });

  it('sets the credentials and reads them back', () => {
    const c = newCredentials();
    const s = setCreds(SDP, c);
    expect(credsOf(s)).toEqual(c);
    expect(s).toContain('a=candidate:1');
  });

  it('makes credentials within ICE limits, of ice-char only', () => {
    for (let i = 0; i < 20; i++) {
      const c = newCredentials();
      expect(c.ufrag).toMatch(/^[A-Za-z0-9]{4,256}$/);
      expect(c.pwd).toMatch(/^[A-Za-z0-9]{22,256}$/);
    }
  });

  it('reads no credentials from an SDP without them', () => {
    expect(credsOf('v=0\r\n')).toBeNull();
  });
});

describe('return record', () => {
  const now = 1_800_000_000_000;
  it('is fresh within its age', () => {
    expect(isFresh({ savedAt: now }, now)).toBe(true);
    expect(isFresh({ savedAt: now - RETURN_FOR_MS }, now)).toBe(true);
  });
  it('is stale past it, or from the future (a clock moved)', () => {
    expect(isFresh({ savedAt: now - RETURN_FOR_MS - 1 }, now)).toBe(false);
    expect(isFresh({ savedAt: now + 2 * 60_000 }, now)).toBe(false);
  });
});
