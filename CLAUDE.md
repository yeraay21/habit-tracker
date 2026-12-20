# CLAUDE.md — Tracker (PWA de hábitos y tareas)

## Contexto del usuario
- Estudiante de 4º de Ingeniería Informática (UPF), haciendo el TFG (visión por computador con YOLO-Pose). Horario de clases no fijo.
- Problema: olvida tareas, se distrae con el móvil o YouTube y las hace tarde. Quiere ver de un vistazo qué toca hoy y marcarlo.
- Usa Google Calendar a diario. Cada noche se crean automáticamente los bloques del día siguiente con prefijo **`[Plan]`**, y sus avisos sí le funcionan.
- Hábitos: gimnasio 5 días/semana (sáb y dom por la mañana + 3 tardes) con rotación pecho/tríceps/hombro → espalda/bíceps → pierna → espalda/pecho → brazos. Registra los pesos en otra PWA suya ("Diario de Hierro"). Inglés diario (~15 min de speaking + ~10 min de ejercicios, objetivo B2→C1). Al menos 2 CVs al día. Ganar masa muscular (se pesa de vez en cuando).
- Móvil: Android (Realme 7 Pro, Chrome). En el gimnasio no suele tener datos.
- Idioma: **español** (interfaz, comentarios y documentación).

## Restricciones (no negociables)
- Sin servicios de pago. Alojada en GitHub Pages. Sin backend para los datos: la única pieza de servidor es el Worker gratuito de avisos (`push/`), opcional, que el usuario pidió el 15-nov-2026 para tener notificaciones propias.
- **Solo escribir en el calendario "Tracker"**: nunca modificar ni borrar eventos de otros calendarios.
- Rápida de abrir y cómoda con una mano. Código sencillo, sin framework ni build: el usuario lo irá ampliando.

## Decisiones tomadas
| Tema | Decisión | Por qué |
|---|---|---|
| Stack | HTML + CSS + JS (módulos ES), sin npm ni bundler | Cero mantenimiento, abre rápido, se sube tal cual a Pages |
| Login | **Opción B**: flujo *authorization code* con GIS `initCodeClient` (popup) y redirección clásica como alternativa. Canje del código en el navegador con `client_secret` → refresh token | El usuario no quiere iniciar sesión cada vez. Lo eligió él frente a la opción A (solo access token, un toque por hora) |
| Secret | Lo pega el usuario en Ajustes y se guarda en localStorage. **Nunca en el repo** | El repo es público |
| Estado de la app en Google Cloud | "En producción" sin verificar | En "Prueba" el refresh token caduca a los 7 días |
| Scopes | `calendar.app.created` (escribir solo en calendarios creados por la app), `calendar.events.readonly`, `calendar.calendarlist.readonly` | Google impone la restricción "solo Tracker" por permisos |
| Persistencia local | localStorage (JSON) vía `js/store.js` | Pocos datos; más simple que IndexedDB |
| Conflictos | Gana el último cambio | Un solo usuario, casi siempre un solo dispositivo |
| Notificaciones | Avisos `popup` de los propios eventos de Google Calendar | Llegan con la app cerrada sin necesidad de push propio |
| Revisión nocturna | Evento recurrente diario "🌙 Revisión del día" (22:00 por defecto) en Tracker. La app reescribe el título de la ocurrencia de hoy: "🌙 Quedan N: …" | Única forma de tener un aviso nocturno con contenido sin backend |
| Pendientes sin fecha | Evento de día completo en Tracker con `kind='todo'`, `prio` y `open='1'`. Se descargan con una consulta aparte (`privateExtendedProperty=open=1`, sin `timeMin`) y no caducan de la caché | No tienen fecha: no pueden depender de la ventana de sync |
| Avisos por prioridad | Un evento repetido por prioridad (`kind='nag'`, "🔴 3 urgentes: …") con hasta 5 avisos `popup` al día; la app lo crea, retitula o borra según las pendientes abiertas (`updateNags` en `sync.js`). Frecuencias en `NAG_PRESETS` (`model.js`) y elegibles en Ajustes (`settings.nag`) | Sin backend no hay push propio; la lista solo cambia desde la app, así que el título del maestro siempre está al día aunque no se abra |
| Resumen diario de tareas sin hora | Un evento suelto por día (`kind='digest'`, "📌 2 sin hacer: …") para hoy y los 6 días siguientes, con varios avisos; el de hoy incluye las atrasadas (`updateDigests` en `sync.js`, frecuencia en `settings.nag.digest`) | Las tareas sin hora no tenían ningún aviso hasta la revisión nocturna. Se escriben por adelantado para que avisen aunque no se abra la app |
| Notificaciones propias (push) | Opcionales. Un Cloudflare Worker gratuito (`push/worker.js`, KV + cron cada minuto) envía por Web Push el **plan** que le sube la app (`js/pushplan.js`): avisos con `first`/`every`/`until`. El Worker no sabe nada de Google ni de tareas; toda la lógica está en la app | El usuario quiere avisos personalizables que insistan hasta hacer la tarea, y los de Calendar no lo permiten. Sin servidor no hay push con la app cerrada |
| Autenticación del Worker | La app genera una clave; el Worker se queda con la primera que recibe (guarda su hash). Las claves VAPID se generan solas en el Worker. El botón "Posponer" usa un token aparte que viaja en cada notificación | Cero configuración manual de secretos; el repo es público |
| Botón "Hecha" de la notificación | Abre la app con `#hecha=<clave>` y la app marca el elemento | El service worker no puede leer localStorage (tokens), así que no puede escribir en Google |
| Avisos de Calendar con el push activo | Se mantienen por defecto (`settings.push.keepCal`); al desmarcarlo se borran los `nag` y `digest` | Respaldo hasta comprobar en el móvil real que el push llega |
| Eventos externos marcados | La marca de "hecho" en eventos de otros calendarios (p. ej. `[Plan]`) se guarda **solo en local** (`localDone`) | No podemos escribir fuera de Tracker |
| Notas | Pestaña "Notas" con carpetas planas (nombre, emoji, color, orden), notas con título, color y fijadas. **Primero en el móvil** (`localStorage` `notes`), no en Calendar. Pedidas por el usuario el 20-dic-2026 para unificar todo en una app | Funcionan sin conexión y abren al instante; Calendar no sirve para texto largo |
| Copia de las notas | Opcional: un único JSON (`tracker-notes.json`) en la carpeta oculta `appDataFolder` de Google Drive (permiso `drive.appdata`, solo ve sus propios archivos). Fusión por elemento: gana el `updated` más reciente; los borrados dejan una marca (`deleted`, 120 días) para propagarse | No perder notas al cambiar de móvil o borrar datos. Sin backend. Conflicto en la misma nota editada en dos sitios a la vez: gana la última edición entera |
| Formato de las notas | Texto con un Markdown mínimo (`- [ ]`, `- `, `1. `, `## `, `> `, `---`, `**negrita**`, enlaces). Se edita en un `textarea` y se lee renderizado con `h()` (nunca HTML) | Escribir rápido con el teclado del móvil y marcar casillas con un toque |
| Diseño | Tema oscuro "cuaderno nocturno": fondo tinta cálida, acento lima `#d4ff3a`, fuentes Bricolage Grotesque + IBM Plex Mono | Uso frecuente de noche; el lima marca solo lo importante |

## Arquitectura
```
index.html            shell: <main id="view">, barra inferior, botón +
sw.js                 service worker (stale-while-revalidate; en localhost, primero la red)
config.js             CLIENT_ID (público), zona horaria, ventana de sync, hora de revisión
js/app.js             arranque, rutas por hash (#hoy #pendientes #notas #nota=<id> #cal #ajustes #nueva #nueva-nota), repintado
js/auth.js            OAuth: signIn (popup GIS o redirección), canje, refresh, signOut
js/gcal.js            REST Calendar v3; las funciones de escritura SOLO usan trackerCalId
js/sync.js            caché server + cola outbox + vista combinada; flush, pull, revisión nocturna
js/model.js           evento ↔ tarea/hábito, recurrencia, itemsForDay, pickNext, parches
js/pushplan.js        plan de avisos push (función pura): qué notificar, cuándo y con qué insistencia
js/push.js            activar/desactivar el push, subir el plan al Worker, cerrar avisos ya resueltos
js/notes.js           notas y carpetas (localStorage), preferencias, fusión y sincronización con Drive
js/drive.js           REST Drive v3 mínimo: buscar, leer, crear y actualizar un archivo en appDataFolder
js/backup.js          exportar/importar JSON (incluye las notas)
js/mock.js            Google Calendar y Drive falsos para ?demo=1 (también prohíbe escribir fuera de Tracker)
js/store.js, dates.js utilidades
js/ui/*.js            today, todos (pendientes sin fecha), notes (lista, carpetas y hojas), note (editor), calendar, editor, settings, items (filas/fichas), actions (tocar/mantener), dom (h(), sheet, toast con "Deshacer")
tools/dev-server.mjs  servidor estático local (node, sin dependencias)
tools/push-local.mjs  el Worker de avisos en local (KV en memoria), para probar sin Cloudflare
push/worker.js        Cloudflare Worker: API para la app, cifrado Web Push + VAPID, cron que envía lo que toca
push/wrangler.toml    configuración del Worker (cron y KV)
```

### Flujo de datos
- `server` (copia de Google) + `outbox` (cambios pendientes) → `getView()` = server con la cola aplicada encima. **La interfaz solo lee `getView()` y solo escribe con `sync.create/patch/remove/patchOccurrence`.**
- `push()` fusiona varios toques seguidos sobre lo mismo en un solo PATCH, y mete los cambios de algo aún no creado dentro de su propio `create`.
- `sync()`: si hace falta crea el calendario Tracker → envía la cola en orden → descarga la ventana (de -7 a +35 días) de los calendarios visibles con `singleEvents=true`, y los maestros de los hábitos con `singleEvents=false` y `privateExtendedProperty=trk=1` → `ensureReview()` → vuelve a enviar la cola.
- Ids provisionales `tmp…`: al crear en Google se remapean en la cola (`remap`). Las ocurrencias de hábitos creados sin conexión se expanden en local (`expandHabit`, ids `…_L20261107`, `_local`). Los cambios sobre ellas llevan `resolve: true` y, al enviarse, buscan la ocurrencia real con `events.instances`.
- Claves de la caché: `"<alias>|<eventId>"`, donde el alias de Tracker es siempre `tracker` (no depende del id real).
- Disparadores de sync: al abrir, `online`, volver a la app (si pasó más de 1 min), cada 5 min con la app visible, y ~0,7 s después de cada cambio local.

### Notificaciones push
- `push.schedule()` se dispara con cada cambio de `sync`; `buildPlan` genera los avisos de hoy y los 6 días siguientes y se suben con `PUT /plan` solo si cambian (huella en `pushLast`).
- Aviso: `{ id, t, b, tag, key?, url, first, every (min, 0 = una vez), until, q (respeta silencio), st (reaparece), si (sin sonido), sn (min de posponer) }`. Ids: `todo:<prio>`, `day:<fecha>`, `hab:<fecha>`, `pre:|now:|late:<clave>`, `own:<clave>`.
- Los grupos con un solo elemento llevan `key` (botón "Hecha"). `born` (localStorage `pushBorn`) evita que un aviso recién creado salte al instante: el primero llega una insistencia después.
- El resumen de cada día incluye lo que seguiría sin hacer de días anteriores y cede el relevo al del día siguiente (`until`), para que siga insistiendo aunque no se abra la app.
- KV del Worker: `auth`, `vapid`, `subs`, `plan` (escribe la app), `mute` (escribe "Posponer"), `sent` (escribe el cron). Cada clave tiene un solo escritor porque KV es de consistencia eventual.
- Ajustes en `settings.push` (`PUSH_DEFAULTS` en `pushplan.js`). Insistencia propia por elemento: `extendedProperties.private.nagm` (minutos, '' = según Ajustes, '0' = no insistir).
- CSP: `connect-src` permite `https://*.workers.dev` (un dominio propio para el Worker exigiría añadirlo).

### Notas
- `notes.js` guarda `{ notes, folders, deleted }`. Nota: `{ id, title, body, folder ('' = sin carpeta), color, pinned, created, updated }`. Carpeta: `{ id, name, emoji, color, order, created, updated }`. Preferencias en `settings.notes` (`layout`, `sort`, `font`, `open`).
- Toda escritura pasa por `notes.createNote/updateNote/deleteNote/...`, que guardan, avisan a la interfaz y programan la subida a Drive (2 s después). Sync también al abrir, al volver a la app, al recuperar la red y cada 5 min. Estado de Drive en `notesSync` (`enabled`, `fileId`, `lastSync`).
- Drive se activa en Ajustes → Notas: vuelve a pedir el login (con `include_granted_scopes`) para conceder `drive.appdata`; `auth.hasScope()` mira el `scope` guardado en el canje. Hace falta la **Google Drive API activada** en el proyecto de Google Cloud.
- Editor (`ui/note.js`): autoguardado a los 400 ms y al pasar a segundo plano; al salir, una nota vacía se borra. `app.js` **no repinta** la vista `nota` desde fuera (perdería el cursor); el editor se suscribe a `notes` para repintar solo su cabecera. Intro continúa casillas, viñetas y numeradas (`beforeinput`); los botones de la barra usan `pointerdown` + `preventDefault` para no cerrar el teclado. La vista de la nota quita la clase `enter`: su `transform` rompería la barra `position: fixed`.
- `viewport` lleva `interactive-widget=resizes-content` para que la barra de formato quede encima del teclado en Android.

### Modelo de datos (eventos de Tracker)
`extendedProperties.private`:
- `trk='1'`, `kind='task'|'habit'|'review'`, `uid` (estable, para copias de seguridad), `rem` (minutos de aviso o '').
- Hábito (en el maestro): `freq='daily'|'days'|'weekly'`, `days='MO,WE'`, `perWeek`, `target`, `unit`.
- Pendiente sin fecha: `kind='todo'`, `prio='high'|'med'|'low'`, `open='1'|'0'`, `since` (día de alta). Al hacerla se mueve a hoy y pasa a `✓ Título`. "Hacerla hoy" la convierte en `kind='task'`.
- Aviso de pendientes (maestro repetido, uno por prioridad): `kind='nag'`, `prio`, `sig` (clave de `NAG_PRESETS` con la que se creó). No se exporta en las copias: se regenera solo.
- Resumen diario: `kind='digest'`, `sig`. Tampoco se exporta.
- `itemsForDay` ignora `todo`, `nag`, `digest` y `review`; las pendientes se leen con `todoItems`.
- Estado (en la tarea o en **cada ocurrencia** del hábito, que pasa a ser excepción): `done`, `doneAt`, `count`, `touched='1'` (sirve para exportar el historial).

Representación:
- Tarea con hora: evento con hora (duración elegible) y aviso. Tarea sin hora: evento de día completo sin aviso.
- Hábito diario o en días concretos: `RRULE:FREQ=DAILY` o `FREQ=WEEKLY;BYDAY=…`. Si tiene hora, lleva aviso.
- Hábito "N veces por semana": diario de día completo sin aviso. Se oculta de Hoy al cumplir N en la semana (de lunes a domingo).
- Al marcar como hecho: el título pasa a `✓ Título`, los hábitos numéricos llevan el sufijo ` (n/m)` y se vacían los avisos pendientes. Al desmarcar se restauran desde `rem`.
- Archivar un hábito: se añade `UNTIL=ayer` a la RRULE (conserva el historial). Si empezaba hoy o después, se borra.
- Todos los eventos de la app son `transparency: transparent` (no ocupan la agenda).

## Cómo probar
- `node tools/dev-server.mjs` → `http://localhost:8080/?demo=1`. El modo demo usa otro prefijo de localStorage (`trkdemo.`) y no toca la cuenta real.
- Ajustes (demo) → "Simular sin conexión" o "Reiniciar demo".
- Probado en demo (7-nov-2026): crear una tarea con aviso en Tracker, marcarla, la revisión nocturna se actualiza, hábitos con contador / días / N por semana, cola sin conexión con coalescencia, hábito creado sin conexión y marcado (camino `resolve`), calendario semana y mes, exportar e importar sin duplicados.
- Pendientes y avisos (14-nov-2026): probada la lógica con un script de Node contra el mock (crear, un aviso por prioridad, retitular al marcar, borrar el aviso al vaciar una prioridad, cambiar prioridad y frecuencia, "hacerla hoy", sin escrituras en bucle). Igual para el resumen diario (uno por día con tareas sin hora, atrasadas en el de hoy, se borra al terminar, "sin avisos"). Interfaz vista en demo en escritorio (Pendientes, Hoy, Ajustes); el menú de mantener pulsado y el editor "Sin fecha" no se probaron a mano. Sin probar en Google real: que lleguen los 5 avisos de un mismo evento y `INTERVAL=3`.
- Push (15-nov-2026): probado con Node el Worker (vector de cifrado de RFC 8291, firma VAPID, repeticiones, posponer, horas de silencio, reintentos, suscripción caducada) y `buildPlan` (grupos, avisos con hora, insistencia propia, relevo entre días). En demo con `tools/push-local.mjs`: tarjeta de Ajustes, subida del plan, enlace `#hecha=` y apagado/encendido de los avisos de Calendar. Desplegado en Cloudflare y confirmado por el usuario el 15-nov-2026: la suscripción real funciona y llega la notificación de "Enviar prueba". **Sin probar**: los botones de la notificación ("Hecha", "Posponer"), que reaparezca al quitarla en Android y la puntualidad de los avisos con la app cerrada.
- Notas (20-dic-2026): probado en demo en vista de móvil (375 px) — crear carpeta (nombre, emoji, color), nota nueva en la carpeta, casillas con la barra, Intro que continúa y cierra la lista, modo lectura con casillas que se marcan, negrita y enlaces, volver a la lista, mantener pulsado → eliminar → "Deshacer", buscador sin acentos, filtrar por carpeta, vista lista/cuadrícula, tarjeta de Ajustes, exportar con notas, y sync con el Drive falso (primera subida, cambios remotos y locales a la vez, borrado remoto que se propaga, sin conexión y reintento). **Sin probar**: Drive real (permiso, CORS de la subida multipart), el teclado de Android con la barra de formato y `beforeinput` con Gboard.
- **Sin probar contra Google real** (faltan credenciales): el canje del código en el navegador (CORS de `oauth2.googleapis.com/token`), el popup de GIS dentro de la PWA instalada, el comportamiento real de `calendar.app.created` y las excepciones de ocurrencias en Google.

## Convenciones
- Interfaz y comentarios en español. Sin dependencias. Funciones pequeñas y explícitas.
- Nunca `innerHTML` con datos del usuario. Usar `h()` de `ui/dom.js`. `svg()` solo con marcado estático propio.
- Archivo nuevo → añadirlo a `ASSETS` en `sw.js` y subir `VERSION`.
- El Worker no debe conocer el modelo de datos: si hace falta un aviso nuevo, se añade en `buildPlan`. Tras tocar `push/worker.js` hay que volver a desplegar (`npx wrangler deploy` en `push/`).
- Cualquier escritura en Google pasa por `gcal.insertEvent/patchEvent/deleteEvent`, que solo usan `trackerCalId`. No añadir funciones de escritura que reciban un calendario.

## Fase 2 (pendiente, en este orden sugerido)
1. Revisión nocturna interactiva: pantalla `#revision` que lista lo no hecho y lo pasa a mañana con un toque (ya existe `moveTaskPatch`). Enlazarla desde la descripción del evento 🌙.
2. Planificación semanal del domingo (vista de la semana siguiente + plantillas de bloques para el finde).
3. Hábito de gimnasio con rotación: calcular el entrenamiento que toca según los días hechos (pecho/tríceps/hombro → espalda/bíceps → pierna → espalda/pecho → brazos) y enlazar a "Diario de Hierro".
4. Rachas y mapa de calor tipo GitHub por hábito (descargar el historial con `privateExtendedProperty=touched=1`).
5. Cuenta atrás para exámenes y entregas del TFG (tareas con `p.deadline='1'`).
6. Modo foco: Pomodoro asociado a una tarea.
7. Registro rápido de peso con gráfica de evolución.
8. Ideas propuestas: registro de candidaturas dentro del hábito de CVs (empresa y enlace); más atajos del icono ("+1 CV"); "primer paso de 2 minutos" por tarea, que se muestra en la tarjeta destacada.
