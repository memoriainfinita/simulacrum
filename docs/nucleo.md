# simulacrum — núcleo (`packages/core/`)

Diseño aprobado por mykl el 2026-11-25. Las decisiones tomadas al implementarlo las confirmó ese mismo día. El código está en `packages/core/src/` y los tests en `packages/core/test/`.

Revisado el 2026-11-25: errores y huecos arreglados con las recomendaciones que mykl aceptó ese día. Lo que cambió está en cada sección; los tests de regresión, en `test/robustness.test.ts` y `test/runtime.test.ts`.

## Frontera

- **Dentro:** el modelo de `project.json` y de los paquetes de sistema; el motor; el reloj; la hora de la ficción y los marcadores; variables y mensajes; el registro de entradas y la instantánea; el análisis estático; la lógica pura del protocolo; `DeviceRuntime`.
- **Fuera:** el ZIP `.simulacrum`, WebRTC y las conexiones, IndexedDB, OPFS, AudioContext y el DOM. El runtime intercepta el gesto oculto, Esc mantenido y la tecla de salida antes de que lleguen al núcleo.
- El núcleo compila sin `DOM` en `lib`.
- El núcleo no lleva texto de interfaz: emite códigos de aviso con parámetros (`notice.ts`).

## Puertos (`ports.ts`)

| Puerto | Qué hace |
|---|---|
| `Clock` | `monotonic()` y `wall()`, en microsegundos |
| `Storage` | proyecto, registro de cada intento de toma (`takeId` y `run`) e instantánea |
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
- El 00:00 es común a toda la escena (decidido por mykl el 2026-11-25). Con la claqueta activada, todos los dispositivos esperan su duración desde "Iniciar" (`ctx.preRollUs`). La dibujan solo los de `slate.deviceIds` (`frameView().slate`); los demás muestran su pantalla de reposo (`frameView().preRoll`).
- "Parar" es una pausa: "Iniciar" continúa desde ese punto y sin claqueta.
- "Parar" también lleva un instante futuro, para que todos los dispositivos paren en el mismo tiempo de escena. Si llega después de su instante, para al llegar y avisa con `clockCommandLate`: el tiempo de escena nunca retrocede sobre señales ya disparadas. Un "Iniciar" antes de que llegue el instante la anula.
- Una pausa durante la claqueta vuelve a 0.
- Antes de 00:00 (esperando el inicio o durante la claqueta), los toques, las teclas, las órdenes remotas y los mensajes se ignoran, pero se registran. Los mensajes dan `messageDropped` con `reason: beforeStart`. Las escrituras de variables de otros dispositivos se aplican, para que todos coincidan, pero no disparan reglas.
- La primera "pantalla mostrada" de la toma salta en 00:00.
- Sin operador, y en vista previa, el reloj arranca solo. En vista previa no hay claqueta.
- Hora de la ficción: los años por debajo de 100 se respetan (no pasan a 19xx). Una fecha que no existe (30 de febrero, 25:00) da el aviso `invalidFictionDate` al cargar; el motor sigue con la fecha desbordada.

## Motor (`engine/`)

- Reductor puro: `step(ctx, state, input)` devuelve el estado nuevo y los efectos. `nextWake` da el próximo instante, y `seek` reaplica las señales sin entradas.
- El estado es JSON plano, y es lo que se guarda como instantánea.
- Orden de evaluación de reglas: notificación, elemento, pantalla, dispositivo. Corren todas las que cumplen su condición. La que navega (ir a pantalla, volver, cerrar popup) corta el resto del evento, aunque termina sus propias acciones. "Volver" sin adónde ir y "Cerrar popup" sin popup no navegan y no cortan.
- Los eventos encadenados pasan por una cola, con límite de profundidad de 32 y aviso `chainLimit`. El límite cubre también las cadenas que pasan por un temporizador del mismo instante: un sonido de duración 0 cuyo fin lo vuelve a reproducir se corta en el límite.
- La cadena sigue de un dispositivo a otro (desde el formato 6): los mensajes y las escrituras de variables llevan su profundidad (`depth`), así que dos dispositivos que se responden sin fin se paran en el mismo límite, en el cálculo y en vivo.
- Los eventos que no son toques llegan a los elementos y a la pantalla del popup, luego a los de la pantalla de debajo, y después al dispositivo. Los niveles se leen al procesar cada evento de la cola, no al encolarlo: una regla que escribe una variable y luego navega no hace correr las reglas de la pantalla que deja. "Pantalla mostrada" no salta si se ha salido ya de esa pantalla.
- Popup:
  - uno a la vez;
  - bloquea los toques de la pantalla de debajo;
  - los tiempos de debajo siguen corriendo;
  - al cerrarse no se repite "pantalla mostrada";
  - "si está en X" sigue siendo verdad con un popup sobre X.
- Volver sin regla propia cierra el popup o vuelve a la pantalla anterior del historial. "Ir a pantalla" a la pantalla de base que ya se muestra vuelve a entrar en ella pero no añade un paso al historial.
- Notificación: dura 5 s por defecto, una nueva sustituye a la anterior, se puede tocar con un popup abierto, y al tocarla se oculta y ejecuta su "al tocarla".
- Volver a una pantalla conserva los campos, el desplazamiento y la Conversación. El vídeo vuelve a empezar y el tiempo en pantalla vuelve a cero.
- Si se navega a mitad de una transición, esta se corta. El motor emite `navigate` con su instante y el runtime la dibuja.
- Medios: el motor programa el fin de sonido y de vídeo a partir de `durationUs`. Un medio sin duración, salvo en bucle, da el aviso `mediaWithoutDuration`.
- Escritura guionizada:
  - avanza por grafemas o por palabras (`Intl.Segmenter`);
  - Retroceso borra un paso;
  - Intro con el guion completo lanza "Texto enviado";
  - un campo con foco se queda con todas las teclas, Esc incluida, y las reglas de tecla no saltan;
  - un toque o clic en un campo o una Conversación le da el foco; en cualquier otro sitio lo suelta;
  - desactivada en el dispositivo (`scripted: false`, desde el formato 3), el actor escribe libremente: cada tecla añade su carácter, Retroceso borra el último, e Intro envía lo escrito si no está vacío y lanza "Texto enviado". Lo escrito vive en el estado de la pantalla (`free`) y se vacía al enviarlo.
- Arranque sin operador: el reloj arranca tras la claqueta más `autoStartDelayUs` del dispositivo (desde el formato 3).
- Teclas: la entrada lleva el carácter (`key`) y, si lo hay, la tecla física (`code`). Una regla con modificadores y `code` compara la tecla física, porque el carácter cambia con la distribución (Mayús+2 da "@" o '"'); sin modificadores, o sin `code`, compara el carácter sin distinguir mayúsculas.
- Conversación:
  - "tras el anterior" cuenta desde la última llegada; para el primer mensaje, desde la primera entrada en la pantalla;
  - sigue contando aunque el actor esté en otra pantalla;
  - "escribiendo…" se muestra durante el `typingUs` previo a la llegada;
  - un mensaje del contacto con llegada "tras texto enviado" llega cuando el actor envía su texto, después de su `typingUs`;
  - la llegada "en un instante de la escena" (`sceneTime`, desde el formato 2) llega a ese instante, o en cuanto le toca si el anterior llegó después; "escribiendo…" no empieza antes de la llegada anterior;
  - leído es de la conversación (`readWhen`, desde el formato 2): nunca, al enviarlo, o al llegar el siguiente mensaje del contacto; solo lo muestran los mensajes del actor;
  - al mostrarse el último mensaje salta el evento `conversationEnded` en las reglas del elemento ("+ Al terminar").
- "Importar texto" deja todas las líneas en "tras el anterior", también las del actor. Si la conversación ya tiene contacto, ese nombre marca los mensajes del contacto.
- Zona táctil (desde el formato 2): `points` opcional, un polígono de al menos tres puntos relativos a su marco (el actor recorta con `clip-path`, y el navegador solo acepta toques dentro); `feedback` sombreado al pulsar (por defecto), destello o ninguna.
- Referencias rotas: la acción se ignora, se avisa con `brokenReference` y la toma sigue.
- Respuesta a un toque sin definir: solo salta con toque o clic, y nunca vibra en PC ni en monitor.
- Hay dos reinicios. Los dos conservan los contadores de secuencia.
  - Reinicio completo (`clock` `reset`, del operador, para todos): vuelve al estado inicial de la toma, con variables compartidas incluidas. Lleva el número de ejecución (`run`) y puede cambiar de toma (`takeId`).
  - "Reiniciar toma" en un dispositivo (`restartTake`, gesto oculto u operador): su flujo vuelve a la pantalla de inicio y se suma al reloj de escena donde está, sin disparar las señales ya pasadas. Conserva las variables compartidas, como los demás, y los mensajes ya recibidos; las del sistema vuelven a su valor inicial.
- Las escrituras de variables y los mensajes llevan el `run` de la toma. Los de otra ejecución se descartan con el aviso `otherRun`.

## Variables y mensajes (`vars/`)

- Escribir e incrementar son operaciones con el instante (hora del central), el dispositivo y la secuencia.
- El valor sale de aplicarlas en orden de instante, luego de id de dispositivo, luego de secuencia. Las escrituras siguen "gana la última" y los incrementos hechos sin red se suman.
- Una operación repetida (mismo dispositivo y secuencia) se ignora.
- Compactación: cada variable guarda solo las operaciones desde su última escritura; lo anterior ya no cuenta. Una operación que llega tarde y es anterior a esa escritura se ignora, porque la escritura la taparía. El valor es el mismo que con la lista entera, y la lista no crece sin límite en una toma larga.
- "Variable cambia" salta con las escrituras de otros dispositivos solo si cambia el valor final.
- Batería, cobertura y wifi son variables `system:*` de cada dispositivo. Toman su valor inicial de la hora de la ficción, o del propio del participante en esa escena (`participant.system`, desde el formato 3), y no se difunden a la red. Una regla no puede sacarlas de su rango (batería 0–100, cobertura 0–4, wifi 0–3): la escritura guarda el valor recortado.
- Los mensajes llevan el instante de envío en hora del central. Se descartan si llegan con más retraso del que se fija en Ajustes (1, 2 o 5 s; `maxMessageDelayUs`, 2 s por defecto), con el aviso `messageDropped` y `reason: late`.
- Un mensaje repetido (mismo origen y secuencia) se ignora.

## Modelo y formato

- Esquemas en valibot con los tipos inferidos (`model/schema.ts`). El paquete de sistema tiene su propio `formatVersion` (`model/system.ts`).
- Componentes del paquete de sistema (2026-11-26): cada uno es un árbol de partes (caja, texto, icono, imagen) con un conjunto cerrado de propiedades de estilo, referencias a los tokens (`color.*`, `shape.*`, `typography.*`), estados (pulsado, descartado, hover), huecos que rellena el runtime (hora, batería, título...) y una entrada opcional ("desde arriba, 200 ms"). Solo datos: el runtime pasa cada valor por un filtro de CSS que rechaza `url(`, `image(`, `expression`, `@import` y escapes. La paleta tiene seis roles fijos y admite roles propios del paquete. Un paquete puede traer los colores del otro tema (`theme`, `otherColor`).
- Elemento `system` (2026-11-26): coloca en una pantalla un componente del paquete del dispositivo (llamada, bloqueo, diálogo...), con textos que rellenan sus huecos y un icono opcional (`iconMediaId`, comprobado como imagen). Es un único objetivo para las reglas.
- Mensaje `notice` del protocolo: un aviso de un dispositivo (del motor o del runtime) para el panel del operador. Avisos nuevos del runtime: `themeUnavailable` y `componentMissing`.
- Texto con marcadores: segmentos `{text}`, `{marker}` o `{variable}`.
- Condiciones: comparar una variable, "si está en X", "todas" y "alguna".
- `loadProject` migra, valida y comprueba referencias. Devuelve `ok` con avisos, `newer` o `invalid` con la ruta del error. Para la porción que recibe un actor se usa la opción `actorSlice`.
- Avisos de integridad:
  - referencia rota, id duplicado, mensaje enviado por quien no es su origen y medio sin duración;
  - `ruleNeverFires`: regla en un nivel donde su evento nunca llega (tiempo de escena fuera del dispositivo, tiempo en pantalla fuera de la pantalla, y pantalla mostrada, Volver o tecla en un elemento, o "texto enviado" en un elemento que no es campo ni Conversación);
  - `eventNotForDevice`: evento que no existe en el tipo del dispositivo (los mismos grupos que ofrece el selector);
  - `invalidValue`: valor que no encaja con el tipo o las opciones de la variable (inicial, de una toma, de una acción o de una condición), o variable de opciones sin opciones;
  - `overlayStartScreen`: pantalla de inicio superpuesta;
  - `mediaKindMismatch`: medio de un tipo que el sitio no admite (imagen, vídeo o sonido);
  - `invalidFictionDate`: inicio de la ficción con una fecha u hora que no existe;
  - `slateWithoutDevices`: claqueta activada sin dispositivos que la dibujen (la espera del 00:00 corre igual);
  - `reservedId`: variable del usuario con el prefijo `system:`.
- Ningún aviso bloquea la carga.
- Migraciones encadenadas de n a n+1. Migrar un proyecto migra también las líneas de sus registros.
- Versiones: `FORMAT_VERSION = 6` y `ENGINE_VERSION = 2`. La migración de 1 a 2 (`format/v2.ts`, 2026-12-01) pasa el leído de cada mensaje a `readWhen` de su conversación (`sent` si alguno estaba leído, si no `never`), también en la papelera.
- La migración de 2 a 3 (`format/v3.ts`, 2026-12-01, bloque 9) rellena los campos nuevos, también en la papelera: en la simulación de cada dispositivo, `hiddenGesture.sizePx` 64 (en coordenadas del perfil), `flashUs` 120000, `scripted` activada y `autoStartDelayUs` 0; en la hora de la ficción, `carrier` vacío (el operador de red, que la barra de estado muestra solo si tiene texto). `participant.system` (batería, cobertura y wifi propios del dispositivo en la escena) es opcional y no se rellena.
- La migración de 3 a 4 (`format/v4.ts`, 2026-12-01, bloque 10) añade `recordInputs` a cada escena, activado, también en la papelera. La papelera admite tomas (`kind: 'take'`, con la escena de origen).
- La migración de 5 a 6 (`format/v6.ts`, 2026-12-29) no cambia el proyecto: sube la versión porque cambian el motor (profundidad de cadena entre dispositivos, rango de las variables del sistema, escritura libre que se vacía al enviar también en un campo) y los mensajes entre dispositivos.

## Registro, instantánea y runtime

- Registro de entradas: un JSONL por intento de toma y dispositivo, con clave `takeId` y `run`. Grabar otra vez la misma toma abre un registro nuevo y conserva los anteriores. Guarda todas las entradas salvo los avances de tiempo, incluidos el puntero, el desplazamiento y la rueda.
- La cabecera lleva `formatVersion`, `engineVersion`, el modo, el arranque automático, el origen de la toma (instante, pantalla de inicio forzada, `run` y contadores) y la huella del flujo (`flow`). `initialState` reconstruye con ella el estado inicial, y la repetición sale exacta.
- `parseLog` devuelve `engineDiffers` cuando el registro es de otra versión del motor: la repetición puede no coincidir con lo rodado.
- `replayFrames` reproduce fotograma a fotograma para la exportación.
- Huella del flujo (`log/fingerprint.ts`): `flowFingerprint` resume lo que el motor lee para ese dispositivo (su flujo, los ajustes de la escena, el estado inicial de la toma y los medios que usa), sin los nombres de pantallas, reglas, elementos y dispositivo, ni la lista de grabaciones. `checkLogFlow` da `logProjectChanged` si el flujo cambió después de grabar: la repetición ya no daría lo rodado. Detecta cambios; no es un hash criptográfico. No cubre el contenido del paquete de sistema, que vive fuera de `project.json`.
- La huella solo cuenta lo que afecta al dispositivo (sus mensajes, su claqueta, su pantalla de inicio en la toma) y no el hueco de la cámara (`cutout`), así que sale igual del proyecto entero que de la parte que recibe un aparato (2026-12-29). `flowMatches` acepta también las huellas anteriores a esa fecha.
- La cabecera lleva el retraso admitido a los mensajes (`lateUs`, 2026-12-30): `optionsOf` da las opciones del motor con las que repetir el registro, y sin él valen 2 s. Con dispositivos reales lo fija el central y viaja en `take`.
- `exportSpan`: el 00:00 es el del Iniciar que llega a pasar la claqueta; uno parado durante ella no cuenta, y un intento que no pasa de ella no se puede exportar.
- Instantánea: estado completo, con hora del central y de pared leídas al guardarla. Al reanudar, el instante se recalcula con `wall()`. Una instantánea de otra versión no se reanuda.
- `presentation` da los efectos que ponen la salida donde está el estado: sonidos y vídeos desde su posición, tema, brillo y notificación. Se usan al reanudar y al saltar a un instante.
- `DeviceRuntime`:
  - no pone temporizadores: el anfitrión le pide `nextWakeMonotonic()` y llama a `wake()`;
  - sella cada entrada con la hora del central, sin bajar de la última procesada: si el desfase se corrige hacia atrás, el registro guarda el instante que usó el motor;
  - traduce los `Wire` recibidos en entradas;
  - envía mensajes y operaciones de variables por `Transport`;
  - escribe el registro con `flushLog()`, uno por intento: un reinicio completo (otro `run`, de la misma toma o de otra) abre un registro nuevo con su propia cabecera, y la entrada del reinicio queda en el anterior; las escrituras van de una en una, y lo que una fallida no guardó, cabecera incluida, espera a la siguiente;
  - escribe la instantánea con `saveSnapshot()`;
  - al reanudar, primero se pone al día con lo que venció mientras estaba cerrado; de eso solo salen los mensajes, las variables y los avisos, y después aplica `presentation`.
- Ensayo del editor (bloque 10): `rebaseState` (`engine/seek.ts`) lleva un estado buscado con `seekScene`, con el reloj parado, al reloj monótono real (desplaza el instante del central, el origen, las operaciones de variables y el ancla del reloj). `shiftLog` desplaza un registro entero en el tiempo del central, órdenes de reloj, variables y envíos incluidos, para reproducirlo en vivo; `firstStartUs` da su primer Iniciar. `DeviceRuntime.inject` procesa una entrada de un registro con su propio instante, sin bajar del último procesado.
- Efectos que no entran en el vídeo limpio: la claqueta va en `frameView().slate`; calibración, tracking y temperatura de color no pasan por el motor.

## Análisis (`analysis/`)

- `flowMap`: flechas desde cada "Ir a pantalla", con la rama `else` para "si no".
  - Las reglas del dispositivo salen de "si está en X" o del nodo "Cualquier pantalla".
  - El "ir a pantalla" de "al tocarla" de una notificación sale de "Cualquier pantalla": se toca en la que haya entonces.
  - Las reglas sin flecha propia (no navegan, solo vuelven o cierran popup, o solo lanzan una notificación) van como insignias.
  - También señala las pantallas inalcanzables.
- `mapPositions`: la posición guardada de cada pantalla (`Screen.map`, decidido el 2026-11-26), o, sin ella, a un paso a la derecha de la anterior de la lista. La posición no entra en la huella del flujo.
- `deriveTimeline`: ejecuta el motor sin entradas hasta un horizonte. Da las pantallas (la última abierta queda "hasta toque") y los tramos de sonido, también los que empiezan y acaban en el mismo instante (duración 0 o parados al momento). Se corta a los 20.000 instantes (`MAX_INSTANTS`) y lo dice con `truncated`, igual que el cálculo de la escena entera.
- `deriveSceneTimeline` y `seekScene` (`analysis/scene.ts`): toda la escena a la vez, sin entradas. Los mensajes y las variables que mandan las señales de tiempo llegan a los demás dispositivos en su instante. Dan la línea de tiempo de cada dispositivo, la pista de variables y el salto a un instante con los efectos de `presentation`. `seek` sigue sirviendo para un dispositivo solo.
- `conversationRules`: la vista de solo lectura del grupo "De Conversación".

## Protocolo (`protocol/`)

- `Wire`: mensajes validados con `parseWire`.
- `compatibility`: una versión de app distinta solo avisa; un `formatVersion` que el otro no entiende bloquea el envío.
- `successionOrder` y `takeoverView`: solo el siguiente vivo en el orden ve "Tomar el control".
- `assign` y `whoAmI`: sustitución de un aparato por otro en el mismo dispositivo.
- `projectForActor` y `projectForOperator`: la papelera nunca viaja. El actor recibe de cada toma solo su pantalla de inicio.
- `clock` lleva `start`, `pause` y `reset` (con `run` y `takeId`); `restartTake` va a un dispositivo; `command` no lleva instante; `log` lleva `takeId` y `run`.
- `guardWhileRunning`: con el reloj en marcha no se envía nada ni se cambia de escena.
- `takeOverrun`: el operador recibe el aviso `takeOverrun` cuando el tiempo de escena pasa la duración de la toma (`Take.durationUs`). La toma no se corta. Es una función pura que el operador llama con su tiempo de escena, porque los avisos del motor no viajan por la red.
- `replicaUpdate` y `applyReplica`: estado completo y luego solo los cambios; si falta un número de secuencia, se pide de nuevo el completo. Las variables van aparte (`vars`): solo las que cambiaron, con sus operaciones y su valor, y los valores iniciales solo tras un reinicio.

## Requisitos para la capa de red

Fuera del núcleo, pero el núcleo cuenta con ellos:

- El central lleva el `run` de la toma en curso y se lo da a un dispositivo que se reempareja; sin él, el dispositivo descartaría todo lo de la ejecución actual con `otherRun`.
- "Parar" sale con la misma antelación que "Iniciar", para que llegue a todos antes de su instante. Si llega tarde, el dispositivo para al llegar y avisa con `clockCommandLate`.

## Edición (`edit/`)

Diseño aprobado por mykl el 2026-11-25.

- Transacción (`tx.ts`): cada edición aplica parches sobre rutas del JSON (escribir, quitar clave, insertar, quitar y mover en una lista) sin mutar el proyecto; copia solo la ruta que toca. Cada parche guarda su inverso, así que deshacer es genérico y exacto.
- Ediciones por referencia (`refs.ts`, `ops.ts`): las cosas se nombran por id (`{kind:'screen', sceneId, deviceId, screenId}`) y la ruta se busca en el momento. `create`, `update`, `move`, `remove`, `duplicate` y `createScene` devuelven un cambio (proyecto, parches, inversos y etiqueta con código y parámetros) o un rechazo con aviso.
  - Cada edición, y cada restauración desde la papelera, comprueba el elemento que deja contra su esquema (`invalidEdit`); las referencias entre elementos siguen siendo avisos de `checkIntegrity`.
  - `id`, `type` y el dispositivo de un participante no se cambian, y las listas de dentro de un elemento (pantallas, reglas, tomas...) no se sustituyen enteras: se editan elemento a elemento, para que lo eliminado pase por la papelera y la pantalla de inicio siga protegida (`fieldNotEditable`).
  - Del proyecto mismo solo se edita el nombre (`{kind:'project'}`).
  - Escenas, pantallas, dispositivos, medios y paquetes no se quitan con `remove`: van a la papelera (`useTrash`). La última escena no va a la papelera (`lastScene`).
  - Duplicar pantalla, elemento o regla da ids nuevos a todo lo copiado y apunta a las copias las referencias internas; una escena copiada conserva los ids de dentro, que son únicos por escena, salvo los de sus tomas, que son nuevos y sin grabaciones (los registros se guardan por id de toma). Un nombre repetido pasa a «(2)» (`uniqueName`).
  - `createScene` (AT): cada dispositivo con mapa vacío o con su flujo copiado de otra escena; variables y mensajes copiados de otra escena si se pide. Un flujo copiado se trae además las variables, los mensajes y las órdenes que usa y que la escena nueva no tenga; si el nombre ya está, entra con "(2)".
  - `addToScene` (AT): un dispositivo del proyecto entra en una escena con mapa vacío o con su flujo copiado de otra, con las variables, mensajes y órdenes que use; un dispositivo que ya está se rechaza (`alreadyInScene`).
  - `setDeviceType` (`device.ts`, AF): cambia el tipo y ajusta lo que depende de él (teclado emulado, sin respuesta a toques en un monitor, la vibración pasa a destello fuera de móvil y tableta). Las reglas que dejan de funcionar no se tocan: dan `eventNotForDevice`.
  - `resizeDevice` (`device.ts`, AF): cambia resolución y orientación del perfil; con "ajustar", escala en el mismo paso los marcos y los puntos de las zonas libres de todas las escenas, cada eje por su lado.
  - `createDevice` (AF): el dispositivo y su flujo en la escena que se edita, con mapa vacío o copiando el flujo de otro dispositivo en cada escena donde esté; un solo paso.
- Historial (`history.ts`, AL): lineal y solo de la sesión; no se guarda, y tras la toma de control el nuevo central empieza vacío. Deshacer, rehacer y «Volver a este punto» (`jumpTo`). Los cambios con la misma clave de gesto (arrastrar, escribir en un campo) se funden en un paso. Una edición nueva borra lo que había para rehacer.
- Papelera (`trash.ts`, BC):
  - `moveToTrash` es un paso del historial. `removeFromScene` lleva a la papelera solo el flujo de un dispositivo en una escena (entrada `flow`, desde el formato 3); el dispositivo sigue en el proyecto. Un dispositivo se lleva su flujo de cada escena; los mensajes, la claqueta y las tomas que lo nombran se quedan y dan `brokenReference` hasta restaurarlo. La pantalla de inicio no se elimina hasta elegir otra (`startScreenInUse`).
  - `planRestore` dice qué otras entradas necesita cada una (medios, paquete, su dispositivo o su escena; una escena, los dispositivos de sus participantes), si el nombre está en uso y con cuál se restauraría, y si una pantalla necesita otro dispositivo de destino.
  - Un flujo necesita su escena y su dispositivo si están en la papelera, y no se restaura sobre un dispositivo que ya está en la escena (`alreadyInScene`).
  - `restore` restaura en un solo paso, primero paquetes y medios, luego dispositivos, escenas y flujos, y al final pantallas, cada cosa al final de su lista, no en su posición original. Una pantalla llevada a otro flujo recibe ids nuevos si chocan.
  - Las entradas de la papelera no se validan al cargar (`item` admite cualquier tipo). Una migración del formato debe migrar también los elementos de la papelera según su `kind`.
  - Una toma va a la papelera con su escena de origen y vuelve a ella; si la escena también está en la papelera, la necesita (o vuelve dentro de su entrada). `takeIdsOf` da las tomas de una entrada (la toma, o las de una escena) para que el host borre sus registros al vaciar.
  - `purge` elimina para siempre y devuelve los archivos que el host puede borrar (medio, carpeta del paquete, registros de las tomas de una escena). No es un paso del historial: después, `cutForPurge` corta el historial tras el último paso que tocó la papelera, para que no se pueda deshacer hacia algo que ya no existe.
- Tomas (`takes.ts`, AE): `captureInitial` guarda como estado inicial de una toma solo lo que difiere del flujo (pantallas de inicio) y de la escena (valores de las variables de usuario; las del sistema no); `nextRun` da el número del intento siguiente.
- `usages` dice dónde se usa un medio, paquete, dispositivo, pantalla, variable, mensaje u orden, con la escena, el dispositivo, la pantalla, el elemento y la regla de cada uso.
- Con el reloj en marcha se puede editar; no se envía nada (`guardWhileRunning`).

## Tests

- Vitest sobre `fixtures/v1/llamada-de-marta.json`, una escena con un móvil y un PC. 192 tests (2026-12-01; los del bloque 10 en `test/takes.test.ts`).
- Comandos desde la raíz: `pnpm test` y `pnpm typecheck`.

## Siguiente

- El runtime del dispositivo (modo actor) está en `packages/app` (2026-11-26); su estado, en `state.md`. Después, la capa de dock (decidido el 2026-11-26).
