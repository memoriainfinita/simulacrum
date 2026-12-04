---
created: 2026-11-26
last_updated: 2026-12-04
---

# simulacrum — plan de construcción

Orden de los bloques, confirmado por mykl el 2026-11-26. Las letras son tableros del lienzo (`state.md`, "Lienzo de interfaz").

## Hecho

1. Núcleo sin interfaz: modelo, motor, reloj, registro, edición con deshacer y papelera
2. Modo actor: runtime del dispositivo y "Móvil oscuro"
3. PWA
4. Capa de dock del editor (`db827c6`)
5. Base del editor y Mapa (A, AU, AL, M1)
6. Datos (Q, P, M4): variables, mensajes y órdenes; biblioteca de medios con OPFS e importación (`96ac27e`)
7. Reglas (AD, AU): selector de eventos y acciones, Inspector de la regla, reglas del dispositivo, conectar pantallas arrastrando o con dos toques (`ae1d052`)
8. Editor de pantalla (G, H, AZ, BA, AN): Construir y Sobre imagen, marcadores y visibilidad, Conversación (`7125c86`)
9. Escenas y dispositivos (AT, AF, AM, AH, BC, AY): escenas del proyecto, añadir dispositivo, ajustes de la escena y del dispositivo, ajustes de simulación, papelera, zonas seguras. Las medidas de encaje por navegador de AY van con el bloque 12 (`efa12d1`)
10. Tiempo y tomas (J, AE, M2): reloj de ensayo de las vistas previas, línea de tiempo con señales, tomas con estado inicial, intentos registrados desde el editor y reproducidos
11. Proyecto e inicio (O, L, W, U, M6): Inicio con proyectos recientes, archivo `.simulacrum`, copias de seguridad, solo lectura en otra pestaña, Ajustes, avisos de proyecto
12. Red y operador (F, D, E, R, N, N2, AX, AV, AW, BB, L): emparejamiento, central y operadores, envío de escenas, Preparar, asignar dispositivo, toma de control, escenas durante el rodaje; probado en el PC y en el Xiaomi (`0522e5c` a `7bd64b8` y el cierre del bloque)
13. Paquetes de sistema (I, V, AG, AQ, M3): paquete dentro del proyecto, fuentes y escrituras con recorte, panel Sistema, editor de componentes, importar y exportar, Móvil claro, Escritorio oscuro y Consola angular, modo libre; probado en el Xiaomi (`6acd0d5`, `4d0a9e5`)
14. Rodaje (K, AK, AP, AS, AI, M5): modo tracking, calibración, claqueta, comprobaciones del rodaje, pantallas de salida; decisiones aprobadas por mykl el 2026-12-03 (`docs/captura-2026-12-03.md`); probado en el PC y en el Xiaomi (`86358b6`). Sin probar con equipo: segundo monitor por HDMI y cámara
15. Exportación (T, AR): vídeo limpio y hoja de escena; decisiones aprobadas por mykl el 2026-12-04 (`docs/captura-2026-12-04.md`); probado en Chrome y Firefox del PC (`1da826a`) y en el Chrome del Xiaomi, abierto a Chrome de Android (`86358b6`)

## Por hacer

Ningún bloque. Queda el TODO de abajo.

## Reglas

- Cada bloque empieza con su diseño y la aprobación de mykl, y acaba con pruebas en el PC y en el Xiaomi
- Las pruebas pendientes del TODO de `state.md` se hacen en el bloque que las necesita
- Publicar en GitHub Pages queda fuera del plan: lo decide mykl
