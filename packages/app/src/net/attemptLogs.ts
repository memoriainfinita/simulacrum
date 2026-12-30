// SPDX-License-Identifier: GPL-3.0-or-later
// Which lines of a real device's log the central keeps (block 12, part 4):
// those of an attempt being recorded that the device played from its start,
// once. What the device had not sent yet when the attempt ends (it writes in
// bursts) still counts for a moment. Each `take` gives the device a new log:
// a second header in the same attempt is where the first one ends.

/** After an attempt ends, what its devices still held arrives within this. */
export const TAIL_MS = 3000;

interface Entry {
  attempt: string;
  /** Told from 00:00, while the attempt was being recorded. */
  whole: boolean;
  headed: boolean;
  closed: boolean;
  endedAt: number | null;
}

export const attemptKey = (takeId: string | null, run: number): string => `${takeId}#${run}`;

export class AttemptLogs {
  private readonly entries = new Map<string, Entry[]>();

  /** The device goes to where an attempt stands; only the first time in each counts. */
  told(deviceId: string, attempt: string, whole: boolean, nowMs: number): void {
    const mine = (this.entries.get(deviceId) ?? []).filter((e) => e.attempt === attempt || (e.endedAt !== null && nowMs - e.endedAt < TAIL_MS));
    if (!mine.some((e) => e.attempt === attempt)) mine.push({ attempt, whole, headed: false, closed: false, endedAt: null });
    this.entries.set(deviceId, mine);
  }

  /** The device enters the simulation again: what it played before is over. */
  entered(deviceId: string): void {
    for (const e of this.entries.get(deviceId) ?? []) e.closed = true;
  }

  ended(attempt: string, nowMs: number): void {
    for (const list of this.entries.values()) for (const e of list) if (e.attempt === attempt) e.endedAt ??= nowMs;
  }

  /** Whether these lines are kept. */
  takes(deviceId: string, attempt: string, text: string, nowMs: number): boolean {
    const e = this.entries.get(deviceId)?.find((x) => x.attempt === attempt);
    if (!e || !e.whole || e.closed) return false;
    if (e.endedAt !== null && nowMs - e.endedAt >= TAIL_MS) return false;
    const header = text.startsWith('{"kind":"header"');
    // Lines without their header, or another log of the same attempt.
    if (header === e.headed) {
      e.closed = true;
      return false;
    }
    e.headed = true;
    return true;
  }
}
