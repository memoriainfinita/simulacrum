# simulacrum

A web app (and installable PWA) that emulates a customisable operating system on phones, tablets, TVs and PCs, for film and video shoots. Instead of a green screen with tracking marks, or a phone left switched off, the screen is filmed switched on, in camera, while it plays the scene.

- Design the system's look (from an LCARS panel to a current phone) and each screen's flow in the editor
- Pair the devices of a scene with a QR code and run it on them: the actor uses the device as a real one, and an operator drives it from another device
- Export a clean video of a take for post-production

Free software under the GPL. No accounts, no server and no data collection: projects stay in the browser, and devices connect to each other directly on the local network.

**Status: draft.** It works and is tested on a PC (Chrome and Firefox) and on one Android phone, but many device tests are still to do. Expect rough edges and please report them.

## Try it

https://memoriainfinita.github.io/simulacrum/

1. On a PC, open the site in Chrome. Home lists the example project; open it in the editor.
2. In the editor, open **Project › Pair devices…**. It shows a QR code.
3. On a phone or tablet on the same network, scan the code with the camera. The device joins the scene, says which device of the scene it is, and checks what it needs (full screen, screen kept on, sound).
4. Back in the editor, enter the simulation from the **Operator** panel and press **Start** on the timeline.

To leave a simulation on the device, use the hidden gesture (a corner held down); on a PC, hold Ctrl+Alt+Shift for two seconds.

## Browsers

- Chrome on a PC and on Android is the main target
- Firefox works, with limits: no keyboard lock on a PC, so Esc and system shortcuts can leave the simulation; pairing Firefox for Android by hand does not work yet
- Clean video export needs Chrome (HTML-in-Canvas), on a PC or on Android from Chrome 158
- On Windows, the Windows key still opens Start during a simulation, whatever the browser

## Run it locally

Needs Node 24 or later and pnpm 11.

```sh
pnpm install
pnpm --dir packages/app dev
```

The editor opens at http://127.0.0.1:5181/. The development server only listens on this computer; to try other devices, use the published site.

## Tests

```sh
pnpm typecheck
pnpm test
pnpm --dir packages/app e2e
```

The browser tests need the development server running, Chrome installed and Playwright's Firefox (`pnpm --dir packages/app exec playwright-core install firefox`).

## Layout

- `packages/core`: the engine, with no user interface (model, rules, clock, protocol)
- `packages/app`: the web app (editor, actor, operator, export)
- `spikes`: feasibility tests and their results
- `docs`: specification and design records, in Spanish

## Licence

GPL-3.0-or-later (see `LICENSE`). The bundled fonts are under the SIL Open Font License; the ProRes encoder core is FFmpeg built as LGPL only, with its recipe in `packages/app/build/ffmpeg`.
