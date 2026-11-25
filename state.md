---
created: 2026-11-04
last_updated: 2026-11-25
---

# simulacrum — state

Qué es verdad ahora. Lo que ya pasó vive en `state-history.md`.

Siguiente paso: que mykl revise las decisiones tomadas al implementar el núcleo (están en la conversación del 2026-11-25; aún no hay documento) y, con eso confirmado, escribir `docs/nucleo.md`. Después vienen el diseño de `core/edit` (edición, historial, papelera), la capa de dock y el runtime del dispositivo.

## Project

App web y móvil que emula un sistema operativo personalizable, de un LCARS a un iPhone actual, en móviles, tablets, televisiones y PCs. Sustituye la pantalla verde con marcas de tracking en rodajes: la pantalla se graba encendida, in camera. Control remoto y programable desde otro dispositivo en la red local.

## Status

- Draft creado el 2026-11-04
- Núcleo sin interfaz en `packages/core/` (2026-11-25), con el diseño aprobado por mykl ese día:
  - Contenido: modelo y validación (valibot), migraciones, reloj de escena, desfase con el central, hora de la ficción, variables como operaciones, motor de flujo (reductor puro con `step`, `nextWake` y `seek`), registro de entradas JSONL, instantánea para reanudar, análisis (mapa, línea de tiempo, Conversación) y lógica del protocolo.
  - Tests: 83 en Vitest, con la escena de ejemplo `fixtures/v1/llamada-de-marta.json`. `DeviceRuntime` conecta el motor con los puertos.
  - [propuesta] Decisiones de implementación pendientes de confirmar por mykl:
    - variables y mensajes con el instante en hora del central;
    - pausa durante la claqueta vuelve a 0, y toques y teclas se ignoran en la claqueta;
    - la primera "pantalla mostrada" salta en 00:00;
    - Volver sin regla cierra el popup o va al historial;
    - los eventos que no son toques llegan también a las reglas de los elementos del popup y de la pantalla de debajo;
    - Conversación sigue contando fuera de su pantalla;
    - un campo con foco se queda con todas las teclas;
    - "Importar texto" deja las líneas del actor en "tras el anterior";
    - una instantánea de otra versión no se reanuda;
    - "Reiniciar toma" en un dispositivo no reinicia las variables compartidas en los demás.
  - Comandos: `pnpm test` y `pnpm typecheck` desde la raíz.
- Monorepo pnpm en la raíz desde el 2026-11-25. `spikes/` lleva su propio `pnpm-workspace.yaml` para seguir resolviendo su lockfile aparte; sin él, `pnpm install` dentro de `spikes/` instala el workspace raíz
- Spec: `docs/spec.md`, revisado y dado por bueno por mykl el 2026-11-05. Fuentes: `captura-2026-11-04-b.md`, `captura-2026-11-04-c.md`, `captura-2026-11-05.md` (reconstruida el 2026-11-08 desde state.md), `captura-2026-11-08.md` y `captura-2026-11-25.md` (llevada al spec el 2026-11-25); `captura-2026-11-04.md` se conserva
- Modelo del núcleo decidido el 2026-11-08: proyecto con varias escenas, reglas (evento + condición + acciones) como único concepto de lógica, pantallas normales y superpuestas, dos eventos de tiempo, reloj inyectado, `formatVersion` con migraciones; red siempre con central e intermediario de señalización. Mejoras aceptadas ese día: hora de la ficción, componente Conversación, reanudar tras un cierre, claqueta visual y escritura RTL y de Asia oriental (entran en el núcleo); hoja de escena, comprobaciones del rodaje y batería real (después). Detalle en `docs/captura-2026-11-08.md`, también la tercera revisión (móvil físico y dispositivo del proyecto, encaje en pantalla, texto dinámico, varias escenas enviadas por adelantado)
- Nombre `simulacrum` elegido por mykl el 2026-11-04 frente a fenestra y tabula; libre en `memoriainfinita`
- `spikes/` creada el 2026-11-04 con pnpm 11.1.1: mediabunny 1.65.1, @ffmpeg/ffmpeg 0.12.15, @ffmpeg/core 0.12.10, @ffmpeg/util 0.12.2, preact 11.1.1, @xyflow/react 12.12.1, playwright-core 1.64.1. Servidor de pruebas: `PORT=5180 node server.mjs` (el 5173 lo ocupa otro proceso); tests en `spikes/tests/`, resultados en `spikes/results/`
- Registro completo de las pruebas del PC y del Xiaomi: `docs/pruebas-2026-11-04.md`
- Git local iniciado el 2026-11-04 (rama `main`, sin remoto). `.gitignore` deja fuera `node_modules`, `spikes/dist-flow`, `spikes/results/pc/` y los binarios de resultados (PNG, MP4, WebM, audio). Tras un clon: `pnpm install`, `pnpm exec vite build` y regenerar con `tests/render.mjs` el vídeo `results/render/chrome-A.mp4` que usan `render3` y `render4`; `pages/assets/georgia.ttf` es una copia de la fuente de Windows y hay que ponerla a mano. Antes de publicar: revisar IPs de la red local, el nombre de la wifi del router y rutas locales en `state.md`, `docs/` y `spikes/results/*.json`
- `spikes/pages/assets/georgia.ttf` es una copia de la fuente de Windows solo para pruebas: no publicar ni subir a ningún repositorio
- Lienzo de interfaz: https://claude.ai/artifact/AAFMgpJLrHaF8qCyXPZ9aK. Tableros A a W confirmados por mykl (disposición C como base, con layout personalizable por el usuario). Del 2026-11-05, aceptados AE, AJ y AL. Revisados el 2026-11-25 (detalle en `docs/captura-2026-11-25.md`): AT, AU, AV, Y, AD, AI, AF, AH, AW, AX, AY, AZ, BA, BB, AM a AS, AG, AK, M1 a M6; reabiertos por el tipo PC N e I, y añadido N2 (preparar en PC). Todos los tableros revisados; añadido BC (papelera del proyecto); el inventario (M) está al día. Desde el 2026-11-25 el lienzo tiene dos páginas, Diseño y Archivo (M1 a M6 pasaron a Diseño); versión 102
- Marca: logo 6 (visor), acento orquídea #b183f0 (texto sobre acento #100d1a), acento del tema claro #8c5dd7 (texto blanco); lo descartado está en la página "Archivo" del lienzo
- Tipos de dispositivo: móvil, tableta, PC (interactivo, con teclado y ratón) y monitor (salida sin interacción); PC añadido el 2026-11-25
- Dock: dockview-core 8.6.1 exacta con capa propia, confirmado por mykl
- Red sin servidor: tras un reinicio o una recarga no hay reconexión automática; se vuelve con un QR de "Reemparejar", y el central necesita cámara (2026-11-08)

## Preferences

- Profesional, útil y gratuita, para la humanidad; sin MVP ni argumentos de coste o mercado
- Android es el objetivo; el resto va por web con las limitaciones de cada dispositivo; iPhone sin trabajo especial
- pnpm, no npm
- Pila: Vite, Preact, @preact/signals, React Flow, dockview-core, IndexedDB y OPFS, Vitest, monorepo pnpm con `packages/core/`, GitHub Pages; Playwright en Firefox y Chrome. En el núcleo, TypeScript 7.0.2 (sin `DOM` en `lib`) y valibot 1.5.0 (diseño del 2026-11-25)
- Versiones de dependencias exactas, con al menos dos semanas publicadas
- Licencia GPL-3.0, decidida por mykl el 2026-11-04; variante GPL-3.0-or-later, elegida el 2026-11-25
- Interfaz en español e inglés; solo edita el dispositivo central
- Cada diseño contempla móvil, tableta, PC y monitor (dicho por mykl el 2026-11-25)

## TODO

- [ ] Limpiar en el Chrome del móvil lo que dejaron las pruebas del 2026-11-04 (service worker de `localhost:5180/pwa/` y pestañas de prueba, 22 en total entonces); comprobar antes qué sigue ahí
- [ ] Repetir la prueba de A en Chrome 157 estable (sin bandera) cuando salga
- [ ] Probar el emparejamiento con QR de verdad (cámara) y con Firefox de Android; hasta ahora la señalización fue por buzón del servidor
- [ ] Repetir la prueba del permiso de red local (`tests/lna.mjs` en el PC, `tests/lna-phone.mjs` en el móvil) cada vez que salga una versión nueva de Chrome: WebRTC y WebSocket están anunciados para el permiso y hoy WebRTC no lo pide; probar también WebSocket
- [ ] Medir la latencia real de salida de audio del Xiaomi (bucle con micrófono) y con altavoz externo
- [ ] Probar cómo ocultar las barras que aparecen tras un gesto de borde y qué hace volver con navegación por gestos; decidir cómo se evita la salida accidental del actor (la trampa de historial no basta)
- [ ] Wake Lock: probar que se recupera al ocultar la página y volver a ella
- [ ] Firefox Android: probar instalar como PWA, el gesto oculto con el dedo de verdad y la entrada a pantalla completa sin toque previo
- [ ] Comprobar la sincronía física de dos pantallas con una cámara de alta velocidad
- [ ] React Flow: probar arrastrar y conectar desde los manejadores de los nodos de evento, y medir en tableta; en el móvil, ver qué pasa con zoom afuera y miles de nodos visibles (8-13 fps)
- [ ] Licencias: leer zlib y la versión de la LGPL de libmp3lame; servir el fuente del núcleo de ffmpeg.wasm junto al `.wasm` (GPL-3.0 §6 vía d, decidido el 2026-11-05) y confirmar el aviso de licencias
- [ ] Pestañas propias sin botón de cierre accidental; investigar el redimensionado táctil
- [ ] Dock: probar teclado y accesibilidad, ventana emergente con vídeo y contador, tableta y gestos reales por adb
- [ ] Probar el caudal del canal WebRTC con vídeos grandes, el salto de la línea de tiempo (reaplicar señales) y que un único juego de componentes cubra de la consola angular al móvil
- [ ] Probar la señalización a través del central (operador con actor sin QR) y la toma de control cuando falla el central (decididas el 2026-11-08)
- [ ] Probar "Reemparejar", si un corte breve de wifi se recupera solo y la conexión sin QR entre ventanas del mismo navegador
- [ ] Probar la exportación de una toma larga (extrapolado: 2 min en ProRes, unos 23 min y 750 MB); si falla, limitar ProRes por duración
- [ ] Probar el almacenamiento persistente en Android y comprobar la licencia de la fuente de emojis
- [ ] Probar una ventana de navegador por monitor en un PC con pantalla extendida (pantallas de salida, AI): arrastrar la ventana al monitor y ponerla a pantalla completa. En PC no se depende del Wake Lock: el tablero AI avisa de desactivar el apagado de pantalla y el salvapantallas en Windows (decidido el 2026-11-06)
- [ ] Comprobar la API de batería en Chrome de Android
- [ ] Probar el bloqueo de orientación y las zonas seguras en Chrome y Firefox de Android
- [ ] Probar la detección de wifi con clientes aislados y cuántos dispositivos aguanta la red de conexiones directas
- [ ] Probar el Wake Lock en central y operadores
- [ ] PC interactivo: probar Pointer Lock con cursor dibujado por el runtime y Keyboard Lock con Esc mantenido en Chrome de escritorio, con ventanas de monitor en el mismo PC; ver qué ofrece Firefox; escritura guionizada con un IME activo (japonés, chino) ignorando la composición (decidido el 2026-11-25)
- [ ] Probar la supervisión por réplica de estado y el emparejamiento con cámara real
- [ ] Comprobar que Firefox no tiene la API de batería (en el spec es conocimiento previo)
- [ ] Probar conectar pantallas con dos toques (manejador y destino) en el editor táctil, junto a la prueba de React Flow
