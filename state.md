---
created: 2026-11-04
last_updated: 2026-11-26
---

# simulacrum — state

Qué es verdad ahora. Lo que ya pasó vive en `state-history.md`.

Siguiente paso: bloque 5 de `docs/plan.md`, base del editor y Mapa (diseño aprobado por mykl el 2026-11-26).

## Project

App web y móvil que emula un sistema operativo personalizable, de un LCARS a un iPhone actual, en móviles, tablets, televisiones y PCs. Sustituye la pantalla verde con marcas de tracking en rodajes: la pantalla se graba encendida, in camera. Control remoto y programable desde otro dispositivo en la red local.

## Status

- Draft creado el 2026-11-04
- Núcleo sin interfaz en `packages/core/` (2026-11-25), con el diseño aprobado por mykl ese día:
  - Contenido: modelo y validación (valibot), migraciones, reloj de escena, desfase con el central, hora de la ficción, variables como operaciones, motor de flujo (reductor puro con `step`, `nextWake` y `seek`), registro de entradas JSONL, instantánea para reanudar, análisis (mapa, línea de tiempo, Conversación) y lógica del protocolo.
  - Tests: 140 en Vitest, con la escena de ejemplo `fixtures/v1/llamada-de-marta.json`. `DeviceRuntime` conecta el motor con los puertos.
  - Revisado el 2026-11-25: errores y huecos arreglados con las recomendaciones que mykl aceptó ese día (reinicio por dispositivo que se suma al reloj, número de ejecución de la toma, "Parar" con instante futuro, entradas ignoradas antes de 00:00, foco que se queda con todas las teclas, 00:00 común a la escena con la claqueta, un registro por intento de toma, tecla física con modificadores, compactación de variables). Commiteado el 2026-11-25. Detalle en `docs/nucleo.md`.
  - Duración de la toma: al pasarla se avisa al operador, sin cortar (decidido por mykl el 2026-11-25).
  - Edición (`edit/`, 2026-11-25, diseño aprobado por mykl): transacción con parches e inversos, historial de sesión con gestos, papelera con planificación de restauración, `usages`, y huella del flujo en el registro para avisar si se exporta una toma con el flujo cambiado. Commiteado el 2026-11-25.
  - Diseño y decisiones de implementación, confirmadas por mykl el 2026-11-25: `docs/nucleo.md`.
  - Comandos: `pnpm test` y `pnpm typecheck` desde la raíz.
- Runtime del dispositivo (modo actor) en `packages/app/` (2026-11-26, diseño aprobado por mykl ese día; commits `f18c0f3` y `c0a8dbb`; la PWA, `3993f38`):
  - Puertos del navegador (reloj, BroadcastChannel, IndexedDB, OPFS), `ActorHost` (despierta el motor, dibuja desde el estado, sonidos reconciliados, guarda cada 2 s y al ocultarse), escenario con encaje y bandas, los nueve elementos, marcas de texto, transiciones contra el reloj de escena, ventana superpuesta, notificación, barra de estado, navegación, teclado emulado (la pantalla sube sobre él), claqueta, pantalla de reposo, capa de brillo y cursor dibujado en PC.
  - Entrada: toque, doble toque (300 ms, el segundo toque sustituye al toque), pulsación larga (500 ms), deslizar (24 px), arrastre que desplaza listas y Conversación, clic, doble clic, clic derecho, rueda y hover en PC, teclas con `code`, trampa de Atrás y gesto oculto (esquina o teclas) con menú "Reiniciar toma" y "Salir".
  - Servicios: pantalla completa, Wake Lock, orientación y, en PC, Keyboard Lock, pedidos en el primer toque y de nuevo si el sistema los quita (la pantalla completa no se pide con la app instalada en móvil o tableta). `?mute` deja todo en silencio.
  - Formato de componentes del paquete de sistema en el núcleo (árbol de partes con tokens, estados y huecos). Elemento "componente del sistema" para colocar en una pantalla llamada, bloqueo, diálogo, etc.; el ejemplo lo usa en la llamada. Un paquete puede traer los colores del otro tema; si falta el rol o el tema, aviso `componentMissing` o `themeUnavailable`, que viaja al operador con el mensaje `notice`. La pulsación larga que empieza en la esquina del gesto oculto no llega al flujo. Decisiones del 2026-11-26 en `docs/captura-2026-11-26.md`.
  - "Móvil oscuro" integrado (barra de estado, navegación, notificación, teclado, llamada y bloqueo), aprobado por mykl el 2026-11-26; muestrario en `packages/app/gallery.html`, captura en `docs/movil-oscuro-muestra.jpg`.
  - Medios del ejemplo generados por `packages/app/scripts/example_media.py` (ffmpeg y Pillow, sin material ajeno): `pnpm --dir packages/app media`.
  - Probado en el Xiaomi el 2026-11-26 (Chrome, por cable con `adb reverse`, toques de adb): claqueta, llamada con su componente y foto, tono, Aceptar, chat, teclado emulado con escritura guionizada y la pantalla subiendo sobre él, envío, Atrás, gesto oculto en la esquina (sin pulsación larga al flujo) y "Reiniciar toma"; pantalla completa, orientación fija y Wake Lock concedidos. Arreglos que salieron: en Android el toque del dedo solo cuenta como gesto del usuario al soltar (`pointerup`), y el destello del toque sin definir no se borraba. Vite escucha en `127.0.0.1` para que `adb reverse` llegue por IPv4.
  - PWA (2026-11-26, diseño aprobado por mykl ese día, con el patrón de scaena): service worker construido por `build/sw-plugin.ts` que guarda la app y los medios del ejemplo (cachés con prefijo `simulacrum-`), manifiesto con `display: fullscreen`, iconos del logo visor (`pnpm --dir packages/app icons`, Firefox de Playwright). Una versión nueva espera y solo se ofrece con el reloj de escena parado ("Actualizar simulacrum" en el menú del actor, o al volver a entrar tras "Salir"). Instalada, la app no pide la pantalla completa del navegador: la del sistema ya basta, y pedirla encima hacía que el primer Atrás solo saliera de ella. `?closewatcher` prueba Atrás con CloseWatcher. Servidor de la versión compilada: `pnpm --dir packages/app preview` (mismo puerto 5181).
  - Probado en el Xiaomi el 2026-11-26, instalada desde Chrome: arranca a pantalla completa sin barras ni aviso, el primer Atrás y los siguientes llegan al flujo, orientación bloqueada, pantalla encendida, gesto oculto, actualización ofrecida con el reloj parado y aplicada, y arranque sin red (app y foto desde la caché). Con CloseWatcher, Atrás se comporta igual. El gesto oculto se probó con la versión anterior al arreglo de Atrás (la lógica no cambió). Las comprobaciones del service worker y de la actualización en Chrome sin ventana fueron scripts sueltos, aún no un e2e. Trampa de Atrás: su entrada del historial se crea con el primer toque o tecla, no al cargar (Firefox se saltaba la creada sin interacción y el primer Atrás salía de la página); comprobado después en la app instalada de Chrome.
  - Firefox de Android (2026-11-26, por cable, en pestaña): con ese arreglo, el primer Atrás sale de la pantalla completa (con su aviso abajo, como Chrome) y el segundo llega al flujo; actualización ofrecida con el reloj parado y aplicada. "Añadir a pantalla de inicio" sobre `http://127.0.0.1` solo crea un acceso directo que abre una pestaña normal: la app instalada de Firefox está sin probar (probablemente pide HTTPS). Una pestaña abierta por otra app (adb, un enlace) se cierra con Atrás y vuelve a esa app.
  - Pruebas: 20 en Vitest (paquete, tokens, service worker, regla de actualización, temas, gestos con reloj falso, encaje, teclado; 33 con las del dock) y `pnpm --dir packages/app e2e` con el servidor de desarrollo levantado, en Chrome y Firefox, en silencio: el móvil (claqueta, toque, escritura, Atrás, gesto oculto, toque sin definir) y el portátil (hover, cursor dibujado, clic, clic derecho, rueda, teclas del gesto oculto). El host no tiene test unitario con reloj falso: lo cubre el e2e. Firefox es el build 1543 de Playwright con playwright-core 1.64.1, que espera el 1555: funciona, sin garantía.
- Capa de dock del editor en `packages/app/src/editor/` (2026-11-26, diseño aprobado por mykl ese día; commit `db827c6`). `?editor` abre el editor; el actor no carga su código ni sus estilos (módulo aparte, también en la caché del service worker):
  - dockview-core 8.9.0 con capa propia: pestañas sin botón de cierre, sin grupos flotantes ni ventanas emergentes, renderer `always` y cada panel montado una vez en su nodo (el patrón de Spectra-visio), así que mover, ocultar o cambiar de disposición no lo reconstruye. Navegación por teclado propia: flechas entre pestañas, F6 y Mayús F6 entre grupos, Mayús F10 o la tecla de menú abren el menú de la pestaña (también clic derecho y pulsación larga), separadores enfocables que se mueven con las flechas (16 px, 64 con Mayús). Anuncios de dockview en español e inglés
  - Menú de la pestaña: mover junto a otro grupo, a un grupo nuevo a la derecha o debajo, ocultar. Un panel oculto vuelve a su grupo o al lado del grupo que tocaba
  - Menú Paneles (tablero S): mostrar u ocultar los diez paneles, vista previa por dispositivo, disposiciones Escena, Edición y Operador, guardar la actual con nombre (hasta 20), borrar las propias y restablecer la de serie
  - Disposiciones del usuario en una base IndexedDB propia (`simulacrum-user`, clave `layouts`), con versión de formato y limpieza al leer (paneles desconocidos o repetidos, grupos vacíos); se guardan solas 400 ms después de cada cambio. Si dockview no puede abrir una, se usa la de serie con un aviso
  - Escenario: las vistas previas de los dispositivos de la escena, cada una con un `ActorHost` en modo preview sin instantánea, registro ni mensajes, en silencio y a 30 fps. Las vistas previas van juntas en Escenario y no en un panel por dispositivo (decidido por mykl el 2026-11-26: las disposiciones son del usuario y valen para cualquier escena). Se reparten en una rejilla que cabe en el panel; si son demasiadas para verse bien, el panel se desplaza. Ampliar (botón en cada una, Escape vuelve) deja una grande y las demás en una tira al lado o debajo, donde menos le quite. Ampliar o cambiar el tamaño del panel mueve las vistas previas sin reconstruirlas (`previewGrid.ts`, sin DOM). Oculta (el panel fuera de la vista), deja de dibujar y se desmonta; los ajustes "previews ocultas pausadas o activas" y 30 o 60 fps ya existen en el código, sin pantalla de Ajustes
  - Móvil (menos de 768 px): un panel a la vez con la barra de M1 abajo (Mapa, Pantalla, Tiempo, Más) y el Inspector como hoja. Mismos nodos de panel que el dock
  - Los demás paneles solo muestran su nombre hasta su paso
  - Pruebas: 13 en Vitest (`test/layouts.test.ts`, `test/previewGrid.test.ts`) y `e2e/editor.e2e.mjs` en Chrome y Firefox (actor sin dock, previews que paran al ocultarse, ampliar una y volver, arrastre entre grupos, teclado, separador, disposición tras recargar, guardar, restablecer y borrar, fallo de carga, móvil). `pnpm --dir packages/app e2e` corre los dos
  - Separadores: con el ratón, el dedo o las flechas; doble clic, doble toque o Intro los devuelven a su sitio (la proporción de la disposición de serie si los paneles de cada lado siguen como en ella; si no, o en una disposición guardada por el usuario, a partes iguales)
  - Probado en el Xiaomi el 2026-11-26 con `e2e/editor.phone.mjs` (Chrome por CDP con `adb reverse`, toques reales): vista de móvil (barra de abajo, Escenario, ampliar, hoja del Inspector) y el dock a 1024 px forzados en el mismo Chrome (tocar pestaña, arrastrarla a otro grupo, pulsación larga que abre el menú y mover desde él, separador con el dedo, ampliar), sin reconstruir las vistas previas ni errores. La prueba quita el service worker que dejó la PWA en `localhost:5181`. Sin probar en una tableta de verdad
- Monorepo pnpm en la raíz desde el 2026-11-25. `spikes/` lleva su propio `pnpm-workspace.yaml` para seguir resolviendo su lockfile aparte; sin él, `pnpm install` dentro de `spikes/` instala el workspace raíz
- Plan de construcción: `docs/plan.md`, orden de los bloques confirmado por mykl el 2026-11-26
- Spec: `docs/spec.md`, revisado y dado por bueno por mykl el 2026-11-05. Fuentes: `captura-2026-11-04-b.md`, `captura-2026-11-04-c.md`, `captura-2026-11-05.md` (reconstruida el 2026-11-08 desde state.md), `captura-2026-11-08.md` `captura-2026-11-25.md` (llevada al spec el 2026-11-25) y `captura-2026-11-26.md` (llevada al spec el 2026-11-26); `captura-2026-11-04.md` se conserva
- Modelo del núcleo decidido el 2026-11-08: proyecto con varias escenas, reglas (evento + condición + acciones) como único concepto de lógica, pantallas normales y superpuestas, dos eventos de tiempo, reloj inyectado, `formatVersion` con migraciones; red siempre con central e intermediario de señalización. Mejoras aceptadas ese día: hora de la ficción, componente Conversación, reanudar tras un cierre, claqueta visual y escritura RTL y de Asia oriental (entran en el núcleo); hoja de escena, comprobaciones del rodaje y batería real (después). Detalle en `docs/captura-2026-11-08.md`, también la tercera revisión (móvil físico y dispositivo del proyecto, encaje en pantalla, texto dinámico, varias escenas enviadas por adelantado)
- Nombre `simulacrum` elegido por mykl el 2026-11-04 frente a fenestra y tabula; libre en `memoriainfinita`
- `spikes/` creada el 2026-11-04 con pnpm 11.1.1: mediabunny 1.65.1, @ffmpeg/ffmpeg 0.12.15, @ffmpeg/core 0.12.10, @ffmpeg/util 0.12.2, preact 11.1.1, @xyflow/react 12.12.1, playwright-core 1.64.1. Servidor de pruebas: `PORT=5180 node server.mjs` (el 5173 lo ocupa otro proceso); tests en `spikes/tests/`, resultados en `spikes/results/`
- Registro completo de las pruebas del PC y del Xiaomi: `docs/pruebas-2026-11-04.md`
- Git local iniciado el 2026-11-04 (rama `main`, sin remoto). `.gitignore` deja fuera `node_modules`, `spikes/dist-flow`, `spikes/results/pc/` y los binarios de resultados (PNG, MP4, WebM, audio). Tras un clon: `pnpm install`, `pnpm exec vite build` y regenerar con `tests/render.mjs` el vídeo `results/render/chrome-A.mp4` que usan `render3` y `render4`; `pages/assets/georgia.ttf` es una copia de la fuente de Windows y hay que ponerla a mano. Antes de publicar: revisar IPs de la red local, el nombre de la wifi del router y rutas locales en `state.md`, `docs/` y `spikes/results/*.json`
- `spikes/pages/assets/georgia.ttf` es una copia de la fuente de Windows solo para pruebas: no publicar ni subir a ningún repositorio
- Lienzo de interfaz: https://claude.ai/artifact/AAFMgpJLrHaF8qCyXPZ9aK. Tableros A a W confirmados por mykl (disposición C como base, con layout personalizable por el usuario). Del 2026-11-05, aceptados AE, AJ y AL. Revisados el 2026-11-25 (detalle en `docs/captura-2026-11-25.md`): AT, AU, AV, Y, AD, AI, AF, AH, AW, AX, AY, AZ, BA, BB, AM a AS, AG, AK, M1 a M6; reabiertos por el tipo PC N e I, y añadido N2 (preparar en PC). Todos los tableros revisados; añadido BC (papelera del proyecto); el inventario (M) está al día. Desde el 2026-11-25 el lienzo tiene dos páginas, Diseño y Archivo (M1 a M6 pasaron a Diseño); versión 102
- Marca: logo 6 (visor), acento orquídea #b183f0 (texto sobre acento #100d1a), acento del tema claro #8c5dd7 (texto blanco); lo descartado está en la página "Archivo" del lienzo
- Tipos de dispositivo: móvil, tableta, PC (interactivo, con teclado y ratón) y monitor (salida sin interacción); PC añadido el 2026-11-25
- Dock: dockview-core 8.9.0 exacta con capa propia (8.6.1 hasta el 2026-11-26; mykl aprobó subir ese día). dockview-core es MIT; la navegación espacial y el acoplado por teclado son de pago (dockview-enterprise) y no se usan: el teclado lo hace la capa propia. Alternativas revisadas el 2026-11-26 sin nada mejor (detalle en `docs/captura-2026-11-26.md`)
  - Licencia revisada el 2026-11-26: el código de la 8.9.0 no lleva gestor de licencias ni peticiones de red, y no depende de nada. Lo de pago, desde la 8.0.0, es el paquete aparte `dockview-enterprise`: además del teclado, varias filas de pestañas, pestañas fijadas, desbordamiento avanzado, brújula, guías, grupos en los bordes e historial de layout. Nada de eso lo pide el spec. El arrastre táctil es del núcleo libre (probado en el Xiaomi). Comprobado el 2026-11-26 en `dist/dockview-core.noStyle.js`: sin `fetch`, XMLHttpRequest, WebSocket ni clave de licencia, y sin dependencias
  - Patrón (2026-11-26, aceptado por mykl): dockview solo se usa desde `packages/app/src/editor/dock.ts` (`DockShell`), su `dockview.d.ts` y `editor.css`; el resto del editor habla con `DockShell`
  - Si el núcleo se queda corto: primero un fork de la última versión MIT; después, un dock propio detrás de `DockShell`. Los layouts guardados usan el JSON de dockview y se migrarían con `LAYOUTS_VERSION`. Alternativa libre en borrador: `D:\DOCS\CODELAB\0_draft\dock-v0`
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

- [ ] Capa de color de la calibración (temperatura de color y corrección): va con la calibración (decidido el 2026-11-26)
- [ ] "Móvil oscuro" aún no tiene diálogo ni icono de app (ni los de PC: ventana, menú, escritorio, barra de tareas)
- [ ] En una pestaña de Chrome (sin instalar) sigue pasando: el primer Atrás sale de la pantalla completa y el aviso de Chrome abajo se come toques unos segundos. La preparación debe pedir instalar la app en los dispositivos Android
- [ ] La PWA instalada en el Xiaomi apunta a `localhost:5181` (solo funciona con el cable y `adb reverse`); desinstalarla cuando ya no sirva. Desde el 2026-11-26 sin service worker: lo quita `e2e/editor.phone.mjs`, y la app lo vuelve a registrar al abrirla. Su icono abre la app sin `?mute`: con el cable puesto suena el tono del ejemplo
- [ ] Probar el modo actor en Firefox de Android y con el dedo de verdad (la prueba del 2026-11-26 fue con toques de adb)

- [ ] Lienzo: actualizar AE (varios intentos por toma, numerados) y el operador E y R (aviso de duración pasada) antes de construir esas pantallas (decidido el 2026-11-26)
- [ ] Limpiar en el Chrome del móvil lo que dejaron las pruebas del 2026-11-04 (service worker de `localhost:5180/pwa/` y pestañas de prueba, 22 en total entonces; el 2026-11-26 quedó al menos una pestaña más de `localhost:5181`); comprobar antes qué sigue ahí
- [ ] Repetir la prueba de A en Chrome 157 estable (sin bandera) cuando salga
- [ ] Probar el emparejamiento con QR de verdad (cámara) y con Firefox de Android; hasta ahora la señalización fue por buzón del servidor
- [ ] Repetir la prueba del permiso de red local (`tests/lna.mjs` en el PC, `tests/lna-phone.mjs` en el móvil) cada vez que salga una versión nueva de Chrome: WebRTC y WebSocket están anunciados para el permiso y hoy WebRTC no lo pide; probar también WebSocket
- [ ] Medir la latencia real de salida de audio del Xiaomi (bucle con micrófono) y con altavoz externo
- [ ] Probar cómo ocultar las barras que aparecen tras un gesto de borde y qué hace volver con navegación por gestos; decidir cómo se evita la salida accidental del actor (la trampa de historial no basta)
- [ ] Wake Lock: probar que se recupera al ocultar la página y volver a ella
- [ ] Firefox Android: probar instalar como PWA con HTTPS (GitHub Pages o un certificado local), el gesto oculto con el dedo de verdad y la entrada a pantalla completa sin toque previo
- [ ] Xiaomi: quitar el acceso directo "simulacrum" que dejó Firefox en Nova Launcher y las pestañas de prueba de Firefox (`127.0.0.1:5181`, `loalhot:5181`)
- [ ] Comprobar la sincronía física de dos pantallas con una cámara de alta velocidad
- [ ] React Flow: probar arrastrar y conectar desde los manejadores de los nodos de evento, y medir en tableta; en el móvil, ver qué pasa con zoom afuera y miles de nodos visibles (8-13 fps)
- [ ] Licencias: leer zlib y la versión de la LGPL de libmp3lame; servir el fuente del núcleo de ffmpeg.wasm junto al `.wasm` (GPL-3.0 §6 vía d, decidido el 2026-11-05) y confirmar el aviso de licencias
- [ ] Dock en una tableta real (en el Xiaomi está probado forzando 1024 px)
- [ ] Pantalla de Ajustes del editor: "previews ocultas pausadas o activas" y 30 o 60 fps (por defecto pausadas y 30, decidido por mykl el 2026-11-26; el código ya lo admite)
- [ ] Dock: probar con lector de pantalla (NVDA) los anuncios y los menús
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
