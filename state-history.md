# simulacrum — history

Lo que salió de `state.md`. Se escribe solo si explica por qué las cosas son como son.

Más reciente arriba.

### 2026-11-25 — El PC deja de ser "Monitor"

**Qué cambió:** desde el 2026-11-08 había tres tipos de dispositivo y tele y PC eran "Monitor", sin interacción. Ahora hay cuatro: móvil, tableta, PC (interactivo, con teclado y ratón) y monitor.
**Por qué:** mykl preguntó durante la revisión de tableros si se tenía en cuenta que no es solo para móviles, y decidió el tipo "PC interactivo". Varios tableros se reabrieron (N, I) y se añadió N2.

### 2026-11-08 — Varias escenas enviadas por adelantado

**Qué cambió:** a los dispositivos se envían las escenas elegidas, por adelantado si se quiere, y el operador decide cuál está activa; antes se enviaba solo la escena activa.
**Por qué:** tercera revisión: reenviar los medios en cada cambio de escena es lento durante el rodaje.

### 2026-11-08 — Registro de pruebas y bitácora de decisiones fuera de state.md

**Qué cambió:** el registro de pruebas de Status pasó tal cual a `docs/pruebas-2026-11-04.md`; las decisiones del 2026-11-05, que solo estaban en state.md, pasaron a `docs/captura-2026-11-05.md`, y el spec las recoge.
**Por qué:** state.md duplicaba el spec y se contradecía (spec "pendiente de revisión" y revisado a la vez); el spec daba por abiertas decisiones ya tomadas porque no tenían captura que las respaldara.

### 2026-11-04 — Las pruebas del PC ya iban aceleradas por hardware

**Qué cambió:** state.md decía que las pruebas de React Flow y el determinismo de A se hicieron "por software, sin GPU: el peor caso". `chrome://gpu` (`spikes/tests/gpu.mjs`, `spikes/results/gpu.json`) informa Canvas, composición y rasterización con aceleración por hardware sobre Intel HD Graphics 530 por D3D11 con el lanzamiento por defecto, con o sin banderas de GPU.
**Por qué:** la nota se escribió por suposición sobre Chrome headless y no se comprobó. Las cifras del PC valen para una GPU integrada modesta, no son el peor caso.

### 2026-11-04 — Primera tanda de React Flow en el móvil sin `<meta name="viewport">`

**Qué cambió:** la primera tanda en el Xiaomi (`spikes/results/phone-flow4-sin-viewport.json`) dio cifras muy peores que la definitiva (`phone-flow4.json`).
**Por qué:** `flow3.html` no tenía el `<meta name="viewport">` y Chrome de Android maquetó a 980×1807 px CSS en vez de 366×675, con muchos más nodos visibles. Se añadió la etiqueta y se repitió.

### 2026-11-04 — Mediabunny anuncia HEVC pero no puede codificarlo

**Qué cambió:** el método `canEncodeVideo('hevc')` de Mediabunny devolvía true, y el spec debía decidir si H.265 entraba como códec de exportación.
**Por qué:** `VideoEncoder.isConfigSupported` da false para HEVC en el Chrome probado y la codificación lanza "configuración no soportada"; en ffmpeg.wasm H.265 tampoco termina. No se fía de `canEncodeVideo` para HEVC. La decisión de descartarlo sigue en el TODO.

### 2026-11-05 — H.265 descartado como códec de exportación

**Qué cambió:** mykl aceptó descartar H.265; VP9 y AV1 se codifican por WebCodecs.
**Por qué:** WebCodecs no lo codifica en el Chrome probado y ffmpeg.wasm no termina.

### 2026-11-05 — "Actor en tele y PC" sustituido por "Pantallas de salida"

**Qué cambió:** el tablero AI del lienzo diseñaba la entrada de un actor en tele y PC con mando y ratón, y elegir monitor desde la app. Pasó a ser pantallas de salida de tipo "Monitor", sin interacción.
**Por qué:** mykl indicó que monitores y teles (p. ej. una oficina) se controlan en remoto y se mandan por HDMI, VGA u otra salida, y que el navegador no elige monitor: cada dispositivo es una ventana que se arrastra al monitor extendido y se pone a pantalla completa. "Tele" era demasiado específico.
