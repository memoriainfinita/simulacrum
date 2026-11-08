---
created: 2026-11-04
last_updated: 2026-11-08
---

# simulacrum — state

Qué es verdad ahora. Lo que ya pasó vive en `state-history.md`.

Siguiente paso: resolver los huecos del modelo (sección Pendientes de `docs/spec.md`) y empezar por el código, con un núcleo sin interfaz (modelo de datos, motor de flujo, reloj de escena y mensajes) y tests; después la capa de dock y el runtime del dispositivo.

## Project

App web y móvil que emula un sistema operativo personalizable, de un LCARS a un iPhone actual, en móviles, tablets, televisiones y PCs. Sustituye la pantalla verde con marcas de tracking en rodajes: la pantalla se graba encendida, in camera. Control remoto y programable desde otro dispositivo en la red local.

## Status

- Draft creado el 2026-11-04. Sin código del proyecto, solo las pruebas desechables de spikes/
- Spec: `docs/spec.md`, revisado y dado por bueno por mykl el 2026-11-05. Fuentes: `captura-2026-11-04-b.md`, `captura-2026-11-04-c.md` y `captura-2026-11-05.md` (esta última reconstruida el 2026-11-08 desde state.md); `captura-2026-11-04.md` se conserva
- Revisión del 2026-11-08: huecos del modelo e incoherencias anotados como `[PENDIENTE]` al final del spec, sin decidir
- Nombre `simulacrum` elegido por mykl el 2026-11-04 frente a fenestra y tabula; libre en `memoriainfinita`
- `spikes/` creada el 2026-11-04 con pnpm 11.1.1: mediabunny 1.65.1, @ffmpeg/ffmpeg 0.12.15, @ffmpeg/core 0.12.10, @ffmpeg/util 0.12.2, preact 11.1.1, @xyflow/react 12.12.1, playwright-core 1.64.1. Servidor de pruebas: `PORT=5180 node server.mjs` (el 5173 lo ocupa otro proceso); tests en `spikes/tests/`, resultados en `spikes/results/`
- Registro completo de las pruebas del PC y del Xiaomi: `docs/pruebas-2026-11-04.md`
- Git local iniciado el 2026-11-04 (rama `main`, sin remoto). `.gitignore` deja fuera `node_modules`, `spikes/dist-flow`, `spikes/results/pc/` y los binarios de resultados (PNG, MP4, WebM, audio). Tras un clon: `pnpm install`, `pnpm exec vite build` y regenerar con `tests/render.mjs` el vídeo `results/render/chrome-A.mp4` que usan `render3` y `render4`; `pages/assets/georgia.ttf` es una copia de la fuente de Windows y hay que ponerla a mano. Antes de publicar: revisar IPs de la red local, el nombre de la wifi del router y rutas locales en `state.md`, `docs/` y `spikes/results/*.json`
- `spikes/pages/assets/georgia.ttf` es una copia de la fuente de Windows solo para pruebas: no publicar ni subir a ningún repositorio
- Lienzo de interfaz: https://claude.ai/artifact/AAFMgpJLrHaF8qCyXPZ9aK. Tableros A a W confirmados por mykl (disposición C como base, con layout personalizable por el usuario). Del 2026-11-05, aceptados AE, AJ y AL; sin revisar AD, AF, AG, AH, AI (el diseño), AK y M1 a M6. Esquema de arquitectura (Y) sin confirmar
- Marca: logo 6 (visor), acento orquídea #b183f0 (texto sobre acento #100d1a), acento del tema claro #8e5fd8; lo descartado está en la página "Archivo" del lienzo
- Dock: dockview-core 8.6.1 exacta con capa propia, confirmado por mykl

## Preferences

- Profesional, útil y gratuita, para la humanidad; sin MVP ni argumentos de coste o mercado
- Android es el objetivo; el resto va por web con las limitaciones de cada dispositivo; iPhone sin trabajo especial
- pnpm, no npm
- Pila: Vite, Preact, @preact/signals, React Flow, dockview-core, IndexedDB y OPFS, Vitest, monorepo pnpm con `packages/core/`, GitHub Pages; Playwright en Firefox y Chrome
- Licencia GPL-3.0, decidida por mykl el 2026-11-04
- Interfaz en español e inglés; solo edita el dispositivo central

## TODO

- [ ] Resolver los huecos del modelo de la sección Pendientes de `docs/spec.md` antes de `packages/core/`
- [ ] Limpiar en el Chrome del móvil lo que dejaron las pruebas del 2026-11-04 (service worker de `localhost:5180/pwa/` y pestañas de prueba, 22 en total entonces); comprobar antes qué sigue ahí
- [ ] Repetir la prueba de A en Chrome 157 estable (sin bandera) cuando salga
- [ ] Probar el emparejamiento con QR de verdad (cámara) y con Firefox de Android; hasta ahora la señalización fue por buzón del servidor
- [ ] Repetir la prueba del permiso de red local (`tests/lna.mjs` en el PC, `tests/lna-phone.mjs` en el móvil) cada vez que salga una versión nueva de Chrome: WebRTC y WebSocket están anunciados para el permiso y hoy WebRTC no lo pide; probar también WebSocket
- [ ] Medir la latencia real de salida de audio del Xiaomi (bucle con micrófono) y con altavoz externo
- [ ] Probar cómo ocultar las barras que aparecen tras un gesto de borde y qué hace volver con navegación por gestos; decidir cómo se evita la salida accidental del actor (la trampa de historial no basta)
- [ ] Wake Lock: probar que se recupera al ocultar la página y volver a ella
- [ ] Firefox Android: probar instalar como PWA, el gesto de salida con el dedo de verdad y la entrada a pantalla completa sin toque previo
- [ ] Comprobar la sincronía física de dos pantallas con una cámara de alta velocidad
- [ ] React Flow: probar arrastrar y conectar desde los manejadores de los nodos de evento, y medir en tableta; en el móvil, ver qué pasa con zoom afuera y miles de nodos visibles (8-13 fps)
- [ ] Licencias: leer zlib y la versión de la LGPL de libmp3lame; servir el fuente del núcleo de ffmpeg.wasm junto al `.wasm` (GPL-3.0 §6 vía d, decidido el 2026-11-05) y confirmar el aviso de licencias
- [ ] Pestañas propias sin botón de cierre accidental; investigar el redimensionado táctil
- [ ] Dock: probar teclado y accesibilidad, ventana emergente con vídeo y contador, tableta y gestos reales por adb
- [ ] Probar el caudal del canal WebRTC con vídeos grandes, el salto de la línea de tiempo (reaplicar señales) y que un único juego de componentes cubra de la consola angular al móvil
- [ ] Probar el mecanismo para que otro dispositivo tome el control cuando falla el central
- [ ] Revisar los tableros AD, AF, AG, AH, AI, AK y M1 a M6, y el inventario (M)
- [ ] Probar una ventana de navegador por monitor en un PC con pantalla extendida (pantallas de salida, AI): arrastrar la ventana al monitor y ponerla a pantalla completa. En PC no se depende del Wake Lock: el tablero AI avisa de desactivar el apagado de pantalla y el salvapantallas en Windows (decidido el 2026-11-06)
- [ ] Revisar el esquema de arquitectura (tablero Y) frente a las decisiones del núcleo del 2026-11-05
- [ ] Decidir el tono del logo sobre fondo claro y si #8e5fd8 se usa en texto normal (3,9:1)
- [ ] Probar la supervisión por réplica de estado y el emparejamiento con cámara real
