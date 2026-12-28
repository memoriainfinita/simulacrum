# simulacrum — spec

Fuentes: `captura-2026-11-04-b.md`, `captura-2026-11-04-c.md`, `captura-2026-11-05.md`, `captura-2026-11-08.md` y `captura-2026-11-25.md`. Las etiquetas indican el estado de cada afirmación: dicho (mykl), verificado (prueba o lectura en la sesión), propuesta (sin confirmar), hipótesis, pendiente.

## Propósito

- App web y PWA que emula un sistema operativo personalizable en móviles, tablets, televisiones y PCs
- Sustituye la pantalla verde con marcas de tracking o el móvil apagado: la pantalla se graba encendida, in camera
- Profesional, útil y gratuita, para la humanidad; sin MVP, sin presupuesto ni intereses económicos
- Android es el objetivo; el resto va por web con las limitaciones de cada dispositivo; iPhone sin trabajo especial
- Nombre: simulacrum

## Motor

- Un solo sistema operativo emulado y personalizable
- Rango: de un LCARS a un iPhone actual
- Dispositivos: móviles, tablets, televisiones y PCs
- PWA con pantalla completa en móvil
- Alojamiento deseado: GitHub Pages
- Tokens y componentes por rol en el paquete de sistema; modo libre fuera de los roles
- [dicho] Runtime en dispositivos con DOM (confirmado 2026-11-04)

## Modo simulación

Nombre elegido por mykl el 2026-11-04; antes "modo actor".

- [dicho] La prueba del flujo dentro del editor se llama "vista previa", para no confundirla con la simulación (confirmado 2026-11-04)

- Se activa y el actor lo usa como se necesite; el dispositivo se comporta como uno real
- Salida y reinicio con un gesto oculto
- El actor solo ejecuta lo que define el departamento de arte
- Escritura guionizada, respuesta a un toque sin definir y reinicio de toma: ver "Modo simulación, operador y emparejamiento"; estado inicial por toma: tablero AE

Resultados de pruebas (Xiaomi, Chrome 156):

- Pantalla completa de PWA instalada: sin barras, Wake Lock concedido, service worker activo
- Volver puede sacar a la PWA; la trampa de historial no es fiable
- El deslizamiento desde el borde muestra las barras del sistema sin sacar la PWA
- `inputmode="none"` evita el teclado del sistema; un campo normal lo abre y reduce `visualViewport`
- Firefox 158 de Android, pestaña: `requestFullscreen` tras un toque entra en pantalla completa real (`innerHeight` igual al alto de pantalla, `display-mode: fullscreen`), sin barras del sistema en la captura pero con el aviso propio de Firefox "Drag from top & press back to exit"
- En esa pestaña, los deslizamientos inyectados por adb desde el borde superior, inferior y lateral no la cierran; Volver sí
- El viewport de Firefox en el Xiaomi es de 288×640 px CSS frente a 366×814 de Chrome
- Wake Lock en Chrome 156 de Android con el tiempo de pantalla en 15 s: con Wake Lock la pantalla siguió despierta los 93 s observados; sin él, como control, pasó a `Dozing` a los 15 s y la página a `hidden`
- Animaciones por compositor a 60 fps; hilo principal cargado, unos 30 fps; vídeo 720×1560 con 5 fotogramas perdidos de 297

## Control remoto y programación

- Control remoto
- Cualquier dispositivo emparejado puede operar; sin roles: actor y operador son lo que hace cada dispositivo, no un permiso (2026-11-08)
- La misma app en otro dispositivo controla todos los dispositivos
- Un operador controla la app del actor o solo supervisa
- Programación: configurar el flujo que necesita el actor
- Autodisparo de llamadas, acciones del sistema, popups y mensajes
- Cada dispositivo sigue su flujo aunque se corte la conexión; la red solo dispara y vigila
- Reloj de escena y variables compartidas entre dispositivos
- [dicho] Los dispositivos unidos como operador reciben el proyecto completo; los actores, solo lo suyo (2026-11-08)
- [dicho] Si el central cae, un operador pulsa "Tomar el control" y pasa a ser el central, también para editar; el antiguo, al volver, entra como operador y recibe la versión del nuevo; no se fusionan cambios, y si tenía cambios sin enviar se guardan como copia (2026-11-08)
- [dicho] Los operadores se conectan entre sí, con orden fijo de sucesión: el primero emparejado (2026-11-08)
- [dicho] Solo el siguiente en el orden de sucesión ve "Tomar el control"; los demás ven "Esperando a que [operador] tome el control", y si el siguiente también falta el aviso pasa al que viene después; el aviso de central caído dice que los mensajes entre dispositivos no llegan hasta que alguien tome el control; el antiguo central vuelve con el QR de "Reemparejar" del nuevo (2026-11-25)
- [dicho] Toma de control (2026-12-02): el nuevo central abre la escena activa donde iba (toma, intento y reloj) con la disposición Operador, sin guardarla como la del usuario, y no registra el intento en curso; si no puede abrir el editor, sigue como operador y lo avisa; la copia "Tenías cambios sin enviar" solo se hace si lo guardado en ese navegador difiere de la versión de la red; el aviso "X es ahora el central" se queda hasta cerrarlo

## Comunicación y reloj

- [dicho] WebRTC con señalización manual (confirmado 2026-11-04)
- [dicho] Siempre hay un dispositivo central; no hay ajuste "central o en estrella". Cada dispositivo se empareja una vez con el central por QR; el central hace de intermediario de señalización para que cada operador abra su propia conexión directa con cada actor, sin otro QR, y así la toma de control no obliga a emparejar de nuevo (2026-11-08; probado el 2026-12-02 en el PC y con el Xiaomi por wifi)
- [dicho] Código de emparejamiento: la descripción de la conexión entera, comprimida y en base64url; el QR lo genera y lo lee la librería `qr`, porque `BarcodeDetector` no existe en Chrome de Windows ni en Firefox (2026-12-02)
- [dicho] Un enlace sin oír al otro extremo en 10 s se da por perdido; con "Recuperar conexión si es posible" (activo por defecto), en 30 s (2026-12-02)
- [dicho] Sin servidor no hay reconexión automática tras un reinicio o una recarga: el dispositivo conserva su identidad y vuelve con un QR de "Reemparejar", sin repetir la preparación; un corte breve de wifi quizá se recupere solo, sin probar (2026-11-08). En el actor, "Reemparejar" está en el menú oculto, también en la pantalla de reposo, y abre el lector de la app (cámara o pegar) (2026-12-02)
- [dicho] El central necesita cámara para leer la respuesta y se avisa si no la tiene, solo cuando falla al pedirla (2026-12-02); las ventanas del mismo navegador se conectan solas, sin QR (2026-11-08; sin probar)
- [dicho] Se compara la versión de la app al emparejar y se avisa si difiere; la app solo se actualiza al pulsar "Buscar actualización" (2026-11-08)
- [dicho] Versiones distintas con el mismo `formatVersion`: solo aviso, se puede seguir. Un dispositivo que no entiende el `formatVersion` del proyecto no recibe nada: aviso "Actualiza simulacrum en [dispositivo]" y botón "Actualizar" en ese dispositivo, que recarga con la versión nueva del service worker (2026-11-25)

Resultados de pruebas:

| Medida | Resultado |
|---|---|
| WebRTC con `iceServers: []`, PC a Xiaomi por wifi real | Canal abierto en 1,7 s, camino directo UDP |
| RTT | Mediana 8,6 ms, p95 13,4 ms, máximo 45,4 ms |
| Origen no seguro y Chrome-Firefox | Funciona |
| Reloj del móvil respecto al PC | 338,7 ms por detrás |
| Estimación por ping-pong de 4 marcas | sd 0,23 ms, deriva 0,3 ms |
| Disparo programado sincronizado | sd 0,27 ms, máximo 1,47 ms, solo en el temporizador de JavaScript |
| Permiso de red local, Chrome 156 de escritorio | No afecta a WebRTC; bloquea `fetch` a LAN y localhost sin permiso |
| Permiso de red local, Chrome 156 de Android, origen público | WebRTC al PC se abre sin permiso en 44 ms, UDP directo, RTT mediana 5,4 ms; `fetch` a LAN y localhost muestra el aviso con Block y Allow y queda pendiente |
| App, PC a Xiaomi por wifi (2026-12-02) | Enlace abierto en 267-355 ms; reloj de escena a 1-3 ms del central; enlaces directos de dos operadores en unos 70 ms |
| Toma de control con el Xiaomi (2026-12-02) | Aviso a los 17 s de irse el central; el móvil sigue al nuevo con 3-8 ms de desfase |

- El disparo supone ruta simétrica y no incluye el barrido de pantalla (hasta 16,7 ms por dispositivo)
- Chrome anuncia WebRTC y WebSocket para el permiso de red local

## Contenido y editor

- El contenido lo crea el departamento de arte; a veces imágenes o vídeos
- Editor flexible que permite crear cualquier interfaz, además de enlaces sobre imágenes existentes
- Canvas de nodos tipo ComfyUI para diseñar y configurar flujos
- Seis vistas sobre los mismos datos (ver "Editor, sistema, tiempo y proyecto"); las tres primeras, mapa de flujo, editor de pantalla y línea de tiempo, aprobadas al inicio
- [dicho] Editor: Vite, Preact y React Flow (confirmado 2026-11-04)

Resultados de pruebas:

- React Flow 12.12.1 sobre Preact 11.1.1 con alias en Vite 8: compila (68 KB comprimido), arrastra nodos, crea conexiones, miniatura en vivo, en Chrome y Firefox
- Escala con la Intel HD Graphics 530 integrada (aceleración por hardware), sin nivel de detalle: 100 nodos a 60 fps, 300 a 44-60, 1000 a 11-24 con todo a la vista
- Nodos de evento (un 20 % con tres manejadores) y minimapa se pintan sin errores; el minimapa apenas cambia el rendimiento

Fps con nivel de detalle por zoom (`useStore`, umbral 0,45) y `onlyRenderVisibleElements`:

| Nodos | Reposo | Zoom adentro | Desplazar (zoom 2) | Zoom afuera |
|---|---|---|---|---|
| 300 | 60 | 52 | 60 | 59 |
| 1000 | 60 | 45 | 60 | 47 |
| 2000 | 61 | 42 | 60 | 32 |

- Sin `onlyRenderVisibleElements`, 2000 nodos con nivel de detalle baja a 2 fps al desplazar con zoom 2

En el Xiaomi (Chrome 156, viewport 366×675 px CSS, viewport movido por código; cifras gruesas por pocos fotogramas en los casos lentos):

| Nodos | Configuración | Reposo | Zoom adentro | Desplazar | Zoom afuera |
|---|---|---|---|---|---|
| 300 | Sin nivel de detalle ni solo visibles | 58 | 6 | 9 | 6,5 |
| 300 | Con ambos | 61 | 34 | 25 | 33 |
| 1000 | Sin | 22 | 1,9 | 0,5 | 1,1 |
| 1000 | Con ambos | 58 | 27 | 36 | 13 |
| 2000 | Con ambos | 61 | 21 | 31 | 8 |

## Modelo de datos y eventos

Proyecto y escenas (2026-11-08):

- Un proyecto es una producción con varias escenas
- Compartido en el proyecto: paquetes de sistema, medios y dispositivos (perfil, calibración y tracking)
- Propio de cada escena: qué dispositivos participan y, por cada uno, sus pantallas y reglas; variables, mensajes, línea de tiempo y tomas
- Una escena nueva puede copiar el flujo de un dispositivo desde otra escena; a los dispositivos se envían las escenas elegidas, por adelantado si se quiere, y el operador decide cuál está activa; con el reloj en marcha no se envían cambios ni se cambia de escena activa (2026-11-08)
- Al crear una escena, cada dispositivo elige su flujo en un desplegable: "Mapa vacío" o copiar de cualquier escena en la que participe; se pueden copiar también las variables y los mensajes de otra escena (2026-11-25)
- El menú de escenas tiene "Eliminar escena…": la escena va a la papelera del proyecto (2026-11-25)
- El menú de escenas muestra a cuántos dispositivos ha llegado cada una ("enviada a 2 de 3"); "Activar" avisa de los que no la tienen y ofrece "Enviar ahora" o "Activar igualmente" (2026-11-25)
- [dicho] Activar una escena la abre también en el editor. Abrir otra escena, crear una nueva o duplicar con aparatos en simulación en la escena activa pide confirmación: "Hay n aparatos en simulación: volverán a 00:00", con "Abrir igualmente" o Cancelar; enviar a la papelera la escena activa lo dice en su confirmación (2026-12-02)
- [dicho] La escena activa y la asignación de cada aparato viven en la memoria del central: al recargar el editor no hay escena activa hasta activarla, y cambiar de proyecto borra las asignaciones (2026-12-02)
- Cada dispositivo tiene un perfil (resolución, tipo, paquete de sistema) y, en cada escena, su propio mapa de flujo
- Cada dispositivo tiene una pantalla de reposo para cuando no participa en la escena activa: negro (por defecto) o la pantalla de bloqueo del paquete (2026-11-25)
- La interacción entre dispositivos va solo por variables y mensajes, sin enlaces directos entre mapas
- Cada dispositivo sigue su flujo aunque se corte la red
- Hora de la ficción por escena: la barra de estado muestra la hora de la historia, fija o avanzando desde un valor dado, con batería, cobertura y fecha ficticias (2026-11-08); llega también al PC, en la barra de tareas del paquete de escritorio (2026-11-25)
- Idioma y región de la ficción: campo de la escena, cambiable por dispositivo; es el único sitio donde se fija el idioma del sistema emulado (la vista Sistema, AQ, lo muestra solo para leer, con enlace al ajuste); de él salen el formato de hora (12 o 24 h) y de fecha, la dirección de escritura y las cifras (2026-11-25)
- Batería, cobertura y wifi son variables del sistema del dispositivo: la hora de la ficción da su valor inicial, las reglas las leen y escriben, y en la lista de variables van marcadas "del sistema", sin renombrar ni eliminar (2026-11-25)

Pantallas y reglas (2026-11-08):

- Un nodo del mapa es una pantalla; tipos: normal y superpuesta
- Regla = evento + condición opcional + lista de acciones; es el único concepto de lógica del núcleo
- Una regla vive en un elemento o zona, en una pantalla o en el dispositivo (activa en cualquier pantalla)
- La conexión del mapa no se guarda: el mapa la dibuja desde cada regla que contiene "Ir a pantalla"; un condicional con dos destinos da dos flechas
- La posición de cada pantalla en el mapa sí se guarda en el proyecto; moverla se deshace como cualquier edición; una pantalla sin posición se coloca junto a la anterior (2026-11-26)
- Las reglas que no navegan se ven como insignias en el nodo de su pantalla; las del dispositivo, en el inspector del dispositivo
- Una regla del dispositivo con "Ir a pantalla" dibuja su flecha desde X si tiene la condición "si está en X"; sin ella, desde un nodo "Cualquier pantalla"
- Varias reglas ante un mismo evento se evalúan de lo concreto a lo general: elemento, pantalla, dispositivo; dentro de cada nivel, en el orden de la lista, que se cambia arrastrando en el panel. Se ejecutan todas las que cumplen su condición; si una navega, las siguientes de ese evento no se ejecutan (2026-11-25)
- Límite de encadenamiento, con aviso en vista previa
- La rama alternativa de un condicional se rotula "si no", en el mapa y en el panel (2026-11-25)
- Elegir el destino en "Ir a pantalla" del inspector crea la flecha en el mapa: se puede conectar sin gestos, con lector de pantalla o acceso por conmutador (2026-11-25)
- Variables con la red cortada: cada escritura lleva el instante del reloj y, al reconectar, gana la última
- Mensajes: de dispositivo a dispositivo; entre actores pasan por el central; se descartan si llevan más de 2 s de retraso (ajustable a 1, 2 o 5 s, 2026-12-02), con aviso al operador; "Enviar ahora" lo reenvía como escritura del operador, con el reloj de ese momento (2026-12-02)
- Orden remota: disparo con nombre desde el operador
- Bajo un popup, los tiempos de la pantalla siguen corriendo, los toques se bloquean y "pantalla mostrada" no se repite al cerrar
- Bloqueo es una pantalla, construida con el componente "Pantalla de bloqueo"
- Popup: pantalla superpuesta; se abre con "Ir a pantalla" y la de debajo sigue visible y conserva su estado; se cierra con "Cerrar popup" o con Volver; uno a la vez, uno nuevo sustituye al anterior
- Llamada: pantalla normal construida con el componente "Llamada" del paquete de sistema; se lanza con "Ir a pantalla" más "Reproducir sonido"
- Notificación: acción con parámetros (app, título, texto, icono) que dibuja el componente "Notificación" encima de cualquier pantalla y desaparece sola; puede llevar su propia regla "al tocarla"
- Conversación: componente de chat alimentado por una lista (quién lo envía, texto, cuándo llega, "escribiendo…", leído) y compatible con la escritura guionizada; la lista es un dato del elemento y el motor genera sus reglas al cargar, incluidos los tiempos relativos al mensaje anterior (2026-11-08)
- Conversación (2026-11-25): las reglas generadas se ven en el panel de reglas de la pantalla, grupo "De Conversación", solo lectura, y se editan desde la tabla; un mensaje puede llegar "al recibir el mensaje [nombre]" de otro dispositivo; "Importar texto" acepta una línea por mensaje, "Nombre: texto": el primer nombre es el contacto, el resto el actor, y las llegadas quedan en "tras el anterior"
- Volver a una pantalla ya vista durante la toma: conserva campos, desplazamiento y conversación; el vídeo vuelve a empezar y el tiempo en pantalla vuelve a cero (2026-11-08); el reinicio de toma del operador lo limpia todo; "Reiniciar toma" en un dispositivo también limpia campos, desplazamiento y Conversación y vuelve a la pantalla de inicio, pero se suma al reloj de escena en marcha y conserva las variables compartidas y los mensajes ya recibidos (2026-11-25)
- Los sonidos son del dispositivo y siguen al cambiar de pantalla hasta que acaban o se paran; el vídeo es de su pantalla y se para al salir (2026-11-25)
- Lista y Conversación se desplazan por sí mismas; un deslizamiento dentro de ellas desplaza y no dispara "Deslizar", que sirve fuera de ellas (2026-11-08); la rueda del ratón funciona igual (2026-11-25)
- Texto admite marcadores {hora}, {fecha}, {batería}, {tiempo en pantalla} y {variable}; cualquier elemento puede ser visible según una variable (2026-11-08)
- Marcadores (2026-11-25): nuevo `{tiempo de escena}`, del reloj de escena; el proyecto guarda cada marcador con un identificador fijo (p. ej. `screenTime`) y el editor lo muestra en el idioma de la interfaz; las variables conservan el nombre que les da el usuario; hora y fecha se formatean con el idioma y la región de la ficción del dispositivo, no con los de la interfaz
- Reanudar tras un cierre: si el navegador del actor se cierra o el móvil se reinicia en mitad de la toma, al abrir vuelve a la misma pantalla, variables e instante del reloj, calculado con la hora del propio dispositivo; el estado del runtime se puede guardar entero; volver a la red exige "Reemparejar" (2026-11-08)
- Reanudar (2026-11-25): el estado guardado incluye los sonidos sonando, que siguen desde su punto; en PC, el primer clic o tecla tras reanudar devuelve también el bloqueo del puntero y del teclado; la fila del panel se llama "Reloj al último guardado"
- Eventos y acciones: listas cerradas en "Editor, sistema, tiempo y proyecto"

Dispositivo físico y pantalla real (2026-11-08):

- El proyecto define los dispositivos; cada aparato físico (móvil, tableta o PC; 2026-11-25), al unirse, elige cuál es, sin escribir nombre ni tipo
- Si el tipo elegido no coincide con lo que parece el navegador, se avisa sin bloquear (2026-11-25)
- Si un móvil se rompe, se asigna otro al mismo dispositivo; la calibración se repite en Preparar (2026-11-08). Si la pantalla del aparato nuevo coincide con un perfil de calibración guardado, se ofrece ese perfil; el aparato sustituido, si vuelve, ve "Este dispositivo lo lleva ahora otro aparato" y vuelve a "¿Qué dispositivo eres?" (2026-11-25)
- Las pantallas se diseñan en las coordenadas del perfil; el dispositivo escala para encajar, con bandas si la proporción no coincide y aviso en Preparar; el perfil elige el color de las bandas: negro (por defecto) o el fondo de la pantalla del paquete (2026-11-25)
- El perfil define zonas seguras para muescas
- Orientación fija por dispositivo y bloqueada en móvil y tableta (sin probar); en PC y monitor no se bloquea y, si la ventana no tiene la proporción del perfil, salen bandas (2026-11-25)

Tiempo y reloj (2026-11-08):

- Dos eventos de tiempo: "tiempo de escena" (regla del dispositivo, se dispara en cualquier pantalla, admite condición) y "tiempo en pantalla" (regla de la pantalla, se reinicia al entrar en ella)
- Sin operador, el reloj arranca solo al entrar en simulación; el flujo se llama "Un solo aparato, sin operador", porque vale para cualquier tipo (2026-11-25)
- El reloj de escena lo arranca, para y reinicia el operador y vuelve a cero en cada toma; cada dispositivo lleva su propia copia, puesta en marcha con el desfase medido con el central, y sigue sin red
- "Iniciar" y "Parar" llevan un instante futuro, con la misma antelación, para que todos los dispositivos arranquen y paren en el mismo tiempo de escena; un "Parar" que llega tarde para al llegar y avisa (2026-11-25)
- El 00:00 es común a la escena; antes de 00:00 los toques, las teclas, las órdenes y los mensajes se ignoran, y las variables de otros dispositivos se aplican sin disparar reglas (2026-11-25)
- Cada reinicio de toma del operador es una ejecución nueva, numerada; lo que llega de otra ejecución se descarta, y el central da el número al reemparejar un dispositivo (2026-11-25)
- El núcleo no lee la hora ni pone temporizadores por su cuenta: recibe un reloj desde fuera; reloj real en el dispositivo, virtual fotograma a fotograma al exportar (alimentado con el registro de entradas), controlado en los tests
- Las animaciones del runtime van atadas a ese reloj; sin azar en el motor

Formato (2026-11-08):

- `formatVersion` entero en `project.json`; migraciones encadenadas en el núcleo, probadas con Vitest sobre proyectos de ejemplo
- Un proyecto más viejo se abre migrándolo; uno más nuevo no se abre y se avisa de que se creó con una versión posterior
- El registro de entradas y lo guardado en IndexedDB llevan la misma versión

## Layout del editor

- Disposición C (escena primero) como base; el usuario personaliza su layout y puede mostrar u ocultar paneles y previews
- Una preview oculta deja de renderizarse
- El layout pertenece al usuario, no a la escena
- Lienzo de diseño: https://claude.ai/artifact/AAFMgpJLrHaF8qCyXPZ9aK

Prueba de dockview-core 8.6.1 (MIT, sin dependencias), fijada en 8.6.1; la 8.8.3 tenía 5 días y hubo cuatro versiones entre el 28 y el 30 de octubre:

| Acción (Chrome 156 y Firefox 155, headless) | renderer `always` | `onlyWhenVisible` |
|---|---|---|
| Cambiar de pestaña | no se recarga | no se recarga; el vídeo oculto se pausa |
| Mover entre grupos, arrastrar, flotar | no se recarga | recarga el iframe al mover o arrastrar |
| `fromJSON` con `reuseExistingPanels` | no se recarga | recarga el iframe |
| `fromJSON` sin esa opción | reconstruye todo | reconstruye todo |
| Ventana emergente | el iframe se recarga | el iframe se recarga |

- Paneles de prueba: contador en Preact, `<video>` VP8 y iframe `srcdoc`; el ratón (HTML5 y puntero) arrastra bien
- Con `always`, un vídeo en una pestaña oculta sigue reproduciéndose
- El paquete ESM no incluye el CSS; se usó la build UMD. La página completa pesa 542 KB (104 KB comprimido)
- Xiaomi (Chrome 156, toques inyectados por CDP): tocar una pestaña la activa y arrastrarla al otro grupo funciona sin recargar. Tocar una pestaña inactiva cerró su panel en una ejecución (hipótesis: el botón de cierre aparece bajo el dedo). El tirador entre grupos recibió los eventos y no cambió de tamaño
- Sin probar: teclado y accesibilidad, ventana emergente con vídeo y contador, tableta, gestos reales de dedo
- Dock: dockview-core 8.9.0 con capa propia (pestaña sin cierre accidental, tirador táctil si hace falta, interruptor de preview por dispositivo, guardado del layout por usuario con `reuseExistingPanels`, teclado propio). 8.6.1 hasta el 2026-11-26; la navegación y el acoplado por teclado de dockview son de pago (dockview-enterprise) y no se usan

## Modo simulación, operador y emparejamiento

Pantalla del actor:

- Pantalla completa de PWA con Wake Lock, solo el SO emulado, sin controles propios visibles; el Wake Lock también se pide en el central y en los operadores (2026-11-08)
- Gesto oculto: pulsación larga de 2 s en una esquina configurable; abre un menú con "Reiniciar toma" y "Salir"; ambas cosas están también en el operador (2026-11-08). En PC, combinación de teclas mantenida, configurable; por defecto Ctrl+Alt+Mayús durante 2 s (2026-11-25). En la pantalla de reposo el mismo gesto abre el menú sin "Reiniciar toma": "Reemparejar", si falta el central, y "Salir" (2026-12-02)
- Sin botón de reinicio en la pantalla del actor: el reinicio de toma va en el operador y en el gesto oculto
- Un toque o clic en una zona sin definir da una respuesta mínima configurable: ninguna, destello discreto o vibración; en PC y monitor no se ofrece la vibración (2026-11-25)
- Teclado emulado con `inputmode="none"` en el campo, solo en móvil y tableta: cualquier tecla escribe el texto del guion
- Escritura guionizada en PC con el teclado físico; Retroceso borra la última letra del guion; Intro lanza "Texto enviado" cuando el guion está escrito entero; se ignora la composición del método de entrada (IME): cada pulsación es un paso del guion (2026-11-25; IME sin probar)
- El botón Volver puede sacar la PWA y no se puede impedir de forma fiable; su nota solo se muestra en móvil y tableta (2026-11-25)

PC interactivo (2026-11-25):

- El cursor lo dibuja el runtime y el del sistema se oculta; aparece en el vídeo limpio
- Bloqueo del puntero en su ventana (Pointer Lock), para que el ratón no pase a otras ventanas (sin probar)
- Esc llega a la escena como tecla y solo sale manteniéndolo (Keyboard Lock de Chrome, probado el 2026-12-23 en Chrome 159 a pantalla completa real con teclas reales del sistema: Esc corto, Ctrl+L, Ctrl+T, Ctrl+N, Ctrl+W, Alt+Tab y Alt+F4 llegan a la escena; Esc mantenido sale); en Firefox no existe y se avisa en la preparación. La tecla Windows llega a la escena pero Windows abre Inicio igualmente: la preparación lo avisa en Windows
- Un mismo PC puede llevar ventanas de monitor y un dispositivo de tipo PC

Operador:

- Panel más del dock, no una vista aparte
- Lista de dispositivos con estado de conexión, pantalla actual y latencia
- Por dispositivo: activar o salir de la simulación, reiniciar toma, disparar un evento del flujo, temperatura de color, modo tracking y calibrar (2026-11-08)
- Selector de escena activa (2026-11-08)
- Reloj de escena (iniciar, parar, reiniciar) y variables compartidas
- Batería real de cada dispositivo (2026-11-08; depende de la API de batería de Chrome, sin comprobar; que Firefox no la tenga es conocimiento previo, sin comprobar). Sin la API, el operador ve "no disponible" (distinto de "—" con corriente) y Preparar pide comprobarla a mano (2026-11-25)
- Supervisar replicando el estado (pantalla y variables) y dibujando el mismo runtime, no con vídeo; probado el 2026-12-02
- [dicho] Un solo reloj: con aparatos reales conectados, Iniciar, Parar y Reiniciar mandan en todos; la vista previa de un aparato conectado es su réplica y la de uno no conectado sigue simulando (2026-12-02)
- [dicho] Una variable del operador va a todos los dispositivos de la escena; Disparar, solo al elegido; "Entrar" desde el panel solo con el aparato en Listo, y entra en su ventana tal como esté, porque la pantalla completa pide un toque en el aparato; "Reproducir la toma" se desactiva con aparatos reales en simulación (2026-12-02)
- [dicho] Entrar a mitad de escena o saltar: cada aparato llega por sus propias señales de tiempo y no recibe lo que otros habrían mandado antes de ese instante (2026-12-02)

Emparejamiento:

- Oferta del dispositivo central en QR y código copiable; el dispositivo que se une muestra su respuesta, que el central lee con cámara o recibe pegada; cámara real probada el 2026-12-02 con el Xiaomi: la cámara del sistema abre el enlace en Chrome y el lector de la app lee el QR de la pantalla del PC
- "Emparejar dispositivos…" está en el menú Proyecto (2026-12-02)
- Si el código se lee y los dispositivos no llegan a verse (wifi con clientes aislados), se avisa al emparejar (2026-11-08; sin probar)
- Lienzo de diseño: tableros D, E y F, aprobados por mykl el 2026-11-04

## Editor, sistema, tiempo y proyecto

Vistas: Mapa, Pantalla, Línea de tiempo, Sistema, Medios y Variables, como paneles del dock, sobre los mismos datos.

Editor de pantalla:

- Dos modos: Construir y Sobre imagen
- Construir: lista de pantallas y capas, paleta (Imagen, Texto, Botón, Campo, Lista, Conversación, Vídeo, Forma, Zona táctil) e inspector con posición, color por rol y reglas
- Sobre imagen: se importa una captura y se dibujan zonas táctiles encima, cada una con evento, destino y respuesta visual

Eventos y acciones:

- Eventos: toque, doble toque, pulsación larga, deslizar en cuatro direcciones, texto enviado, botón Volver (con aviso: puede sacar la app), tiempo de escena, tiempo en pantalla, orden remota, variable cambia, mensaje recibido, pantalla mostrada, fin de vídeo o audio (revisado 2026-11-08: fuera el botón Inicio, que la página no puede capturar)
- Grupo "Ratón y teclado": clic, doble clic, clic derecho, rueda, pasar por encima, dejar de pasar por encima y tecla (admite combinación) (2026-11-25)
- Al editar un PC o un monitor desde un móvil o una tableta, las miniaturas del mapa toman la proporción de ese dispositivo y la vista Pantalla lo muestra escalado (2026-11-25)
- El selector muestra solo los eventos del tipo del dispositivo editado, no del aparato que edita: móvil y tableta, táctiles y botón Volver; PC, ratón y teclado, y los táctiles si tiene "Pantalla táctil"; monitor, solo tiempo, red y estado (2026-11-25)
- Acciones: ir a pantalla (con la transición del paquete de sistema por defecto y opción de cambiarla; 2026-11-08), volver, cerrar popup, escribir o incrementar variable, condicional por variable, enviar mensaje, notificación, reproducir sonido o vídeo, parar sonido (uno o todos; 2026-11-25), vibrar, tema claro u oscuro y brillo (revisado 2026-11-08: "abrir o cerrar popup" pasa a "cerrar popup"; salen "lanzar llamada" y "bloquear o desbloquear")
- Las acciones son las mismas para todos los tipos; Vibrar no tiene efecto en PC ni en monitor y se avisa (2026-11-25)
- Transiciones: Fundido y Desplazar tienen duración, Desplazar también dirección; atadas al reloj (2026-11-25)
- Brillo: emulado con una capa oscura, como la temperatura de color; el brillo real se ajusta en el propio dispositivo (2026-11-08)

Paquete de sistema:

- Tokens por rol: color (fondo, superficie, texto, acento, peligro, éxito), tipografía, forma y movimiento
- Componentes por rol: barra de estado, navegación, icono de app, notificación, diálogo, teclado, llamada y pantalla de bloqueo
- Barra de estado, navegación, notificación y teclado los dibuja el runtime; el resto (llamada, bloqueo, diálogo, icono de app y, en PC, ventana, menú, escritorio y barra de tareas) los coloca el autor con el elemento "componente del sistema", que rellena sus textos desde el flujo; si el paquete no tiene ese rol, se avisa al operador (2026-11-26)
- Un paquete puede traer los colores del otro tema; sin ellos, "cambiar tema" lo deja como está y se avisa al operador (2026-11-26)
- Componentes de escritorio (2026-11-25): ventana (barra de título y botones), barra de tareas o dock, menú de barra y contextual, escritorio con iconos, cursor con forma por estado (flecha, mano, texto, espera)
- El cursor lo dibuja el runtime con el componente del paquete: una parte icono con el hueco `cursor` recibe la forma del estado del puntero; el paquete pone color y tamaño, el runtime coloca el punto caliente a la escala de la parte y añade un contorno oscuro fino. Sin cursor en el paquete, el de "Escritorio oscuro". En el editor, la opción "Según el estado del cursor" del icono (2026-12-04)
- "Móvil oscuro" y "Móvil claro" traen diálogo (tarjeta a todo el ancho, título, texto y botón de texto en el color `action`, un acento legible sobre la superficie en los dos temas, con el texto del hueco `app`; entra con fundido de 150 ms) e icono de app (cuadrado de 56 px con la imagen del hueco `icon` sobre el acento y el nombre debajo) (2026-12-04)
- Cada componente declara en qué tipos se usa: Navegación y Teclado en móvil y tableta; Ventana y Cursor en PC; el resto en todos. La lista de componentes se filtra por tipo (2026-11-25)
- Modo libre fuera de los roles
- Paquetes iniciales: consola angular, móvil oscuro, móvil claro y escritorio oscuro (para PC, con aspecto propio; 2026-11-25); no se reproduce ningún diseño propietario ni se traen copias de sistemas reales
- Cada paquete declara para qué tipos está pensado; al añadir un dispositivo se proponen primero los que encajan y se puede elegir cualquiera (2026-11-25)
- Un paquete es solo datos (tokens, componentes declarativos, fuentes e imágenes), sin código; al importar se rechaza todo archivo ejecutable, se dice cuál y el resto se importa (2026-11-25)
- Escritura de derecha a izquierda y de Asia oriental (árabe, hebreo, chino, japonés, coreano) en los paquetes de sistema y el runtime (2026-11-08)
- El paquete declara qué escrituras admite y sus fuentes, cada fuente con su licencia; si falta fuente para el idioma de un dispositivo, o una fuente no declara licencia, se avisa: la licencia del paquete no cubre sus fuentes (2026-11-25)
- El runtime usa solo fuentes del paquete, con una de emojis incluida (Noto Color Emoji, SIL OFL 1.1, comprobada el 2026-12-23), para que lo rodado y el vídeo limpio coincidan; las de chino, japonés y coreano se recortan a lo que se use (2026-11-08)
- Que un único juego de componentes cubra de la consola angular al móvil: sin probar

Línea de tiempo:

- Solo se editan las señales de tiempo de escena: son las mismas reglas cuyo evento es "tiempo de escena"
- Las de tiempo en pantalla aparecen derivadas cuando la entrada en esa pantalla se puede calcular por una cadena de tiempos (2026-11-08)
- Las pantallas mostradas se derivan y son de solo lectura; las que dependen de un toque del actor acaban en "hasta toque"
- Pista de variables y una pista por dispositivo
- Saltar a un instante reaplica las señales en orden e ignora las de entrada (toque, clic, tecla), que se editan en el mapa; sin probar
- Bajo el reloj de escena se muestra la hora de la ficción de ese instante; tocar el reloj permite escribir un instante exacto (2026-11-25)
- Una barra fina bajo los bloques de pantalla de cada pista muestra los sonidos que suenan, de pantalla a pantalla hasta donde los corta "Parar sonido" (2026-11-25)

Modo tracking:

- Imagen, ajuste (cubrir, contener, estirar, mosaico), escala, margen, brillo y fondo
- Perfil por dispositivo, aplicable a varios dispositivos
- La misma imagen se adapta a móvil vertical, tableta y televisión
- [dicho] En modo tracking el flujo sigue debajo y los toques llegan; el operador lo enciende y apaga en directo y el proyecto guarda el punto de partida (2026-12-03)
- [verificado] Se oculta mientras dura la claqueta, que tiene que llegar a la cámara (2026-12-03)

Proyecto y envío:

- Archivo .simulacrum: un ZIP con project.json (texto, legible en git), assets/ y systems/
- Guardado automático en el navegador; exportar e importar como archivo; sin servidor
- El dispositivo central envía a cada actor solo lo suyo de las escenas elegidas (sus pantallas, medios y paquete de sistema) y a cada operador el proyecto completo, por el canal WebRTC; el dispositivo lo guarda y funciona sin conexión
- Registro de entradas y perfiles de calibración se guardan dentro del proyecto; el registro, como texto legible en git (AE, AK)
- El registro guarda todo lo que llega de fuera: toques, teclas, órdenes, mensajes y variables remotas; cada dispositivo lo envía al central al acabar la toma o al reconectar (2026-11-08)
- Un registro por intento de toma: grabar otra vez la misma toma abre uno nuevo y conserva los anteriores, numerados (2026-11-25)
- El registro de un aparato real se guarda como "Dispositivo" solo si es del intento que se está registrando y lo jugó entero desde 00:00 sin salir; si no, se descarta (2026-12-02)
- Opción "Enviar solo lo que cambió": viajan solo los medios que le faltan al dispositivo, por su hash; desmarcada, se envía todo (2026-12-02)
- Cada dispositivo muestra qué escenas tiene y su estado: al día, desactualizado, versión incompatible (con "Actualizar") o sin conexión (2026-11-25)
- Caudal del canal con vídeos grandes: sin probar

Papelera del proyecto (tablero BC, 2026-11-25):

- Va a la papelera lo que se elimina entero: escenas, pantallas, dispositivos, medios y paquetes importados; los cambios pequeños se deshacen con el historial (AL)
- No se vacía sola; muestra cuánto ocupa y Ajustes › Almacenamiento la cuenta aparte
- No se envía a los dispositivos ni va en el `.simulacrum` exportado
- Restaurar algo que depende de otro elemento de la papelera ofrece restaurarlo a la vez, ya marcado; con nombre repetido se restaura como copia "(2)"; una pantalla cuyo dispositivo está en la papelera pregunta si restaurarlo o llevarla a otro
- Vaciar y "Eliminar para siempre" confirman con recuento y espacio liberado, avisan de que no se puede deshacer y empiezan con el foco en Cancelar
- Lienzo de diseño: tableros G a L, confirmados por mykl el 2026-11-04

## Entrada, datos, operación y exportación

Entrada y preparación:

- Inicio: proyectos recientes, nuevo proyecto, abrir archivo, importar, y unirse a una escena como actor o como operador (con código, QR o pegado)
- Tipos de dispositivo: móvil, tableta, PC y monitor (2026-11-25; hasta entonces tele y PC eran "Monitor"). PC es un PC o portátil interactivo, con teclado y ratón, y la casilla "Pantalla táctil" que añade los eventos táctiles; monitor es salida sin interacción
- Añadir dispositivo (2026-11-25): resoluciones predefinidas por tipo (PC y monitor: 1920 × 1080, 2560 × 1440 y 1366 × 768, horizontal por defecto; ancho y alto siguen libres); "Empezar con" es un desplegable: "Mapa vacío" o copiar de cualquier dispositivo del proyecto; copiar lleva su flujo de cada escena donde esté (2026-11-26)
- Preparar el dispositivo (actor): elegir qué dispositivo de la escena es (2026-11-08); comprobaciones (instalada como app, pantalla completa, mantener encendida, encaje de pantalla, orientación fija, sonido, funciona sin conexión), comprobaciones del rodaje marcadas a mano (modo no molestar, notificaciones del sistema real, brillo automático desactivado; 2026-11-08), almacenamiento persistente (2026-11-08; sin probar en Android) y entrada a calibrar; para un monitor, la preparación de AI; termina en un botón "Entrar en simulación", que da el gesto de usuario que exigen la pantalla completa y el audio
- Preparar en PC (tablero N2, 2026-11-25): sin "Orientación fija"; "Instalada como app" opcional; "Sin apagado de pantalla ni salvapantallas" (en Windows) en lugar de depender del Wake Lock; "Bloqueo del puntero y del teclado" con "Probar", no disponible en Firefox; siguen pantalla completa, encaje de pantalla, sonido, almacenamiento persistente, calibración y funciona sin conexión
- Comprobaciones del rodaje a mano por tipo; en PC y monitor: No molestar de Windows, notificaciones de Windows silenciadas, actualizaciones de Windows en pausa, otras aplicaciones cerradas (2026-11-25)
- Ajustes (ampliado el 2026-11-05, tablero W): idioma de la interfaz (español, inglés o el del navegador; el del sistema emulado se fija en cada escena; 2026-11-25), tema, accesibilidad (tamaño de texto, reducir movimiento, alto contraste, foco visible, atajos), nombre del dispositivo, recuperar conexión si es posible, retraso máximo de los mensajes, permisos (cámara, pantalla completa, mantener encendida; en PC, bloqueos del puntero y del teclado, con su estado (2026-11-25); el de red local, fuera hasta que Chrome lo exija a WebRTC), previews ocultas pausadas o activas, fotogramas de las previews (30 o 60), almacenamiento con guardado automático, exportar todos los proyectos, recuperar el último guardado y vaciar caché, valores por defecto de exportar vídeo, restablecer ajustes y disposiciones, guía de uso, informar de un problema con archivo de diagnóstico, versión con buscar actualización, licencia GPL-3.0 con código fuente y licencias de terceros
- [dicho] Idiomas de la interfaz: español e inglés, textos separados del código; el contenido del proyecto no se traduce (confirmado 2026-11-05)
- [dicho] Edición: solo edita el dispositivo central; los demás dispositivos operan (confirmado 2026-11-05)
- Inicio incluye una escena de ejemplo ("Llamada de Marta") que se abre como copia, y un segundo ejemplo con un PC y un monitor hecho con "Escritorio oscuro" (2026-11-25)
- Un PC que se une como actor pasa a Preparar en PC (N2) (2026-11-25)
- Menú de proyecto sin "Versiones": lo cubren el guardado automático, "Recuperar el último guardado" y `project.json` legible en git (2026-11-08)

Datos y recursos:

- Biblioteca de medios: imágenes, vídeos, sonidos y fuentes, con filtros, búsqueda, importar, detalle, "se usa en" (con la escena de cada uso; 2026-11-25), reemplazar y eliminar; los medios sin usar se señalan; eliminar lleva a la papelera y, si el medio se usa, antes dice dónde y cuántas veces (2026-11-25)
- Variables y mensajes: variables con nombre, tipo (sí o no, número, texto, opción), valor inicial en cada toma, visible en el operador y dónde se usa; mensajes con nombre, origen, destino y dónde se envía; las variables del sistema (batería, cobertura, wifi) van marcadas "del sistema" (2026-11-25)
- Editor de componente del paquete de sistema: partes, estados (reposo, pulsado, descartado; los componentes que declaran PC añaden "encima", 2026-11-25) y enlace de cada parte a roles de color, forma y movimiento
- Paquete de sistema con licencia y autor; los roles que faltan en un paquete importado se cuentan solo para los tipos que declara, y esas piezas usan el componente del paquete incluido de ese tipo hasta que se definan: "Móvil oscuro" para móvil y tableta, "Escritorio oscuro" para PC y monitor (AG; 2026-11-25)

Operación y estados:

- Menú de paneles y layouts: paneles (Escenario, Mapa, Pantalla, Inspector, Línea de tiempo, Sistema, Operador, Tomas, Medios, Variables; Sistema y Tomas añadidos el 2026-11-08), previews por dispositivo y disposiciones guardadas (Escena, Edición, Operador), con guardar la actual y restablecer
- Operador en móvil y tableta: mismas funciones que en escritorio, con los dispositivos como fichas, controles grandes y el reloj fijo abajo
- Avisos y estados: dispositivo desconectado, enviado, central que no responde (esperar o tomar el control; mecanismo decidido el 2026-11-08, probado el 2026-12-02), versión desactualizada (enviar cambios), medio que no carga (reintentar o quitar) y escena sin dispositivos
- Avisos de red y versión (AW, 2026-11-25): "Esperando a que [operador] tome el control" junto a "Toma de control hecha"; versión incompatible con "Actualizar"; en PC, el aviso de pantalla del operador pide desactivar el apagado de pantalla y el salvapantallas en Windows

Exportación:

- Exportar vídeo limpio: toma, dispositivo, resolución, fotogramas por segundo (24, 30, 60), formato (H.264 MP4, VP9 WebM, AV1 WebM, ProRes MOV), audio (sin audio, AAC, Opus; con ProRes, sin audio o PCM, 2026-12-04), vista previa, progreso, tiempo estimado y descarga; el vídeo no lleva claqueta, modo tracking, temperatura de color ni brillo de calibración, y solo aparecen tomas con registro (2026-11-08); en PC lleva el cursor dibujado (2026-11-25). Si el navegador no deja guardar el vídeo, lo dice y propone una ventana normal: en una ventana privada el espacio es limitado y una toma larga en ProRes no llega al final (aprobado por mykl el 2026-12-04). Mientras exporta, mantiene la pantalla encendida (los fotogramas solo se dibujan con la pestaña visible; en un móvil, apagarse la pantalla la pausaba) (aprobado por mykl el 2026-12-04)
- Solo en Chrome, de escritorio o Android (HTML-in-Canvas; Android desde Chrome 158, abierto por mykl el 2026-12-04)
- Cada toma tiene notas de guion y continuidad, editables en el panel Tomas, que salen en la hoja de escena (2026-12-04)
- Las miniaturas de pantallas de la hoja de escena solo en Chrome, de escritorio o Android; en otros navegadores la casilla sale desactivada con su tooltip (2026-12-04)
- Lienzo de diseño: tableros N a W, confirmados por mykl el 2026-11-04; el tablero M es el inventario de pantallas
- Calibración del dispositivo y editor en móvil y tableta: diseñados el 2026-11-05 (ver la sección siguiente)

## Diseño añadido el 2026-11-05

Aceptados por mykl: AE, AJ y AL; el 2026-11-25, AD, AF, AG, AH, AI, AK y M1 a M6, con los cambios de `captura-2026-11-25.md`.

Surgió de cruzar este spec con los tableros del lienzo. mykl decidió que la calibración se diseña, que el editor y la app son responsive (escritorio, móvil y tableta) y que basta una pareja móvil-tableta por familia de vistas.

- AD: selector de eventos y acciones con las listas cerradas, parámetros de deslizar y condicional por variable
- AE: tomas (nombre, estado inicial, duración) y registro de entradas del actor con descarga y reproducción; el registro es la hipótesis de "Captura y exportación", aceptada por mykl el 2026-11-05. La duración no corta la toma: al pasarla se avisa al operador y la escena sigue hasta que la pare (2026-11-25)
- AF: añadir dispositivo (nombre, tipo, resolución, paquete de sistema, empezar vacío o copiando)
- AG: importar y exportar paquetes de sistema como ZIP, con aviso de roles que faltan
- AH: ajustes de simulación por dispositivo: esquina y duración del gesto oculto (revisado 2026-11-08), arranque sin operador, respuesta a un toque sin definir, escritura guionizada (una letra o una palabra por tecla) y teclado emulado; el estado inicial vive solo en la toma (AE)
- AI: pantallas de salida (tipo "Monitor"): sin interacción del actor, controladas en remoto, un PC puede llevar varias; solo reciben los eventos orden remota, tiempo de escena, tiempo en pantalla, mensaje recibido, variable cambia, pantalla mostrada y fin de vídeo o audio. Dicho por mykl el 2026-11-05: monitores y teles se controlan en remoto y se mandan por HDMI, VGA u otra salida; el tipo se llama "Monitor"; la app no elige monitor, cada dispositivo es una ventana aparte que se arrastra al monitor extendido y se pone en pantalla completa. Diseño aceptado el 2026-11-25; ventana por monitor sin probar
- AJ: tema claro del editor, aceptado por mykl el 2026-11-05; acento ajustado a #8c5dd7 el 2026-11-08 (ver Marca)
- AK: calibración del dispositivo: fotogramas reales, parpadeo con cámara, corrección de la imagen y perfil por dispositivo guardado en el proyecto; se abre desde Preparar y desde el operador
- AK (2026-11-25): el perfil guarda la pantalla en la que se hizo (tipo, resolución, frecuencia medida) y "Aplicar a otro dispositivo" avisa si no coincide; "Corrección de la imagen" corrige la imagen que pinta simulacrum, no el brillo ni el color del aparato, que se fijan a mano; en PC y monitor la frecuencia añade 144 y 165 Hz, y con varios monitores cada ventana de salida se calibra por separado
- AL: atajos de teclado, historial de cambios y accesibilidad del editor; atajos por defecto aceptados por mykl el 2026-11-05
- M1 a M6: móvil 390 × 844 y tableta 1024 × 768 para editor (mapa y pantalla), línea de tiempo, sistema, medios y variables, tracking y envío, e inicio y ajustes

## Diseño añadido el 2026-11-08

Tableros nuevos del lienzo que dibujan las decisiones y mejoras del 2026-11-08; revisados y aceptados por mykl el 2026-11-25, con los cambios de `captura-2026-11-25.md`.

- AM: hora de la ficción en el inspector de la escena (fija o avanza desde, fecha, batería, cobertura, Wi-Fi; el reinicio de toma del operador la vuelve a la hora de inicio; "Reiniciar toma" en un dispositivo sigue el reloj de escena en marcha, 2026-11-25)
- AN: elemento Conversación con su lista de mensajes (quién, texto, cuándo llega, "escribiendo…", leído) y la vista en el móvil
- AO: reanudar tras un cierre: qué se guarda, cómo vuelve y el aviso al operador
- AP: claqueta visual: activación antes del 00:00, duración, posición, dispositivos y contenido del código
- AQ: idioma y dirección del sistema emulado, fuentes por escritura; ejemplos en árabe y japonés
- AR: hoja de escena en PDF con dispositivos, señales de tiempo, variables y tomas
- AS: comprobaciones del rodaje en Preparar y batería real en el operador
- AT: selector de escenas del proyecto, lo compartido y "Nueva escena" copiando flujos
- AU: reglas en el mapa (flechas e insignias) y en el inspector de pantalla y de dispositivo
- AV: red con central, conexiones directas operador–actor y entre operadores, orden de sucesión y toma de control
- AW: avisos de red y versión: central sin cámara, versión de la app distinta, mensaje descartado, reemparejar, toma de control hecha y cambios guardados como copia
- E: batería real en la lista de dispositivos; U: avisos de proyecto de una versión posterior y de proyecto actualizado al abrir
- AX: asignar dispositivo al unirse, también sin operador, y sustituir un móvil roto
- AY: encaje en la pantalla real: coordenadas del perfil, bandas negras, zonas seguras y orientación
- AZ: marcadores de Texto y visibilidad según variable
- BA: qué se conserva al volver a una pantalla, desplazamiento y transición de "Ir a pantalla"
- BB: escena activa y escenas enviadas, envío bloqueado con el reloj en marcha y flujo de un solo aparato sin operador
- AW: añade los avisos "los dispositivos no se ven" y "esta pantalla puede apagarse"; T: qué lleva el vídeo limpio

## Diseño añadido el 2026-11-25

- Revisión de todos los tableros pendientes; reabiertos N e I por el tipo PC
- N2: Preparar el dispositivo en PC
- BC: papelera del proyecto
- M: inventario al día; todas las pantallas diseñadas

## Flujo para quien llega (2026-12-28)

Decidido por mykl el 2026-12-28 tras recorrer el ejemplo en Pages; detalle y origen en `captura-2026-12-28.md`.

- Vocabulario: "código para el dispositivo" y "código del dispositivo" en el central, "código del central" en quien se une, en vez de oferta y respuesta; "sin conectar · se simula en el editor" en vez de "sigue su flujo"; "escena activa" se mantiene, explicada donde aparece
- Sin dispositivos conectados, el panel Operator trabaja con la escena abierta, marcado "Ensayo en el editor"; activar se pide cuando hay dispositivos reales. Tras recargar sigue sin haber escena activa (2026-12-02)
- Selector de disposición siempre a la vista en la barra superior; la disposición C sigue siendo la base
- Registro de entradas apagado en el ejemplo; el aviso del Timeline dice para qué sirve el intento y dónde se apaga
- El ejemplo trae un intento grabado
- Campo opcional "para qué sirve" en variables y órdenes, que el panel Operator muestra; sin subir la versión del formato; fuera de la huella del registro, como el nombre
- Sin envío automático: "Enviar" en la fila de cada dispositivo y "Enviar a todos" en el mismo sitio
- Cada control desactivado dice por qué con texto visible y ofrece la salida si la hay
- Inicio: una frase de qué es la app; en móvil y tableta, primero unirse; en PC, primero proyectos y ejemplo. Unirse: elegir papel (actor u operador, con una línea cada uno) y un único "Unirse". La tarjeta del ejemplo dice de qué va y qué dispositivos usa. "Reproducir en este aparato" a la vista en cada tarjeta. Miniaturas no interactivas
- El editor se dibuja al momento y los medios del ejemplo se copian mientras tanto, con el progreso a la vista
- Con el reloj en marcha, el pie de cada vista previa dice qué espera; solo en el editor
- Notas de la toma en lectura junto al selector de toma y arriba del panel Operator
- Panel Operator: arriba lo de toda la escena (escena, notas, variables); debajo los dispositivos y el detalle; filas con el estado en palabras
- Un solo diálogo "Dispositivos": escena para los dispositivos y activarla, pasos numerados para emparejar con el siguiente paso tras conectar, y una fila por dispositivo con su estado y el siguiente paso como botón. Sustituye a "Emparejar dispositivos" y "Enviar a dispositivos"
- Actor: esperando la escena; escena recibida, esperando que la activen; listo para entrar
- El aviso de Activar separa los no conectados (se simulan en el editor) de los conectados sin la escena (Enviar ahora)
- "abierta · sin activar" en el menú de escenas
- Demo del ejemplo (aprobada por mykl el mismo día): "Ver la demo", botón principal de la tarjeta del ejemplo, copia el ejemplo con sus medios y abre el editor en la disposición Operator reproduciendo solo el intento grabado. Un aviso arriba dice qué es; al acabar ofrece "Ver otra vez" y "Ensayar", que lo deja en 00:00 para probarlo a mano. Cualquier otra cosa que vuelva a montar las vistas previas (Reiniciar, saltar, Iniciar desde 00:00) cierra la demo. El ejemplo sigue siendo interactivo: no se automatiza con señales de tiempo, para que siga enseñando que el flujo responde al actor y al operador

## Marca

- Logo: el visor, con cuatro esquinas de encuadre y un punto central; nombre "simulacrum" en minúsculas
- Acento: orquídea #b183f0; texto sobre el acento #100d1a
- Contraste: acento sobre el fondo #101216 6,6:1; texto oscuro sobre el acento 6,7:1
- [dicho] Acento del tema claro: #8c5dd7 (2026-11-08; antes #8e5fd8): texto blanco sobre el acento 4,5:1, acento sobre #eef1f7 4,0:1 (3,98, calculado); sirve para bordes, selección y botones, no para texto; los enlaces van en el tono del texto
- [dicho] Sobre fondo claro el logo mantiene su tarjeta oscura (tablero AJ)

## Arquitectura

Esquema del tablero Y del lienzo, en cinco capas; cada capa usa la de debajo. Aceptado por mykl el 2026-11-25.

- Modos de una sola PWA: editor, operador, actor y exportación
- Interfaz: Preact, dockview-core y React Flow en el editor; Preact y paneles del dock en el operador; runtime DOM con las pantallas del paquete de sistema en el actor; HTML-in-Canvas, Mediabunny y ffmpeg.wasm para el vídeo limpio
- Núcleo sin interfaz: modelo de datos, motor de flujo, reloj de escena, variables y mensajes; también escenas, hora de la ficción, registro de entradas, y `formatVersion` con migraciones (2026-11-25)
- [dicho] El núcleo no depende de los servicios del navegador: define puertos (reloj, almacenamiento, transporte de mensajes, salida de medios) y las implementaciones con IndexedDB, OPFS, WebRTC o AudioContext se le inyectan desde fuera (2026-11-25)
- Servicios del navegador: almacenamiento (archivo .simulacrum), red (WebRTC con señalización manual), PWA (service worker, Wake Lock, pantalla completa) y audio y vídeo
- Pila y alojamiento: Vite, Preact, GitHub Pages, Playwright en Firefox y Chrome, licencia GPL-3.0
- [dicho] @preact/signals; IndexedDB para el modelo y OPFS para los medios grandes; Vitest; monorepo pnpm con `packages/core/`, y editor y runtime como paquetes aparte (confirmado 2026-11-05)
- Tablero Y actualizado con esas decisiones el 2026-11-08
- [dicho] "Audio y vídeo" queda como bloque de los servicios del navegador (2026-11-08)

## Imagen en cámara

- El parpadeo puede ocurrir y se tiene en cuenta al rodar; enfoque modesto
- Ajuste de temperatura de color
- Modo tracking: puede ser una imagen, responsive y configurable por el supervisor de efectos visuales
- [dicho] Calibración del dispositivo: se diseña (2026-11-05); diseño en el tablero AK, aceptado el 2026-11-25 (patrón de parpadeo, fps reales, corrección de la imagen, perfil por dispositivo)
- [dicho] Una sola escala de temperatura, 2700–7500 K, con 6500 K como neutra; la temperatura del operador es una orden en directo sobre la del perfil (2026-12-03)
- [dicho] Una calibración hecha sin central se guarda en el aparato y se envía al volver a emparejar (2026-12-03)
- [verificado] Las capas de rodaje (tracking, temperatura, brillo de calibración) van aparte del brillo de la ficción, para que el vídeo limpio las quite (2026-12-03)

## Captura y exportación

- La captura es importante; puede hacerla el sistema real del dispositivo
- Tras la toma se puede descargar lo que ha hecho
- [dicho] Registrar las entradas y reproducirlas de forma determinista para exportar vídeo limpio (aceptado con el tablero AE, 2026-11-05)
- [dicho] Exportación de vídeo limpio con A (DOM + HTML-in-Canvas) en Chrome de escritorio; B (canvas propio) como alternativa (confirmado 2026-11-04)
- [dicho] Mediabunny para H.264 y VP8/WebCodecs; ffmpeg.wasm para ProRes y audio (confirmado 2026-11-04)
- [dicho] H.265 descartado; VP9 y AV1 por WebCodecs (2026-11-05)
- [dicho] Claqueta visual: al pulsar Iniciar, antes del 00:00, el dispositivo muestra un código con toma y dispositivo durante 0,25 s, 0,5 s o 1 s; el reloj arranca al terminar, y eso sincroniza en postproducción el registro de entradas y el vídeo limpio con lo grabado (2026-11-08)
- [dicho] Claqueta (2026-11-25): el 00:00 es común; todos los dispositivos esperan la duración de la claqueta, la dibujan solo los elegidos y los demás muestran su pantalla de reposo; activada sin dispositivos, se avisa sin bloquear
- [dicho] Claqueta (2026-11-25): en modo Esquina, el resto de la pantalla muestra la primera pantalla del flujo quieta; el tamaño del código es ajustable, con un mínimo legible; en PC se muestra con el cursor dibujado oculto mientras dura
- [dicho] Hoja de escena imprimible: un PDF por escena con flujo, señales de tiempo, variables y qué hace cada toma (2026-11-08)
- [dicho] Hoja de escena (2026-11-25): la tabla de dispositivos añade idioma y región de la ficción y pantalla de reposo; las variables del sistema se marcan "del sistema"; "Todas" genera un solo PDF con cada escena en página nueva; el PDF va etiquetado, con texto real y tablas marcadas, legible con lector de pantalla

Resultados de pruebas:

| Medida | Resultado |
|---|---|
| A, 720×1560, 120 fotogramas | 18,6 ms/fotograma, SSIM 0,998, determinista en 3 ejecuciones |
| B | 10 ms/fotograma, SSIM 0,95, funciona en Firefox |
| Titulus con html-to-image | ~220 ms/fotograma |
| ffmpeg.wasm H.264 | 7,7 s, SSIM 0,9994 |
| ffmpeg.wasm ProRes HQ | 23,5 s, 12,5 MB para 2 s |
| ffmpeg.wasm VP8 | 3,5 s |
| ffmpeg.wasm AAC, Opus, MP3, FLAC | Bien |
| ffmpeg.wasm VP9 | Se cae; la instancia queda inservible |
| ffmpeg.wasm H.265 | No termina en 8 min |
| ffmpeg.wasm AV1 | Sin codificador |

WebCodecs con Mediabunny en Chrome 156 (720×1560, 120 fotogramas a 60 fps, dibujo de canvas sencillo):

| Códec | Tiempo | Tamaño | SSIM fotograma 30 |
|---|---|---|---|
| avc (MP4) | 1,6 s | 95 KB | 0,995 |
| vp8 (WebM) | 1,5 s | 630 KB | 0,994 |
| vp9 (WebM) | 1,0 s | 72,5 KB | 0,993 |
| av1 (WebM) | 0,9 s | 83,7 KB | 0,994 |
| hevc | No se puede codificar | | |

- Para HEVC, `canEncodeVideo` de Mediabunny dice que sí, pero `VideoEncoder.isConfigSupported` da false y la codificación lanza un error de configuración no soportada
- `chrome://gpu` informa Canvas, composición y rasterización con aceleración por hardware sobre Intel HD Graphics 530 (ANGLE D3D11) con el lanzamiento por defecto de Chrome headless; todas las pruebas del PC se hicieron con él

Contenido exportable con A (SSIM frente al DOM):

| Contenido | SSIM |
|---|---|
| Vídeo con seek, fuentes con `@font-face`, SVG, `backdrop-filter`, sombras, 3D, emoji, blend | 0,996 o más |
| `<canvas>` anidado | 0,63: no se pinta |
| Canvas convertido a `<img>` antes de exportar | 1,0; 0,999999 con `clip-path` |
| iframe del mismo origen, `src` y `srcdoc` | 0,998 y 0,9976 |
| `<video>` sin seek, primer fotograma y pausado tras reproducir | 0,99996 y 0,9999 |
| Transición CSS congelada con Web Animations API | 0,9994 |
| Animación WAAPI congelada | 1,0 |
| iframe del mismo origen con un canvas dentro | 1,0 |
| `<video>` en reproducción durante la captura | 0,9997 |
| iframe de otro origen | 0,438: no se pinta, caja negra |
| Imagen de otro origen sin CORS | 0,832: la caja entera no se pinta |
| Imagen de otro origen con `crossorigin="anonymous"` y CORS | 1,0 |
| Vídeo de otro origen sin CORS | 0,882: caja pintada con el vídeo vacío |

Condiciones:

- De los casos de otros orígenes probados (iframe, imagen, vídeo), solo la imagen con CORS se pinta
- El canvas se convierte a la resolución de la página, no a la de exportación
- `id` únicos por documento para SVG; servidor con `Range` para el seek de vídeo
- HTML-in-Canvas solo en Chrome (estable en 157), con posibles diferencias de píxel

## Descarga en dispositivo

- Una descarga con `<a download>` se guarda en `/sdcard/Download/` sin confirmación (Chrome de Android)

## Audio

- `AudioContext` base 5,33 ms; `outputLatency` solo informa con el contexto en marcha (32 ms)
- Un segundo contexto sin gesto arranca

## Dependencias y licencias

- Mediabunny: MPL-2.0
- Módulos de Mediabunny 1.65.1: `@mediabunny/aac-encoder` y `@mediabunny/flac-encoder`, MPL-2.0; `@mediabunny/prores`, MPL-2.0 con la dependencia turbores 1.2.4 (MPL-2.0), solo decodifica
- El AAC de `@mediabunny/aac-encoder` lleva el codificador AAC de FFmpeg (LGPL v2.1 o posterior, sin GPL, versión 3 ni nonfree, según su README); el FLAC lleva libFLAC (BSD de Xiph)
- Remotion: descartado; licencia propia no OSI, de pago para empresas de más de 3 empleados
- [dicho] Licencia del proyecto: GPL-3.0 (decidida por mykl el 2026-11-04); variante GPL-3.0-or-later (2026-11-25)

Licencias de las dependencias, leídas en `node_modules` el 2026-11-04:

| Paquete | Licencia declarada |
|---|---|
| preact 11.1.1 | MIT |
| @xyflow/react 12.12.1 y sus dependencias (@xyflow/system 0.0.84, classcat 5.0.5, zustand 4.5.7) | MIT |
| @ffmpeg/ffmpeg 0.12.15, @ffmpeg/util 0.12.2 | MIT |
| mediabunny 1.65.1 | MPL-2.0 |
| @ffmpeg/core 0.12.10 | GPL-2.0-or-later (sustituido el 2026-12-04 por un núcleo propio, LGPL-2.1-or-later) |

Licencias de las dependencias del núcleo, leídas con `pnpm view` el 2026-11-25:

| Paquete | Licencia declarada |
|---|---|
| valibot 1.5.0 | MIT |
| typescript 7.0.2 (desarrollo) | Apache-2.0 |
| vitest 5.1.0 (desarrollo) | MIT |

Bloque 13, leídas en `node_modules` y en los archivos de licencia el 2026-12-02:

| Paquete | Licencia declarada |
|---|---|
| harfbuzzjs 1.6.4 (app, recorte de fuentes) | MIT |
| Inter, Noto Sans Arabic, Hebrew, JP, SC y KR, Noto Color Emoji COLRv1 (fuentes de los paquetes, en `public/fonts`) | OFL-1.1 |

- Mediabunny: el LICENSE incluye el Exhibit B solo como texto estándar de la MPL-2.0; ningún archivo de código lo aplica como aviso de incompatibilidad. La sección 3.3 de la MPL-2.0 permite distribuir el código cubierto bajo una Secondary License (GPL 2.0, LGPL 2.1, AGPL 3.0 o posteriores) dentro de una obra mayor
- Núcleo de ffmpeg.wasm: configuración de compilación con `--enable-gpl`, `--enable-libx264`, `--enable-libx265`, `--enable-libvpx`, `--enable-libmp3lame`, `--enable-libopus`, `--enable-libvorbis`, `--enable-libtheora`, `--enable-libwebp`, `--enable-libass`, `--enable-libzimg`; sin `--enable-nonfree` ni `--enable-version3`

Bibliotecas del núcleo de ffmpeg.wasm, leídas en sus repositorios y páginas oficiales:

| Biblioteca | Licencia |
|---|---|
| x264, x265 | GPL-2.0 o posterior (cabeceras de `x264.h` y `x265.h`) |
| libvpx, libopus, libvorbis, libtheora, libwebp | BSD de 3 cláusulas |
| libass | ISC |
| zimg | WTFPL v2 |
| libfribidi | LGPL 2.1 |
| libmp3lame | LGPL; la página no da versión y dice que la decodificación va bajo GPL |
| FreeType | Doble licencia FTL o GPLv2; freetype.org dice que la FTL es compatible con GPLv3 y no con GPLv2 |

- La configuración del núcleo incluye también `--enable-libfreetype`, `--enable-libfribidi` y `--enable-zlib`
- GPL-3.0 §6 (gnu.org): quien distribuye código objeto debe dar el código fuente correspondiente por una de las vías a a e; la d es ofrecerlo desde el mismo lugar de descarga
- [dicho] Se cumple por la vía d: el código fuente del núcleo de ffmpeg.wasm se sirve junto al `.wasm` (2026-11-05)
- [dicho] Núcleo propio en lugar de `@ffmpeg/core` (aprobado por mykl el 2026-12-04): FFmpeg 5.1.4 solo con lo que usa ProRes (`rawvideo` de entrada y salida, `scale`, `setparams`, `prores_ks`, protocolo de archivo), sin `--enable-gpl` ni bibliotecas externas, con las piezas de enlace de ffmpeg.wasm del commit `71aa99d` (del que salió `@ffmpeg/core` 0.12.10; la etiqueta `v0.12.10` apunta a otro commit) y Emscripten 3.1.40. Queda LGPL-2.1-or-later, de 31 MB a 1,6 MB. Receta, tar de FFmpeg y piezas en `packages/app/build/ffmpeg/`; se compila con Docker (`docker buildx build -o dist .`). Las bibliotecas de la tabla de arriba ya no entran
- [dicho] La build sirve en `ffmpeg/source/` todo lo necesario para rehacerlo, con un índice en `ffmpeg/SOURCE.txt`; "Licencias de terceros" lleva FFmpeg (LGPL, con dónde está el fuente), las piezas de ffmpeg.wasm (MIT), Emscripten (MIT) y musl (MIT) (2026-12-04)
- [verificado] Los fotogramas de `prores_ks` llevan las etiquetas de color del propio fotograma, no las opciones `-color_*`: salían sin especificar aunque el MOV dijera BT.709. Ahora se etiquetan con `setparams` y `export.e2e` lee la cabecera (`apl0`, 4:2:2, BT.709) (2026-12-04)

## Requisitos técnicos verificados

- Service Worker, Wake Lock, getUserMedia, Web Share, Clipboard y WebCodecs exigen contexto seguro
- Wake Lock desde Chrome Android 84 y Firefox 126
- VideoEncoder desde Chrome 94, Firefox 130 (no en Firefox Android) y Safari 16.4
- `Animation.currentTime` escribible en pausa; Firefox redondea el tiempo a 0,02 ms (16,7 ms con protección contra huellas)
- compositio demuestra en GitHub Pages: PWA, service worker con COOP/COEP, caché sin conexión y Wake Lock en Firefox 158 de Android

## Pendientes

- [PENDIENTE: permiso de red local con WebRTC y WebSocket en versiones de Chrome posteriores a la 156; no se probó Allow en Android. La parte de `fetch` en el PC, repetida en Chrome 159 el 2026-12-23, se comporta como en la 156]
- [PENDIENTE: QR con cámara real en Firefox Android]
- [PENDIENTE: latencia real de audio con sonido]
- [PENDIENTE: salida accidental con gestos laterales en Chrome; recuperación del Wake Lock tras ocultar la página]
- [PENDIENTE: Firefox Android: instalar como PWA, gesto oculto con el dedo de verdad, entrada a pantalla completa sin toque previo]
- [PENDIENTE: sincronía física con cámara]
- A repetida en Chrome 159 estable sin bandera (2026-12-23, `spikes/tests/render.mjs`, `spikes/results/render.json`): `drawElementImage` existe y el vídeo de A sale igual que con la bandera (73 251 bytes en los dos)
- [PENDIENTE: React Flow: arrastrar y conectar desde los manejadores de los nodos de evento; medir en tableta]
- Licencia del núcleo de ffmpeg.wasm: resuelta el 2026-12-04 con un núcleo propio solo LGPL (ver "Dependencias y licencias")

Revisión del 2026-11-08: los ocho huecos del modelo y las incoherencias quedaron decididos (`captura-2026-11-08.md`). Sigue abierto:

- [PENDIENTE: probar si un corte breve de wifi se recupera solo y la conexión sin QR entre ventanas del mismo navegador]
- [PENDIENTE: probar la exportación de una toma larga; extrapolado de la prueba de 2 s, 2 min en ProRes serían unos 23 min y unos 750 MB; si falla, ProRes queda limitado por duración]
- [PENDIENTE: probar el almacenamiento persistente en Android y comprobar la licencia de la fuente de emojis]
- [PENDIENTE: probar el bloqueo de orientación y las zonas seguras en Chrome y Firefox de Android]
- [PENDIENTE: probar la detección de wifi con clientes aislados y cuántos dispositivos aguanta la red de conexiones directas]
- [PENDIENTE: probar el Wake Lock en central y operadores en un móvil o tableta; en el PC, el central lo pide mientras hay enlaces y el operador al seguir la escena (`pair.e2e wakelock`, 2026-12-22)]

Revisión del 2026-11-25 (`captura-2026-11-25.md`). Sigue abierto:

- [PENDIENTE: PC interactivo: Pointer Lock con cursor dibujado por el runtime, aplazado por mykl el 2026-12-23 hasta probar con pantalla extendida (con una pantalla el puntero no sale de la pantalla completa); Keyboard Lock probado (ver arriba); ver qué ofrece Firefox]
- [PENDIENTE: escritura guionizada con un IME real activo (japonés, chino); desde el 2026-12-22 una pulsación que el navegador da como `Process` cuenta como la tecla física, probado por CDP]
- [PENDIENTE: conectar pantallas con dos toques (manejador y destino) en el editor táctil, junto a la prueba de React Flow]
- [PENDIENTE: comprobar que Firefox no tiene la API de batería]

Bloque 12, red y operador (`captura-2026-12-02.md`, decisiones aceptadas por mykl el 2026-12-02): probados en el PC y con el Xiaomi la señalización por el central, la toma de control, "Reemparejar", el QR con cámara real en Chrome de Android y la API de batería en Chrome de Android.
