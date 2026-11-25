# simulacrum — núcleo (`packages/core/`)

Diseño aprobado por mykl el 2026-11-25. Las decisiones tomadas al implementarlo las confirmó ese mismo día. El código está en `packages/core/src/` y los tests en `packages/core/test/`.

## Frontera

- **Dentro:** el modelo de `project.json` y de los paquetes de sistema; el motor; el reloj; la hora de la ficción y los marcadores; variables y mensajes; el registro de entradas y la instantánea; el análisis estático; la lógica pura del protocolo; `DeviceRuntime`.
- **Fuera:** el ZIP `.simulacrum`, WebRTC y las conexiones, IndexedDB, OPFS, AudioContext y el DOM. El runtime intercepta el gesto oculto, Esc mantenido y la tecla de salida antes de que lleguen al núcleo.
- El núcleo compila sin `DOM` en `lib`.
- El núcleo no lleva texto de interfaz: emite códigos de aviso con parámetros (`notice.ts`).

## Puertos (`ports.ts`)

| Puerto | Qué hace |
|---|---|
| `Clock` | `monotonic()` y `wall()`, en microsegundos |
| `Storage` | proyecto, registro de cada toma e instantánea |
| `Transport` | envía y recibe mensajes `Wire` del protocolo |
| `MediaOutput` | aplica los efectos que salen del núcleo |
| `IdSource` | genera identificadores; solo lo usa la edición |

## Tiempo

- Todo va en microsegundos enteros.
- Los fotogramas de exportación se calculan desde su índice, con `floor(k·10⁶/fps)`. No hay deriva acumulada; a 24 fps el error es menor de 1 µs.
- Lo que el motor recibe va en hora del central. Cada dispositivo pasa su reloj monótono a esa hora con el desfase medido, que es la mediana de la mitad de muestras de ping-pong con menor RTT.
- Orden dentro de un mismo instante:
  1. inicio de toma;
  2. tiempo de escena;
  3. tiempo en pantalla (primero la pantalla de base, luego el popup);
  4. Conversación;
  5. fin de sonido;
  6. fin de vídeo;
  7. fin de notificación;
  8. entradas.

  Dentro de cada grupo manda el orden de la lista.

## Reloj de escena

- "Iniciar" lleva un instante futuro en hora del central.
- Desde 00:00, antes de arrancar se muestra la claqueta: el tiempo de escena es negativo mientras dura.
- "Parar" es una pausa: "Iniciar" continúa desde ese punto y sin claqueta.
- Una pausa durante la claqueta vuelve a 0.
- Durante la claqueta, los toques y las teclas se ignoran, pero se registran.
- La primera "pantalla mostrada" de la toma salta en 00:00.
- Sin operador, y en vista previa, el reloj arranca solo. En vista previa no hay claqueta.

## Motor (`engine/`)

- Reductor puro: `step(ctx, state, input)` devuelve el estado nuevo y los efectos. `nextWake` da el próximo instante, y `seek` reaplica las señales sin entradas.
- El estado es JSON plano, y es lo que se guarda como instantánea.
- Orden de evaluación de reglas: notificación, elemento, pantalla, dispositivo. Corren todas las que cumplen su condición. La que navega (ir a pantalla, volver, cerrar popup) corta el resto del evento, aunque termina sus propias acciones.
- Los eventos encadenados pasan por una cola, con límite de profundidad de 32 y aviso `chainLimit`.
- Los eventos que no son toques llegan a los elementos y a la pantalla del popup, luego a los de la pantalla de debajo, y después al dispositivo.
- Popup:
  - uno a la vez;
  - bloquea los toques de la pantalla de debajo;
  - los tiempos de debajo siguen corriendo;
  - al cerrarse no se repite "pantalla mostrada";
  - "si está en X" sigue siendo verdad con un popup sobre X.
- Volver sin regla propia cierra el popup o vuelve a la pantalla anterior del historial.
- Notificación: dura 5 s por defecto, una nueva sustituye a la anterior, se puede tocar con un popup abierto, y al tocarla se oculta y ejecuta su "al tocarla".
- Volver a una pantalla conserva los campos, el desplazamiento y la Conversación. El vídeo vuelve a empezar y el tiempo en pantalla vuelve a cero.
- Si se navega a mitad de una transición, esta se corta. El motor emite `navigate` con su instante y el runtime la dibuja.
- Medios: el motor programa el fin de sonido y de vídeo a partir de `durationUs`. Un medio sin duración, salvo en bucle, da el aviso `mediaWithoutDuration`.
- Escritura guionizada:
  - avanza por grafemas o por palabras (`Intl.Segmenter`);
  - Retroceso borra un paso;
  - Intro con el guion completo lanza "Texto enviado";
  - un campo con foco se queda con todas las teclas, y las reglas de tecla no saltan.
- Conversación:
  - "tras el anterior" cuenta desde la última llegada; para el primer mensaje, desde la primera entrada en la pantalla;
  - sigue contando aunque el actor esté en otra pantalla;
  - "escribiendo…" se muestra durante el `typingUs` previo a la llegada.
- "Importar texto" deja todas las líneas en "tras el anterior", también las del actor.
- Referencias rotas: la acción se ignora, se avisa con `brokenReference` y la toma sigue.
- Respuesta a un toque sin definir: solo salta con toque o clic, y nunca vibra en PC ni en monitor.
- "Reiniciar toma" vuelve al estado inicial de la toma y conserva los contadores de secuencia. En los demás dispositivos no reinicia las variables compartidas.

## Variables y mensajes (`vars/`)

- Escribir e incrementar son operaciones con el instante (hora del central), el dispositivo y la secuencia.
- El valor sale de aplicarlas en orden de instante, luego de id de dispositivo, luego de secuencia. Las escrituras siguen "gana la última" y los incrementos hechos sin red se suman.
- Una operación repetida (mismo dispositivo y secuencia) se ignora.
- "Variable cambia" salta con las escrituras de otros dispositivos solo si cambia el valor final.
- Batería, cobertura y wifi son variables `system:*` de cada dispositivo. Toman su valor inicial de la hora de la ficción y no se difunden a la red.
- Los mensajes llevan el instante de envío en hora del central. Se descartan si llegan con más de 2 s de retraso, con el aviso `messageDropped`.

## Modelo y formato

- Esquemas en valibot con los tipos inferidos (`model/schema.ts`). El paquete de sistema tiene su propio `formatVersion` (`model/system.ts`).
- Texto con marcadores: segmentos `{text}`, `{marker}` o `{variable}`.
- Condiciones: comparar una variable, "si está en X", "todas" y "alguna".
- `loadProject` migra, valida y comprueba referencias. Devuelve `ok` con avisos, `newer` o `invalid` con la ruta del error. Para la porción que recibe un actor se usa la opción `actorSlice`.
- Avisos de integridad: referencia rota, id duplicado, mensaje enviado por quien no es su origen, regla de tiempo en un nivel donde nunca salta, y medio sin duración.
- Migraciones encadenadas de n a n+1. Migrar un proyecto migra también las líneas de sus registros.
- Versiones: `FORMAT_VERSION = 1` y `ENGINE_VERSION = 1`.

## Registro, instantánea y runtime

- Registro de entradas: un JSONL por toma y dispositivo. La cabecera lleva `formatVersion` y `engineVersion`. Guarda todas las entradas salvo los avances de tiempo, incluidos el puntero, el desplazamiento y la rueda.
- `replayFrames` reproduce fotograma a fotograma para la exportación.
- Instantánea: estado completo, con hora del central y de pared al guardarla. Al reanudar, el instante se recalcula con `wall()`. Una instantánea de otra versión no se reanuda.
- `DeviceRuntime`:
  - no pone temporizadores: el anfitrión le pide `nextWakeMonotonic()` y llama a `wake()`;
  - traduce los `Wire` recibidos en entradas;
  - envía mensajes y operaciones de variables por `Transport`;
  - escribe el registro con `flushLog()` y la instantánea con `saveSnapshot()`.
- Efectos que no entran en el vídeo limpio: la claqueta va en `frameView().slate`; calibración, tracking y temperatura de color no pasan por el motor.

## Análisis (`analysis/`)

- `flowMap`: flechas desde cada "Ir a pantalla", con la rama `else` para "si no".
  - Las reglas del dispositivo salen de "si está en X" o del nodo "Cualquier pantalla".
  - Las reglas que no navegan van como insignias.
  - También señala las pantallas inalcanzables.
- `deriveTimeline`: ejecuta el motor sin entradas hasta un horizonte. Da las pantallas (la última abierta queda "hasta toque") y los tramos de sonido.
- `conversationRules`: la vista de solo lectura del grupo "De Conversación".

## Protocolo (`protocol/`)

- `Wire`: mensajes validados con `parseWire`.
- `compatibility`: una versión de app distinta solo avisa; un `formatVersion` que el otro no entiende bloquea el envío.
- `successionOrder` y `takeoverView`: solo el siguiente vivo en el orden ve "Tomar el control".
- `assign` y `whoAmI`: sustitución de un aparato por otro en el mismo dispositivo.
- `projectForActor` y `projectForOperator`: la papelera nunca viaja.
- `guardWhileRunning`: con el reloj en marcha no se envía nada ni se cambia de escena.
- `replicaUpdate` y `applyReplica`: estado completo y luego solo los cambios; si falta un número de secuencia, se pide de nuevo el completo.

## Tests

- Vitest sobre `fixtures/v1/llamada-de-marta.json`, una escena con un móvil y un PC.
- Comandos desde la raíz: `pnpm test` y `pnpm typecheck`.

## Siguiente

- `core/edit`: operaciones de edición, historial (AL) y restauración desde la papelera.
