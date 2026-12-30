// SPDX-License-Identifier: GPL-3.0-or-later
// Entry point. Without a query, Inicio (board O): the projects kept in this
// browser; the installed app opens there too. ?editor&project=<id> edits one
// (?editor alone opens the last one opened, or a copy of the example if there
// is none). ?join joins a scene of another device (block 12). ?play&project=<id>
// plays one on this device alone, without operator. ?actor plays the built-in example as a device, until block 12
// brings real devices:
// ?actor&scene=<id>&device=<id>&take=<id>&operator (waits for the operator
// instead of starting the clock by itself) &resume (from the saved snapshot)
// &mute (no sound at all: tests, rehearsing on a shared machine)
// The example is "This Is Not a Test" (src/example). On the development server
// only, &example=marta puts the engine's test project in its place, for the
// browser tests (dev/marta.ts).
import { render } from 'preact';
import { listenForInstall } from './system/install.ts';
import type { BecomeCentral } from './net/handoff.ts';
import { loadProject, type Project } from '@simulacrum/core';
import builtIn from './example/this-is-not-a-test.json';
import { ActorHost } from './actor/host.ts';
import { ActorApp } from './actor/ActorApp.tsx';
import { browserClock } from './ports/clock.ts';
import { httpMediaFiles } from './ports/mediaFiles.ts';
import { browserStorage } from './ports/storage.ts';
import { broadcastTransport } from './ports/transport.ts';
import { packOf } from './system/packs.ts';
import { t } from './i18n.ts';
import { DeviceServices } from './actor/deviceServices.ts';
import { startServiceWorker } from './sw/register.ts';
import { pendingUpdate as update } from './sw/pending.ts';
import { applySettings, settings } from './settings.ts';

const root = document.getElementById('app')!;
// A new version waits here until it is accepted (by the actor, with the scene clock stopped).
void startServiceWorker((apply) => (update.value = apply)).catch(() => {});
// Chrome's install prompt comes early: kept for Preparar's "Instalar".
listenForInstall();

async function exampleSource(q: URLSearchParams): Promise<{ doc: unknown; base: string }> {
  // Gone from the build: import.meta.env.DEV is false there, and the branch with its import goes with it.
  if (import.meta.env.DEV && q.get('example') === 'marta') return (await import('./dev/marta.ts')).marta();
  return { doc: builtIn, base: new URL('example/', location.href).href };
}

async function main() {
  const q = new URLSearchParams(location.search);
  const source = await exampleSource(q);
  const loaded = loadProject(source.doc);
  if (loaded.status !== 'ok') {
    render(<pre style={{ color: '#fff' }}>{JSON.stringify(loaded, null, 2)}</pre>, root);
    return;
  }
  const project = loaded.value;
  const exampleBase = source.base;
  if (!q.has('actor')) {
    // Before anything of the actor's: no full screen, wake lock or Back trap in the editor or Inicio.
    applySettings(settings.peek());
    // An operator that takes control becomes the central in this page, links and all (board AV).
    const editor = () => import('./editor/start.tsx');
    const becomeCentral: BecomeCentral = {
      prepare: editor,
      async become(take) {
        const { startEditor } = await editor();
        const handoff = take();
        if (!handoff) return;
        render(null, root);
        await startEditor(root, { example: project, projectId: handoff.projectId, sceneId: null, exampleBase, packFor: packOf, handoff });
      },
    };
    // Reopened after leaving a simulation by accident (the installed app opens without a query; a reloaded join
    // page keeps ?join without its code): back to it. Not in an output window, which comes back on its own.
    const reopened = q.size === 0 || (q.has('join') && !q.has('local') && location.hash.length <= 1);
    const back = reopened ? await import('./net/rejoin.ts').then((m) => m.pendingReturn()) : null;
    if (q.has('join') || back) {
      const { startJoin } = await import('./join/start.tsx');
      await startJoin(root, becomeCentral, back);
    } else if (q.has('play')) {
      const { startPlay } = await import('./join/play.tsx');
      await startPlay(root);
    } else if (q.has('editor')) {
      const { startEditor } = await import('./editor/start.tsx');
      await startEditor(root, { example: project, projectId: q.get('project'), sceneId: q.get('scene'), exampleBase, packFor: packOf });
    } else {
      const { startHome } = await import('./home/start.tsx');
      await startHome(root, { example: project, exampleBase, packFor: packOf });
    }
    return;
  }
  const scene = project.scenes.find((s) => s.id === q.get('scene')) ?? project.scenes[0]!;
  const participant = scene.participants.find((p) => p.deviceId === q.get('device')) ?? scene.participants[0]!;
  const device = project.devices.find((d) => d.id === participant.deviceId)!;
  const take = scene.takes.find((t) => t.id === q.get('take')) ?? scene.takes[0] ?? null;
  const files = httpMediaFiles(exampleBase);
  const host = await ActorHost.start({
    project,
    sceneId: scene.id,
    deviceId: device.id,
    takeId: take?.id ?? null,
    autoStart: !q.has('operator'),
    clock: browserClock,
    transport: broadcastTransport(`simulacrum:${project.id}`),
    storage: browserStorage(device.id),
    files,
    resume: q.has('resume'),
    lateUs: settings.peek().lateDropMs * 1000,
  });
  host.sounds.muted = q.has('mute');
  const services = new DeviceServices({ orientation: device.profile.orientation, pc: device.type === 'pc', unlockSound: () => host.sounds.unlock() });
  // Inspection from the console and from the browser tests.
  if (import.meta.env.DEV) Object.assign(globalThis, { simHost: host, simServices: services });
  const exit = async () => {
    await host.save();
    void host.stop();
    services.dispose();
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    render(<Exited />, root);
  };
  render(<ActorApp host={host} pack={packOf(project, device.profile.systemId, device.type)} files={files} onExit={() => void exit()} update={update} />, root);
}

/** After leaving: the take is over, so a waiting version can be taken in on the way back. */
function Exited() {
  const apply = update.value;
  return (
    <main style={{ color: '#eef0f4', font: '16px system-ui, sans-serif', padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px', alignItems: 'flex-start' }}>
      <p>{t.exited}</p>
      <button type="button" onClick={() => (apply ? apply() : location.reload())} style={{ font: 'inherit', padding: '12px 16px' }}>
        {apply ? t.enterAgainUpdated : t.enterAgain}
      </button>
    </main>
  );
}

void main();
