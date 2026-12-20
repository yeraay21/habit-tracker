# Tracker

PWA personal de hábitos y tareas integrada con Google Calendar. La pantalla principal es **Hoy**: arriba, lo siguiente que toca; debajo, los hábitos, la agenda (incluidos los bloques `[Plan]`) y las tareas, todo marcable con un toque. Las tareas y hábitos se guardan como eventos en un calendario propio, **Tracker**, así que los avisos llegan por Google Calendar aunque la app esté cerrada.

- Sin backend, sin dependencias y sin paso de compilación: HTML, CSS y JavaScript (módulos ES).
- Opcional: notificaciones propias con botones "Hecha" y "Posponer" que insisten hasta que marcas la tarea (sección 9; necesita un Cloudflare Worker gratuito).
- Funciona sin conexión: muestra lo último sincronizado, deja marcar y crear cosas y lo sube al volver la red.
- Solo escribe en el calendario "Tracker". Los demás calendarios los lee sin poder modificarlos, y el propio permiso de Google lo impide.

---

## 1. Probar en local

Requisito: Node.js (cualquier versión reciente).

```bash
node tools/dev-server.mjs
```

- `http://localhost:8080/?demo=1`: **modo demo**, con un Google Calendar falso guardado en el navegador. Sirve para probarlo todo sin credenciales. En Ajustes → "Simular sin conexión" puedes probar el modo offline.
- `http://localhost:8080/`: modo real, conectado a tu cuenta (necesita el paso 2).

En `localhost` el service worker va primero a la red, así ves tus cambios al recargar.

---

## 2. Configurar Google Cloud (una sola vez, ~10 min)

> Google cambia a veces los nombres de los menús. Si alguno no coincide, busca la opción equivalente dentro de **Google Auth Platform** (antes "Pantalla de consentimiento OAuth").

### 2.1 Proyecto y API
1. Entra en <https://console.cloud.google.com/> con tu cuenta de Google.
2. Arriba, en el selector de proyectos → **Proyecto nuevo** → nombre `Tracker` → Crear. Comprueba que queda seleccionado.
3. Menú ☰ → **APIs y servicios → Biblioteca** → busca **Google Calendar API** → **Habilitar**.

### 2.2 Pantalla de consentimiento (Google Auth Platform)
1. Menú ☰ → **Google Auth Platform** → **Comenzar**.
2. *Información de la app*: nombre `Tracker` y tu correo como correo de asistencia.
3. *Audiencia*: **Externo**.
4. *Información de contacto*: tu correo. Acepta la política y pulsa **Crear**.
5. **Acceso a datos** → **Añadir o quitar permisos** → al final, en "Añadir permisos manualmente", pega estas tres líneas → **Añadir a la tabla** → **Actualizar** → **Guardar**:
   ```
   https://www.googleapis.com/auth/calendar.app.created
   https://www.googleapis.com/auth/calendar.events.readonly
   https://www.googleapis.com/auth/calendar.calendarlist.readonly
   ```
6. **Imagen de marca (Branding)**: completa nombre de la app, correo de asistencia y, al final, *Información de contacto del desarrollador*. **No subas logotipo**: obliga a pasar la verificación de Google. Si "Publicar app" sigue desactivado, rellena también (con la web ya publicada en GitHub Pages, paso 3):
   - Página principal: `https://TU_USUARIO.github.io/habit-tracker/`
   - Política de privacidad: `https://TU_USUARIO.github.io/habit-tracker/privacy.html`
   - Dominio autorizado: `TU_USUARIO.github.io`

   **Guardar** y recarga la página para comprobar que los datos se han guardado.
7. **Audiencia** → **Publicar app** (se activa cuando la marca está completa) → confirmar (estado: **En producción**).
   - Mientras no puedas publicar, puedes usar la app igualmente: en **Audiencia → Usuarios de prueba** añade tu Gmail. Solo tendrás que volver a iniciar sesión cada 7 días.
   - **Importante.** En estado "Prueba", Google caduca la sesión **cada 7 días**. En producción no.
   - No hace falta pasar la verificación de Google. Para uso personal basta con aceptar una vez el aviso "app no verificada" (ver paso 4).

### 2.3 Credenciales OAuth (cliente web)
1. **Google Auth Platform → Clientes → Crear cliente**.
2. Tipo de aplicación: **Aplicación web**. Nombre: `Tracker PWA`.
3. **Orígenes de JavaScript autorizados** (sin barra final):
   - `http://localhost:8080`
   - `https://TU_USUARIO.github.io`
4. **URIs de redirección autorizados** (con barra final):
   - `http://localhost:8080/`
   - `https://TU_USUARIO.github.io/habit-tracker/`
5. **Crear**. Copia el **ID de cliente** y el **secreto del cliente** (`GOCSPX-…`) y guarda el secreto en un sitio seguro: Google puede no volver a mostrarlo.
6. *(Opcional)* Pega el ID de cliente en `config.js` → `CLIENT_ID`. Es público, no pasa nada por subirlo. **El secreto no se pone nunca en el código**: se pega en *Ajustes* dentro de la app y se queda solo en ese dispositivo.

La pantalla de Ajustes muestra el origen y la URI de redirección exactos que espera la app.

---

## 3. Publicar en GitHub Pages (gratis)

1. Crea un repositorio en GitHub llamado `habit-tracker`. Si tu plan es Free, tiene que ser público. Con GitHub Pro (gratis con el Student Pack) puede ser privado.
2. Sube esta carpeta:
   ```bash
   git init
   ```
   ```bash
   git add .
   ```
   ```bash
   git commit -m "Tracker: fase 1"
   ```
   ```bash
   git branch -M main
   ```
   ```bash
   git remote add origin https://github.com/TU_USUARIO/habit-tracker.git
   ```
   ```bash
   git push -u origin main
   ```
3. En GitHub: **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `(root)`** → Save.
4. Al minuto estará en `https://TU_USUARIO.github.io/habit-tracker/`. Esa URL tiene que coincidir con la URI de redirección del paso 2.3.

**Actualizaciones:** haz `git push` y listo. La app descarga la versión nueva en segundo plano y la muestra **en la siguiente apertura**. Si añades o renombras archivos, súbelos también a la lista `ASSETS` de `sw.js` y cambia `VERSION`.

---

## 4. Instalar en Android (Chrome)

1. Abre `https://TU_USUARIO.github.io/habit-tracker/` en Chrome.
2. Menú ⋮ → **Instalar aplicación** (o "Añadir a pantalla de inicio").
3. Abre Tracker desde el icono → **Ajustes** → pega el Client ID y el secret → **Guardar credenciales** → **Iniciar sesión con Google**.
4. Google mostrará *"Google no ha verificado esta aplicación"*. Es tu propia app: **Configuración avanzada → Ir a Tracker (no seguro)**. **Marca todas las casillas de permisos** y continúa.
5. En la primera sincronización se crea el calendario **Tracker** y el evento diario **🌙 Revisión del día**.
6. **Para que lleguen los avisos**, en la app **Google Calendar** de Android: Ajustes → tu cuenta → comprueba que **Tracker** está marcado (sincronizado) y que sus notificaciones están activadas. Los calendarios secundarios nuevos a veces aparecen sin sincronizar.

Truco: si mantienes pulsado el icono de Tracker aparece el atajo **Nueva tarea**.

Si el login en ventana emergente no se abre en la app instalada, en Ajustes cambia el método a **Redirección** y vuelve a intentarlo.

---

## 5. Cómo se mantiene la sesión (y sus límites)

- El login usa el flujo OAuth de *authorization code*. Google entrega un **refresh token** que la app guarda en el móvil y con el que renueva el acceso cada hora sin que hagas nada. **No tendrás que iniciar sesión al abrir la app.**
- Tendrás que volver a entrar (una vez) si:
  - la app de Google Cloud sigue en estado **Prueba** (la sesión caduca a los 7 días; publícala, paso 2.2.7);
  - revocas el acceso en <https://myaccount.google.com/permissions>, o Google lo revoca por seguridad (por ejemplo, tras ciertos cambios de contraseña);
  - pasas **6 meses** sin abrir la app;
  - borras los datos del navegador o desinstalas la app.
- Seguridad: el secret y el refresh token viven en el `localStorage` de tu móvil. La app no carga scripts de terceros salvo el de Google y tiene una CSP estricta. Los permisos solo dejan **leer** tus calendarios y **escribir en el calendario que la app creó**.

## 6. Sin conexión

- Al abrir, la app pinta al instante lo último guardado (de 7 días atrás a 5 semanas adelante).
- Lo que marques o crees sin conexión se guarda en una cola (el chip de arriba dice "N pendientes") y se envía al recuperar la red o al volver a abrir la app.
- Los eventos de tus otros calendarios también se pueden marcar como hechos, pero esa marca **solo se guarda en este móvil**, porque la app no puede escribir en esos calendarios.

## 7. Copia de seguridad

Ajustes → **Exportar JSON** descarga tus tareas, hábitos y su historial. **Importar JSON** los recrea en Tracker sin duplicar lo que ya existe.

## 8. Pendientes sin fecha y avisos

- Pestaña **Pendientes**: tareas generales sin fecha con prioridad alta, media o baja. Un toque las marca; mantener pulsado cambia la prioridad, las pasa a hoy o a mañana, las edita o las borra.
- Mientras haya pendientes abiertas, el calendario Tracker tiene un evento repetido por prioridad ("🔴 2 urgentes: …") que avisa más o menos veces: por defecto alta 5 al día, media 2 al día, baja cada 3 días.
- Las tareas **con fecha pero sin hora** (y las atrasadas) avisan con un resumen del día ("📌 3 sin hacer: …"), por defecto a las 10:00, 15:00 y 20:00.
- Todo se ajusta en Ajustes → **Avisos de pendientes**. Las horas de cada frecuencia están en `NAG_PRESETS` (`js/model.js`).
- Los avisos son notificaciones de Google Calendar. Si pasan desapercibidas, en Android: Ajustes → Aplicaciones → Calendar → Notificaciones, activa sonido, vibración y "mostrar en pantalla", y quita a Calendar la optimización de batería.

## 9. Notificaciones propias de Tracker (push)

Opcional. Con esto los avisos los envía la propia app, no Google Calendar: llevan los botones **✓ Hecha** y **Posponer**, insisten hasta que marcas la tarea y los de prioridad alta vuelven a salir si los quitas. Para que lleguen con la app cerrada hace falta un pequeño servidor que los envíe: un **Cloudflare Worker gratuito** que es tuyo (`push/worker.js`, sin dependencias).

### 9.1 Desplegar el servidor (una sola vez, ~15 min)

Requisito: Node.js. No hace falta tarjeta.

1. Crea una cuenta gratuita en <https://dash.cloudflare.com/sign-up>.
2. En una terminal, dentro de la carpeta `push/`:
   ```bash
   npx wrangler login
   ```
   ```bash
   npx wrangler kv namespace create KV
   ```
3. El segundo comando imprime un `id`. Pégalo en `push/wrangler.toml`, en la línea `id = "PEGA_AQUI_EL_ID"` (no es un secreto: puede subirse al repositorio).
4. Despliega:
   ```bash
   npx wrangler deploy
   ```
   La primera vez te pedirá elegir un subdominio `workers.dev`. Al terminar imprime la URL del servidor, del tipo `https://tracker-push.TU-CUENTA.workers.dev`. Si la abres en el navegador debe responder `{"ok":true,"app":"tracker-push"}`.

### 9.2 Activarlas en el móvil

1. Sube los cambios de la app (`git push`) y ábrela dos veces para que cargue la versión nueva.
2. **Ajustes → Notificaciones de Tracker**: pega la URL del servidor → **Activar notificaciones** → acepta el permiso.
3. Pulsa **Enviar prueba**: debe llegar una notificación en unos segundos.
4. En Android: Ajustes → Aplicaciones → **Chrome** → Batería → **Sin restricciones**. Si no, Realme retrasa los avisos. Mantén pulsada una notificación de Tracker para elegir su sonido.
5. Cuando compruebes que te llegan bien, desmarca **Mantener también los avisos de Google Calendar** para no recibirlos por duplicado.

La **clave** que aparece en Ajustes se genera sola: el servidor se queda con la primera que recibe y rechaza cualquier otra. Para usar un segundo dispositivo, copia la URL y la clave del primero (Ajustes → "Usar en otro dispositivo").

### 9.3 Qué avisa y cómo se personaliza

| Aviso | Por defecto |
|---|---|
| 🔴 🟠 🔵 Pendientes sin fecha, por prioridad | cada 2 h / cada 6 h / una vez al día |
| 📌 Tareas de hoy sin hora y atrasadas | cada 2 h |
| ⏰ ▶ Tareas y hábitos con hora | el aviso que elegiste y otro al empezar |
| ⚠ Tareas con hora que se te pasan | cada 30 min hasta que la marcas o la mueves |
| 🔁 Hábitos sin hora | cada 2 h a partir de las 18:00 |

- Todo se cambia en Ajustes: insistencia de cada tipo, horas de silencio (23:00–9:00), qué avisos reaparecen al quitarlos, duración de "Posponer" y si la prioridad baja suena.
- Cada tarea o pendiente puede tener su **insistencia propia** (campo "Insistencia de las notificaciones" al editarla), o "No insistir".
- Si solo hay una tarea en el aviso, lleva el botón **✓ Hecha**, que abre la app y la marca. Si hay varias, muestra la lista y abre la pantalla correspondiente.
- La app sube el plan de avisos de los próximos 7 días cada vez que cambias algo, así que siguen llegando aunque no la abras.

### 9.4 Límites y privacidad

- Una web no puede crear notificaciones fijas de verdad ni elegir un sonido distinto por prioridad. Las que "vuelven a salir" lo hacen al deslizarlas, y el servidor insiste igualmente.
- Los títulos de tus tareas se guardan en tu Worker de Cloudflare (hace falta para poder mostrarlos) y viajan cifrados hasta el móvil.
- El plan gratuito de Cloudflare sobra para un solo usuario (un cron por minuto y unas pocas escrituras al día).
- Para empezar de cero (clave perdida): `npx wrangler kv key delete auth --binding KV --remote` y vuelve a activar las notificaciones.
- Probar sin desplegar: `node tools/push-local.mjs` y usa `http://localhost:8787` como URL del servidor en la app abierta en `http://localhost:8080`.

---

## 10. Notas

La pestaña **Notas** sirve para apuntes, ideas y listas, organizados en carpetas.

- **Carpetas:** pulsa **+ Carpeta**, ponle nombre, icono y color. Mantén pulsada una carpeta para editarla, cambiarla de orden o eliminarla (sus notas pasan a "Sin carpeta", no se borran).
- **Nota nueva:** botón **+** (se crea en la carpeta que estés viendo) o, con la app instalada, mantén pulsado el icono → **Nueva nota**.
- **Escribir:** se guarda sola. La barra de abajo añade casillas ☐, viñetas, listas numeradas y títulos. Al pulsar Intro en una lista, la siguiente línea sigue la lista; si la dejas vacía y vuelves a pulsar Intro, la lista termina.
- **Leer y marcar:** **Listo** (o el ojo de arriba) muestra la nota formateada: las casillas se marcan con un toque, `**así**` sale en negrita y los enlaces se pueden abrir. Toca el texto para volver a editar.
- **Organizar:** mantén pulsada una nota para fijarla arriba, moverla de carpeta, cambiarle el color, duplicarla, copiarla, compartirla o eliminarla (con **Deshacer**).
- **Buscar:** el buscador mira títulos y texto, sin importar acentos ni mayúsculas.
- **Personalizar** (Ajustes → Notas): vista en cuadrícula o lista, orden, tamaño de letra y si una nota se abre para escribir o para leer.

### 10.1 Copia en Google Drive (recomendado)

Sin esto, las notas solo están en el móvil: si borras los datos de Chrome o cambias de móvil, se pierden (salvo que exportes una copia de seguridad). Con Drive se guarda una copia privada en una **carpeta oculta** de tu Drive que solo ve esta app. No aparece entre tus archivos y la app no puede ver nada más de tu Drive.

1. En Google Cloud (mismo proyecto): ☰ → **APIs y servicios → Biblioteca** → busca **Google Drive API** → **Habilitar**.
2. *(Opcional)* **Google Auth Platform → Acceso a datos → Añadir o quitar permisos** → añade `https://www.googleapis.com/auth/drive.appdata` → Guardar.
3. En la app: **Ajustes → Notas → Guardar también en Google Drive**. Google te pedirá entrar de nuevo: elige tu cuenta y **marca la casilla de Drive**.
4. A partir de ahí, las notas se suben solas unos segundos después de cada cambio, y en otro dispositivo con la misma cuenta se juntan automáticamente. Si editas **la misma nota** en dos sitios a la vez, se queda la última edición.

---

Para la arquitectura, el modelo de datos y las decisiones de diseño, consulta [`CLAUDE.md`](CLAUDE.md).
