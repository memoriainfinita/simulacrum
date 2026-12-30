// SPDX-License-Identifier: GPL-3.0-or-later
// "Entrar en simulación" on a joined device: its part of the active scene,
// received from the central, played full screen; out of the active scene,
// its rest screen (board BB). With the clock stopped, a new active scene or a
// new copy of it starts the device again; with it running nothing changes.
// Joined, the scene clock comes from the central (DeviceLink): until it says
// where the scene stands the device waits at the start of its take.
import { effect } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import type { Project, SystemPack } from '@simulacrum/core';
import { ActorApp } from '../actor/ActorApp.tsx';
import { ActorHost } from '../actor/host.ts';
import { currentHost } from '../actor/current.ts';
import { RestView } from '../actor/stage.tsx';
import { RestMenu } from '../actor/RestMenu.tsx';
import { t } from '../i18n.ts';
import type { PreparingActor, SceneSource } from './actorSource.ts';
import { DeviceLink } from '../net/deviceLink.ts';
import { browserClock } from '../ports/clock.ts';
import { browserStorage, noStorage } from '../ports/storage.ts';
import { noTransport } from '../ports/transport.ts';
import { settings } from '../settings.ts';
import { pendingUpdate } from '../sw/pending.ts';
import { packOf as packOfProject } from '../system/packs.ts';
import { RePair } from './RePair.tsx';

type Shown = { kind: 'loading' } | { kind: 'rest'; slice: Project | null } | { kind: 'play'; host: ActorHost; slice: Project; received: SceneSource };

/** The pack the device of a slice draws with. */
export function packOf(slice: Project | null): SystemPack | null {
  const device = slice?.devices[0];
  return slice && device ? packOfProject(slice, device.profile.systemId, device.type) : null;
}

/** Any part this device holds of the project: its device and pack, for the rest screen. */
async function anySlice(received: SceneSource | null, held: Record<string, string>): Promise<Project | null> {
  if (!received) return null;
  for (const sceneId of Object.keys(held)) {
    const s = await received.scene(sceneId);
    if (s && s.devices.length > 0) return s;
  }
  return null;
}

export function Simulation({ actor, muted, onLeave }: { actor: PreparingActor; muted: boolean; onLeave: () => void }) {
  const [shown, setShown] = useState<Shown>({ kind: 'loading' });
  const [rePair, setRePair] = useState(false);
  const active = actor.active.value;
  const plays = actor.plays.value;
  const arrivals = actor.arrivals.value;
  const deviceId = actor.deviceId.value;
  useEffect(() => {
    if (actor.clockRunning.peek()) return;
    let gone = false;
    let host: ActorHost | null = null;
    let stopWatch = () => {};
    let link: DeviceLink | null = null;
    void (async () => {
      const received = actor.project();
      const slice = plays && active && received ? await received.scene(active.sceneId) : null;
      if (gone) return;
      const scene = slice?.scenes.find((s) => s.id === active?.sceneId);
      if (!slice || !scene || !received || !deviceId || !scene.participants.some((p) => p.deviceId === deviceId)) {
        const rest = await anySlice(received, actor.held.peek());
        if (gone) return;
        if (actor.central && deviceId) {
          link = new DeviceLink(actor.central, deviceId, false, actor.checks);
          link.attach(null);
        }
        setShown({ kind: 'rest', slice: rest });
        return;
      }
      // Joined: the clock, the other devices and the log go through the central.
      if (actor.central) link = new DeviceLink(actor.central, deviceId, scene.recordInputs, actor.checks);
      const h = await ActorHost.start({
        project: slice,
        sceneId: scene.id,
        deviceId,
        takeId: scene.takes[0]?.id ?? null,
        // On its own the clock starts on entering; joined, the operator starts it.
        autoStart: actor.solo,
        clock: browserClock,
        transport: link?.transport ?? noTransport,
        storage: link?.storage ?? (actor.solo ? browserStorage(deviceId) : noStorage),
        offsetUs: actor.central?.current.peek()?.estimate.peek()?.offsetUs ?? 0,
        files: received.files,
        // On its own, this browser's; joined, the central says which with each take.
        lateUs: settings.peek().lateDropMs * 1000,
      });
      if (gone) {
        void h.stop();
        return;
      }
      host = h;
      currentHost.value = h;
      link?.attach(h);
      h.sounds.muted = muted;
      // The central refuses to send and the device keeps its scene while this clock runs.
      stopWatch = effect(() => {
        const clock = h.frame.value?.state.clock;
        actor.clockRunning.value = clock?.running ?? false;
        if (actor.underWay) actor.underWay.value = clock !== undefined && (clock.running || clock.baseUs > 0);
      });
      if (import.meta.env.DEV) Object.assign(globalThis, { simHost: h });
      setShown({ kind: 'play', host: h, slice, received });
    })();
    return () => {
      gone = true;
      stopWatch();
      if (currentHost.peek() === host) currentHost.value = null;
      link?.dispose();
      actor.clockRunning.value = false;
      if (actor.underWay) actor.underWay.value = false;
      if (host) void host.save().finally(() => host?.stop());
    };
  }, [active?.sceneId, plays, arrivals, deviceId]);

  if (shown.kind === 'loading') return <div class="sim-sim-loading" aria-busy="true" aria-label={t.net.enterSimulation} style={{ position: 'fixed', inset: 0, background: '#000' }} />;
  // Without the central, Reemparejar in the actor's menu (board AV), playing or resting.
  const lost = actor.central !== undefined && actor.central.current.value === null && actor.rejoin !== undefined;
  const restDevice = shown.kind === 'rest' ? (shown.slice?.devices.find((d) => d.id === deviceId) ?? shown.slice?.devices[0] ?? null) : null;
  return (
    <>
      {shown.kind === 'rest' ? (
        <>
          <RestView device={restDevice} pack={packOf(shown.slice)} locale={shown.slice?.scenes[0]?.locale ?? t.locale} />
          <RestMenu gesture={restDevice?.simulation.hiddenGesture ?? null} onExit={onLeave} onRePair={lost ? () => setRePair(true) : null} />
        </>
      ) : (
        <ActorApp host={shown.host} pack={packOf(shown.slice)} files={shown.received.files} onExit={onLeave} onRePair={lost ? () => setRePair(true) : null} update={pendingUpdate} />
      )}
      {rePair && lost && (
        <RePair
          onLinked={(link) => {
            setRePair(false);
            actor.rejoin?.(link);
          }}
          onClose={() => setRePair(false)}
        />
      )}
    </>
  );
}
