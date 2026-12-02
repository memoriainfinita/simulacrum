// SPDX-License-Identifier: GPL-3.0-or-later
// One tab edits a project; another that opens it gets it read-only, with
// "Editar aquí" (board U). The lock is a Web Lock named after the project, held
// while the tab lives. Taking it over asks the tab holding it to save and let
// go; if it does not answer (a frozen tab), the lock is stolen. The tab that
// takes over reloads, so it opens what the other one saved.
const name = (id: string) => `simulacrum-project-${id}`;
const STEAL = 'simulacrum-take-over';
const WAIT_MS = 1500;
/** How long a tab that is closing may take to let go (seconds, in a browser under load). */
const CLOSING_MS = 10_000;
/** How long a tab that edits takes to answer "who edits?". */
const ANSWER_MS = 400;

export interface ProjectLock {
  /** Whether this tab may edit. */
  held: boolean;
  /** Asks for the lock and reloads this tab to edit. */
  takeOver(): Promise<void>;
}

export interface LockEvents {
  /** Before letting go: what is waiting is saved. */
  flush(): Promise<void>;
  /** This tab no longer edits: another took the project over. */
  lost(): void;
}

/**
 * This tab writes the project from now on, without reloading (an operator
 * keeping the project it receives, board AV): the tab holding it saves and
 * lets go, or, if it does not answer, the lock is stolen; that tab becomes
 * read-only either way.
 */
export async function seizeProject(id: string, events: LockEvents): Promise<ProjectLock> {
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(name(id)) : null;
  if (channel) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 2500);
      channel.addEventListener('message', (e: MessageEvent) => {
        if (e.data?.type === 'released') {
          clearTimeout(timer);
          resolve();
        }
      });
      channel.postMessage({ type: 'release' });
    });
    channel.close();
  }
  return lockProject(id, events, true);
}

export async function lockProject(id: string, events: LockEvents, seize = false): Promise<ProjectLock> {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(name(id)) : null;
  // Without Web Locks (an old browser) every tab edits, as before this block.
  if (!locks) return { held: true, takeOver: async () => location.reload() };
  let steal = seize;
  try {
    steal ||= sessionStorage.getItem(STEAL) === id;
    sessionStorage.removeItem(STEAL);
  } catch {
    // No sessionStorage: ask normally.
  }
  let lockRef: ProjectLock | null = null;
  let letGo: () => void = () => {};
  const holding = new Promise<void>((resolve) => (letGo = resolve));
  let acquired = false;
  const ask = (options: LockOptions) =>
    new Promise<boolean>((resolve) => {
      locks
        .request(name(id), options, async (lock) => {
          acquired = lock !== null;
          resolve(acquired);
          if (lock) await holding;
        })
        .catch(() => {
          resolve(false);
          if (!acquired) return;
          // Stolen by a tab that took the project over.
          if (lockRef) lockRef.held = false;
          events.lost();
        });
    });
  // A tab just closed or reloaded lets go a moment later: wait that moment before giving up.
  let held = await ask(steal ? { steal: true } : { signal: AbortSignal.timeout(WAIT_MS) });
  // Still taken: by a tab that edits, which answers, or by one that is closing,
  // which a browser under load lets go seconds later. Only then is it worth waiting.
  if (!held && !steal && channel && !(await someoneEdits(channel))) held = await ask({ signal: AbortSignal.timeout(CLOSING_MS) });
  const lock: ProjectLock = {
    held,
    async takeOver() {
      if (channel) {
        const released = new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(false), 2500);
          channel.addEventListener('message', (e: MessageEvent) => {
            if (e.data?.type === 'released') {
              clearTimeout(timer);
              resolve(true);
            }
          });
        });
        channel.postMessage({ type: 'release' });
        if (!(await released)) {
          try {
            sessionStorage.setItem(STEAL, id);
          } catch {
            // The reload asks normally and may stay read-only.
          }
        }
      }
      location.reload();
    },
  };
  lockRef = lock;
  channel?.addEventListener('message', (e: MessageEvent) => {
    if (e.data?.type === 'who' && lock.held) channel.postMessage({ type: 'here' });
    if (e.data?.type !== 'release' || !lock.held) return;
    void events
      .flush()
      .catch(() => {})
      .then(() => {
        lock.held = false;
        events.lost();
        letGo();
        channel.postMessage({ type: 'released' });
      });
  });
  return lock;
}

/** Whether a live tab holds the project: it answers on the project's channel. */
function someoneEdits(channel: BroadcastChannel): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (answer: boolean) => {
      clearTimeout(timer);
      channel.removeEventListener('message', onMessage);
      resolve(answer);
    };
    const onMessage = (e: MessageEvent) => e.data?.type === 'here' && done(true);
    const timer = setTimeout(() => done(false), ANSWER_MS);
    channel.addEventListener('message', onMessage);
    channel.postMessage({ type: 'who' });
  });
}
