// SPDX-License-Identifier: GPL-3.0-or-later
// Sample sheet of the built-in system packs: each component of a pack drawn
// with example slots, for reviewing a pack. Development page, not in the build.
import { render } from 'preact';
import { packName, type SystemPack } from '@simulacrum/core';
import { BUILTIN_PATHS, builtinPack } from './system/packs.ts';
import { componentFor, PartView, type PartContext, type Slots } from './system/part.tsx';
import { KeyboardView } from './system/keyboard.tsx';
import { packColor } from './system/tokens.ts';

const noFile = async () => null;

function Phone({ pack, slots, notification, pressed, keyboard, label, center }: { pack: SystemPack; slots: Slots; notification: 'none' | 'shown' | 'pressed'; pressed?: string; keyboard: boolean; label: string; center?: 'call' | 'lockScreen' }) {
  const ctx: PartContext = { pack, slots, states: new Set(), packFile: noFile };
  const bar = componentFor(pack, 'statusBar', 'phone');
  const nav = componentFor(pack, 'navigation', 'phone');
  const note = componentFor(pack, 'notification', 'phone');
  const kb = componentFor(pack, 'keyboard', 'phone');
  const placed = center ? componentFor(pack, center, 'phone') : null;
  return (
    <figure style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div
        data-phone={label}
        style={{ width: '390px', height: '844px', position: 'relative', overflow: 'hidden', borderRadius: '28px', background: packColor(pack, 'background', '#000'), color: packColor(pack, 'text', '#fff'), display: 'flex', flexDirection: 'column' }}
      >
        {placed && center === 'lockScreen' && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' }}>
            <PartView part={placed.root} ctx={ctx} />
          </div>
        )}
        {bar && <PartView part={bar.root} ctx={ctx} />}
        {placed && center === 'call' ? (
          <div style={{ height: '360px', marginTop: '70px', display: 'flex', flexDirection: 'column' }}>
            <PartView part={placed.root} ctx={ctx} />
          </div>
        ) : null}
        <div style={{ flex: 1 }} />
        {keyboard && kb && <KeyboardView component={kb} ctx={ctx} locale="es-ES" pressed={pressed ?? null} />}
        {nav && <PartView part={nav.root} ctx={ctx} />}
        {notification !== 'none' && note && (
          <div style={{ position: 'absolute', top: '44px', left: '8px', right: '8px' }}>
            <PartView part={note.root} ctx={{ ...ctx, states: new Set(notification === 'pressed' ? ['pressed'] : []) }} />
          </div>
        )}
      </div>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

function Gallery() {
  return (
    <main style={{ display: 'flex', flexDirection: 'column', gap: '32px', padding: '24px' }}>
      {BUILTIN_PATHS.map((path) => {
        const r = builtinPack(path);
        if (r?.status !== 'ok') return <pre key={path}>{path}: {JSON.stringify(r)}</pre>;
        const pack = r.value;
        const base: Slots = { time: '9:41', date: 'jueves, 26 de noviembre', battery: 82, signal: 3, wifi: 2, app: 'Mensajes', title: 'Lucía', text: '¿Llegas a tiempo? Te espero en la puerta del teatro.' };
        return (
          <section key={path}>
            <h2 style={{ fontWeight: 500 }}>{packName(pack, navigator.language)}</h2>
            <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap' }}>
              <Phone pack={pack} slots={base} notification="shown" keyboard={false} label="Barra de estado, notificación, navegación" />
              <Phone pack={pack} slots={{ ...base, battery: 12, signal: 1, wifi: 0 }} notification="pressed" pressed="1:3" keyboard label="Notificación pulsada, teclado con tecla pulsada, batería baja" />
              <Phone pack={pack} slots={{ ...base, title: 'Marta', text: 'Llamada entrante', app: '', icon: 'example/assets/marta.png' }} notification="none" keyboard={false} center="call" label="Llamada (componente colocado)" />
              <Phone pack={pack} slots={base} notification="none" keyboard={false} center="lockScreen" label="Pantalla de bloqueo" />
            </div>
          </section>
        );
      })}
    </main>
  );
}

render(<Gallery />, document.getElementById('app')!);
