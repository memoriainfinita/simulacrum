# simulacrum

[![Live demo](https://img.shields.io/badge/demo-live-b48cf2?style=flat)](https://memoriainfinita.github.io/simulacrum/)
[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat)](tsconfig.base.json)

A web app (and installable PWA) that emulates a customisable operating system on phones, tablets, PCs and monitors, for film and video shoots. Instead of a green screen with tracking marks, or a phone left switched off, the screen is filmed switched on, in camera, while it plays the scene.

![simulacrum's editor with the example scene, This Is Not a Test: both phones show the emergency alert and the TV the emergency broadcast; the map of the phone's screens, the inspector and the timeline](docs/simulacrum-demo.png)

- Design the emulated system's look (from an angular console to a current phone) and what each screen does, in the editor
- Time the scene, plan its takes and record attempts
- Pair the devices of a scene with a QR code and run it on them: the actor uses the device as a real one, and an operator drives it from another device
- Export a clean video of an attempt for post-production, and a scene sheet in PDF

Free software under the GPL. No accounts, no server and no data collection: projects stay in the browser, and devices connect to each other directly on the local network.

**Status: draft.** It works and is tested on a PC (Chrome and Firefox) and on one Android phone, but many device tests are still to do. Expect rough edges and please report them.

How to use it: [the guide](docs/guide/README.md).

## Try it

https://memoriainfinita.github.io/simulacrum/, in Chrome on a PC.

1. On Home, **Watch the demo** on the example: a recorded rehearsal of the scene plays by itself, with the operator's switches.
2. To try it yourself: **Rehearse** in the notice at the top, then **Start** on the Timeline; under each preview a line says what it waits for. With no device connected the **Operator** panel drives the previews: switch off **network up**, then switch on **emergency alert**.
3. To touch it yourself on one device: back on Home, **Play on this device** on the example or on its copy.
4. With a phone on the same Wi-Fi: **Devices…** at the top of the editor, and scan the QR code with the phone's camera. The phone shows its own code: read it with **Read with camera** or paste it, then **Connect**. On the phone, choose its device and go through the checks.
5. In the same dialog, **Send** on the phone's row, **Activate Scene 1**, and **Enter simulation**.

Step by step, with screenshots: [On set](docs/guide/on-set.md).

## Browsers

Made for Chrome, on a PC and on Android; Firefox works with limits (no keyboard lock, no clean video). The clean video needs Chrome, on a PC or on Android from Chrome 158. Details: [docs/guide/browsers.md](docs/guide/browsers.md).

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
- `docs/guide`: the user guide
- `docs`: specification and design records, in Spanish

## License

GPL-3.0-or-later (see `LICENSE`). The bundled fonts are under the SIL Open Font License; the ProRes encoder core is FFmpeg built as LGPL only, with its recipe in `packages/app/build/ffmpeg`.

## Credits

Developed by [@memoriainfinita](https://github.com/memoriainfinita) with the assistance of Claude (Anthropic).
