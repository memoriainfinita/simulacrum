# simulacrum — history

Lo que salió de `state.md`. Se escribe solo si explica por qué las cosas son como son.

Más reciente arriba.

### 2026-11-04 — Las pruebas del PC ya iban aceleradas por hardware

**Qué cambió:** state.md decía que las pruebas de React Flow y el determinismo de A se hicieron "por software, sin GPU: el peor caso". `chrome://gpu` (`spikes/tests/gpu.mjs`, `spikes/results/gpu.json`) informa Canvas, composición y rasterización con aceleración por hardware sobre Intel HD Graphics 530 por D3D11 con el lanzamiento por defecto, con o sin banderas de GPU.
**Por qué:** la nota se escribió por suposición sobre Chrome headless y no se comprobó. Las cifras del PC valen para una GPU integrada modesta, no son el peor caso.

### 2026-11-04 — Primera tanda de React Flow en el móvil sin `<meta name="viewport">`

**Qué cambió:** la primera tanda en el Xiaomi (`spikes/results/phone-flow4-sin-viewport.json`) dio cifras muy peores que la definitiva (`phone-flow4.json`).
**Por qué:** `flow3.html` no tenía el `<meta name="viewport">` y Chrome de Android maquetó a 980×1807 px CSS en vez de 366×675, con muchos más nodos visibles. Se añadió la etiqueta y se repitió.

### 2026-11-04 — Mediabunny anuncia HEVC pero no puede codificarlo

**Qué cambió:** el método `canEncodeVideo('hevc')` de Mediabunny devolvía true, y el spec debía decidir si H.265 entraba como códec de exportación.
**Por qué:** `VideoEncoder.isConfigSupported` da false para HEVC en el Chrome probado y la codificación lanza "configuración no soportada"; en ffmpeg.wasm H.265 tampoco termina. No se fía de `canEncodeVideo` para HEVC. La decisión de descartarlo sigue en el TODO.
