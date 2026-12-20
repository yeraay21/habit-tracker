// Ajustes: cuenta de Google, calendarios visibles, revisión nocturna y copias de seguridad.
import * as auth from '../auth.js';
import * as sync from '../sync.js';
import * as store from '../store.js';
import { exportBackup, importBackup } from '../backup.js';
import { reviewTimeBody, PRIOS, NAG_PRESETS, NAG_DEFAULTS } from '../model.js';
import * as push from '../push.js';
import * as notes from '../notes.js';
import { pushConf, EVERY } from '../pushplan.js';
import { CONFIG } from '../../config.js';
import { h, toast } from './dom.js';
import { syncChip } from './items.js';

export function renderSettings(root) {
  const s = store.getSettings();
  const st = auth.status();
  if (st === 'signedOut') auth.preloadGis().catch(() => {});

  root.append(...[
    h('div', { class: 'topline' }, h('span', { class: 'eyebrow' }, 'Ajustes'), syncChip()),
    h('h1', { class: 'title-l', style: { marginBottom: '16px' } }, 'Ajustes'),
    accountCard(st),
    store.DEMO ? null : credentialsCard(s),
    calendarsCard(s),
    notesCard(),
    pushCard(s),
    nagCard(s),
    reviewCard(s),
    backupCard(),
    diagnosticsCard(),
    store.DEMO ? demoCard() : null,
    h('p', { class: 'hint', style: { textAlign: 'center', marginTop: '18px' } },
      store.DEMO ? h('a', { href: auth.appUrl() }, 'Salir del modo demo') : h('a', { href: `${auth.appUrl()}?demo=1` }, 'Probar el modo demo (datos de mentira)')),
  ].filter(Boolean));
}

function rerender() {
  const root = document.getElementById('view');
  root.replaceChildren();
  renderSettings(root);
}

function accountCard(st) {
  const sync0 = sync.getStatus();
  const card = h('section', { class: 'card' }, h('h3', null, 'Cuenta de Google'));
  if (store.DEMO) {
    card.append(h('p', null, 'Estás en modo demo: un Google Calendar falso guardado en este navegador. No se toca tu cuenta real.'));
    return card;
  }
  if (st === 'unconfigured') {
    card.append(h('p', null, 'Primero pega el Client ID y el client secret de Google Cloud (tarjeta de abajo). Los pasos están en el README.'));
    return card;
  }
  if (st === 'signedOut') {
    card.append(
      h('p', null, store.get('authExpired') ? 'La sesión caducó o se revocó. Entra otra vez y seguirá funcionando sola.' : 'Inicia sesión una vez; después la app renueva el acceso sola.'),
      h('button', {
        class: 'btn btn-primary btn-block', type: 'button',
        onclick: async () => {
          try {
            await auth.signIn();
            toast('Sesión iniciada');
            sync.sync();
            rerender();
          } catch (e) {
            toast(e.message, 4000);
          }
        },
      }, 'Iniciar sesión con Google'),
    );
  } else {
    const STATES = { ok: 'Sincronizado', syncing: 'Sincronizando…', offline: 'Sin conexión', error: 'Error al sincronizar', auth: 'Problema con la sesión', idle: 'Sin sincronizar todavía' };
    card.append(...[
      h('div', { class: 'status-line' }, `Conectado · ${STATES[sync0.state] || sync0.state} · ${sync0.pending} pendiente${sync0.pending === 1 ? '' : 's'}`),
      sync0.lastSync ? h('p', { class: 'muted' }, `Última sincronización: ${new Date(sync0.lastSync).toLocaleString('es-ES')}`) : null,
      sync0.msg ? h('p', { style: { color: 'var(--warn)' } }, sync0.msg) : null,
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => { sync.clearMessage(); sync.sync(); } }, 'Sincronizar ahora'),
        h('button', {
          class: 'btn btn-sm btn-danger', type: 'button',
          onclick: async () => {
            if (!confirm('¿Cerrar sesión? Se borra la copia local de esta cuenta (lo que está en Google no se toca).')) return;
            await auth.signOut();
            // Olvidar los datos de esta cuenta para poder entrar con otra sin mezclarlos.
            store.updateSettings({ trackerCalId: null, reviewEventId: null, visibleCals: {} });
            store.del('localDone');
            store.del('lastError');
            sync.resetCache();
            notes.forgetDriveFile(); // las notas se quedan en el móvil
            rerender();
          },
        }, 'Cerrar sesión')),
    ].filter(Boolean));
  }
  return card;
}

function credentialsCard(s) {
  let clientId = s.clientId || CONFIG.CLIENT_ID || '';
  let secret = s.clientSecret || '';
  let mode = s.authMode || 'popup';
  return h('section', { class: 'card' },
    h('h3', null, 'Credenciales de Google Cloud'),
    h('p', null, 'Se guardan solo en este dispositivo. El secret no se sube nunca al repositorio.'),
    h('label', { class: 'field' }, h('span', null, 'Client ID'),
      h('input', { value: clientId, autocomplete: 'off', spellcheck: 'false', placeholder: '…apps.googleusercontent.com', oninput: (e) => { clientId = e.target.value; } })),
    h('label', { class: 'field' }, h('span', null, 'Client secret'),
      h('input', { type: 'password', value: secret, autocomplete: 'off', placeholder: 'GOCSPX-…', oninput: (e) => { secret = e.target.value; } })),
    h('label', { class: 'field' }, h('span', null, 'Método de inicio de sesión'),
      h('select', { value: mode, onchange: (e) => { mode = e.target.value; } },
        h('option', { value: 'popup' }, 'Ventana emergente (Google Identity Services)'),
        h('option', { value: 'redirect' }, 'Redirección (si la ventana no se abre)'))),
    h('p', { class: 'muted', style: { marginBottom: '6px' } }, 'URI de redirección y origen a registrar en Google Cloud:'),
    h('div', { class: 'copy-box mono' }, auth.appUrl(), h('br'), location.origin),
    h('button', {
      class: 'btn btn-primary btn-sm', type: 'button',
      onclick: () => {
        const id = clientId.replace(/\s+/g, '');
        const sec = secret.replace(/\s+/g, '');
        if (/^GOCSPX-/.test(id)) { toast('Has pegado el secret en el campo Client ID: van al revés', 4500); return; }
        if (!/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(id)) {
          toast('El Client ID no parece válido: debe ser "números-letras.apps.googleusercontent.com"', 5000);
          return;
        }
        if (sec && !/^GOCSPX-/.test(sec)) toast('Ojo: el secret suele empezar por "GOCSPX-"', 4000);
        clientId = id;
        secret = sec;
        store.updateSettings({ clientId: id, clientSecret: sec, authMode: mode });
        toast('Credenciales guardadas');
        rerender();
      },
    }, 'Guardar credenciales'),
  );
}

function calendarsCard(s) {
  const cals = sync.getCalendars();
  const card = h('section', { class: 'card' }, h('h3', null, 'Calendarios en "Hoy"'));
  if (!cals.length) {
    card.append(h('p', { class: 'muted' }, 'Aparecerán aquí tras la primera sincronización.'));
    return card;
  }
  for (const c of cals) {
    const checked = c.tracker || (s.visibleCals?.[c.id] ?? c.selected);
    card.append(h('label', { class: 'check-line' },
      h('input', {
        type: 'checkbox', checked, disabled: c.tracker,
        onchange: (e) => {
          store.updateSettings({ visibleCals: { ...(store.getSettings().visibleCals || {}), [c.id]: e.target.checked } });
          sync.sync();
        },
      }),
      h('span', { class: 'cal-dot', style: { background: c.color } }),
      h('span', null, c.summary, c.tracker ? h('span', { class: 'muted' }, ' · de la app (escritura)') : c.primary ? h('span', { class: 'muted' }, ' · principal') : null)));
  }
  card.append(h('p', { class: 'hint', style: { marginTop: '8px' } }, 'Los demás calendarios solo se leen: la app no tiene permiso para modificarlos.'));
  return card;
}

/** Notificaciones propias (push): activarlas y elegir cuánto insiste cada tipo de aviso. */
function pushCard(s) {
  const st = push.state();
  const card = h('section', { class: 'card' }, h('h3', null, 'Notificaciones de Tracker'));
  if (st === 'unsupported') {
    card.append(h('p', { class: 'muted' }, 'Este navegador no admite notificaciones push. En Android, usa Chrome con la app instalada.'));
    return card;
  }

  if (st !== 'on') {
    let url = s.push?.url || '';
    let key = s.push?.key || push.newKey();
    const btn = h('button', {
      class: 'btn btn-primary btn-block', type: 'button',
      onclick: async () => {
        btn.disabled = true;
        try {
          await push.enable(url, key.trim());
          toast('Notificaciones activadas');
        } catch (e) {
          toast(e.message, 5000);
        }
        rerender();
      },
    }, 'Activar notificaciones');
    card.append(...[
      h('p', null, 'Avisos de la propia app, con los botones "Hecha" y "Posponer", que insisten hasta que marcas la tarea. Los envía tu servidor de avisos gratuito (pasos en el README, sección 9).'),
      st === 'blocked' ? h('p', { style: { color: 'var(--warn)' } }, 'El permiso de notificaciones está retirado. Vuelve a activarlas.') : null,
      h('label', { class: 'field' }, h('span', null, 'URL del servidor de avisos'),
        h('input', { value: url, autocomplete: 'off', spellcheck: 'false', inputmode: 'url', placeholder: 'https://tracker-push.tu-cuenta.workers.dev', oninput: (e) => { url = e.target.value; } })),
      h('label', { class: 'field' }, h('span', null, 'Clave'),
        h('input', { value: key, autocomplete: 'off', spellcheck: 'false', oninput: (e) => { key = e.target.value; } })),
      h('p', { class: 'hint' }, 'La clave se genera sola y el servidor se queda con la primera que recibe. En un segundo dispositivo, pega aquí la del primero.'),
      btn,
    ].filter(Boolean));
    return card;
  }

  const conf = pushConf(s);
  const set = (patch) => {
    store.updateSettings({ push: { ...(store.getSettings().push || {}), ...patch } });
    push.schedule();
    if ('keepCal' in patch) sync.refresh();
  };
  const every = (label, k, max = 4320) => h('label', { class: 'field' }, h('span', null, label),
    h('select', { value: String(conf[k]), onchange: (e) => set({ [k]: Number(e.target.value) }) },
      EVERY.filter(([m]) => m <= max).map(([m, l]) => h('option', { value: String(m) }, l))));
  const time = (value, onSet) => h('input', { class: 'input', type: 'time', value, style: { width: '130px', background: 'var(--bg-2)' }, onchange: (e) => { if (e.target.value) onSet(e.target.value); } });
  const check = (label, k) => h('label', { class: 'check-line' },
    h('input', { type: 'checkbox', checked: !!conf[k], onchange: (e) => set({ [k]: e.target.checked }) }), label);
  const last = push.lastUpload();
  const info = !last ? 'Activadas · subiendo los avisos…'
    : last.ok ? `Activadas · ${last.notes} avisos programados · actualizado ${new Date(last.at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`
      : `Activadas, pero no se pudo actualizar: ${last.err}`;

  card.append(
    h('div', { class: 'status-line', style: last && !last.ok ? { color: 'var(--warn)' } : null }, info),
    h('div', { class: 'btn-row', style: { marginBottom: '16px' } },
      h('button', {
        class: 'btn btn-sm', type: 'button',
        onclick: async () => {
          try { await push.test(); toast('Prueba enviada: debería llegar en unos segundos', 4000); } catch (e) { toast(e.message, 5000); }
        },
      }, 'Enviar prueba'),
      h('button', {
        class: 'btn btn-sm btn-danger', type: 'button',
        onclick: async () => { await push.disable(); toast('Notificaciones desactivadas'); rerender(); },
      }, 'Desactivar')),
    h('span', { class: 'eyebrow', style: { display: 'block', margin: '0 2px 10px' } }, 'Cuánto insiste hasta que la marcas'),
    ...PRIOS.map((p) => every(`${p.icon} Pendientes de prioridad ${p.label.toLowerCase()}`, p.id)),
    every('📌 Tareas de hoy sin hora y atrasadas', 'day', 1440),
    every('⚠ Tareas con hora que se te pasan', 'late', 360),
    every('🔁 Hábitos sin hora', 'habit', 360),
    h('div', { class: 'field' }, h('span', null, 'Los hábitos empiezan a avisar a las'), time(conf.habitFrom, (v) => set({ habitFrom: v }))),
    h('div', { class: 'field' }, h('span', null, 'Horas de silencio (de … a …)'),
      h('div', { class: 'btn-row' },
        time(conf.quiet[0], (v) => set({ quiet: [v, pushConf(store.getSettings()).quiet[1]] })),
        time(conf.quiet[1], (v) => set({ quiet: [pushConf(store.getSettings()).quiet[0], v] })))),
    h('label', { class: 'field' }, h('span', null, 'Avisos que vuelven a salir si los quitas'),
      h('select', { value: conf.sticky, onchange: (e) => set({ sticky: e.target.value }) },
        h('option', { value: 'off' }, 'Ninguno'),
        h('option', { value: 'high' }, 'Solo prioridad alta'),
        h('option', { value: 'all' }, 'Todos los que insisten'))),
    h('label', { class: 'field' }, h('span', null, 'Botón "Posponer"'),
      h('select', { value: String(conf.snooze), onchange: (e) => set({ snooze: Number(e.target.value) }) },
        [[0, 'Sin botón'], [15, '15 min'], [30, '30 min'], [60, '1 h'], [120, '2 h'], [180, '3 h']].map(([m, l]) => h('option', { value: String(m) }, l)))),
    check('Prioridad baja sin sonido', 'lowSilent'),
    check('Mantener también los avisos de Google Calendar', 'keepCal'),
    h('p', { class: 'hint', style: { margin: '6px 2px 12px' } }, 'Deja los de Calendar hasta comprobar que estos te llegan bien; después desmárcalo para no recibirlos por duplicado (los avisos de tareas con hora y la revisión nocturna de Calendar se mantienen).'),
    h('p', { class: 'hint', style: { margin: '0 2px 12px' } }, 'Si llegan tarde o no llegan: en Android, Ajustes → Aplicaciones → Chrome → Batería → "Sin restricciones", y comprueba que las notificaciones de Tracker tienen sonido.'),
    h('details', null,
      h('summary', { class: 'muted', style: { cursor: 'pointer' } }, 'Usar en otro dispositivo'),
      h('p', { class: 'hint', style: { margin: '10px 2px 6px' } }, 'Pega allí esta URL y esta clave:'),
      h('div', { class: 'copy-box mono', style: { wordBreak: 'break-all' } }, s.push.url, h('br'), s.push.key)),
  );
  return card;
}

/** Notas: copia en Google Drive y cómo se ven. */
function notesCard() {
  const p = notes.prefs();
  const info = notes.syncInfo();
  if (info.enabled && !info.available && auth.status() === 'signedIn') auth.preloadGis().catch(() => {});
  const seg = (key, options) => h('div', { class: 'seg' }, options.map(([v, label]) => h('button', {
    type: 'button', class: p[key] === v ? 'on' : '', 'aria-pressed': String(p[key] === v),
    onclick: () => { notes.setPrefs({ [key]: v }); rerender(); },
  }, label)));

  const activate = async () => {
    if (auth.status() !== 'signedIn') { toast('Primero inicia sesión con Google'); return; }
    notes.setDriveEnabled(true);
    if (notes.driveAvailable()) { rerender(); return; }
    try {
      await auth.signIn(); // pide también el permiso de Drive (marca su casilla)
      if (!notes.driveAvailable()) { toast('No se concedió el permiso de Drive. Vuelve a intentarlo y marca su casilla.', 5000); return; }
      toast('Drive activado: guardando tus notas…');
      notes.syncNow();
    } catch (e) {
      toast(e.message, 4500);
    }
    rerender();
  };

  const STATES = { ok: 'Guardadas en Drive', syncing: 'Guardando…', offline: 'Sin conexión (se subirán luego)', error: 'Error con Drive', auth: 'Falta el permiso de Drive', idle: 'Pendiente de sincronizar' };
  const driveBlock = info.enabled
    ? [
      h('div', { class: 'status-line' }, `☁️ ${info.available ? STATES[info.state] || info.state : STATES.auth}`),
      info.lastSync ? h('p', { class: 'muted' }, `Última copia: ${new Date(info.lastSync).toLocaleString('es-ES')}`) : null,
      info.msg ? h('p', { style: { color: 'var(--warn)' } }, info.msg) : null,
      h('div', { class: 'btn-row', style: { marginBottom: '16px' } },
        info.available
          ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => notes.syncNow().then(rerender) }, 'Sincronizar ahora')
          : h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: activate }, 'Dar permiso de Drive'),
        h('button', {
          class: 'btn btn-sm btn-ghost', type: 'button',
          onclick: () => { notes.setDriveEnabled(false); toast('Las notas se quedan solo en este móvil'); rerender(); },
        }, 'Dejar de usar Drive')),
    ]
    : [
      h('p', null, 'Ahora tus notas solo están en este móvil. Si activas Drive, se guarda una copia privada (en una carpeta oculta que solo ve esta app) y no las pierdes si cambias de móvil o borras los datos.'),
      h('button', { class: 'btn btn-sm btn-primary', type: 'button', style: { marginBottom: '16px' }, onclick: activate }, 'Guardar también en Google Drive'),
    ];

  return h('section', { class: 'card' },
    h('h3', null, 'Notas'),
    ...driveBlock.filter(Boolean),
    h('div', { class: 'field' }, h('span', null, 'Vista'), seg('layout', [['grid', 'Cuadrícula'], ['list', 'Lista']])),
    h('div', { class: 'field' }, h('span', null, 'Orden'), seg('sort', [['updated', 'Editadas'], ['created', 'Creadas'], ['title', 'A–Z']])),
    h('div', { class: 'field' }, h('span', null, 'Tamaño de letra'), seg('font', [['s', 'Pequeña'], ['m', 'Normal'], ['l', 'Grande']])),
    h('div', { class: 'field', style: { marginBottom: 0 } }, h('span', null, 'Al abrir una nota'),
      seg('open', [['auto', 'Automático'], ['edit', 'Editar'], ['view', 'Leer']])),
    p.open === 'auto' ? h('p', { class: 'hint', style: { margin: '8px 2px 0' } }, 'Automático: las notas con casillas se abren para marcarlas; el resto, para escribir.') : null,
  );
}

/** Cada cuánto avisa el móvil de las pendientes sin fecha, según su prioridad. */
function nagCard(s) {
  const conf = { ...NAG_DEFAULTS, ...(s.nag || {}) };
  return h('section', { class: 'card' },
    h('h3', null, 'Avisos de Google Calendar'),
    h('p', null, 'Mientras tengas pendientes sin fecha abiertas, Google Calendar te avisa con la lista ("🔴 3 urgentes: …"). Elige la insistencia de cada prioridad.'),
    PRIOS.map((p) => h('label', { class: 'field' }, h('span', null, `${p.icon} Prioridad ${p.label.toLowerCase()}`),
      h('select', {
        value: String(conf[p.id]),
        onchange: (e) => {
          store.updateSettings({ nag: { ...(store.getSettings().nag || {}), [p.id]: e.target.value } });
          sync.refresh();
          toast(`${p.label}: ${NAG_PRESETS[e.target.value].label.toLowerCase()}`);
        },
      }, Object.entries(NAG_PRESETS).map(([k, v]) => h('option', { value: k }, v.times.length ? `${v.label} · ${v.times.join(', ')}` : v.label))))),
    h('label', { class: 'field' }, h('span', null, '📌 Tareas del día sin hora (y atrasadas)'),
      h('select', {
        value: String(conf.digest),
        onchange: (e) => {
          store.updateSettings({ nag: { ...(store.getSettings().nag || {}), digest: e.target.value } });
          sync.refresh();
          toast(`Tareas sin hora: ${NAG_PRESETS[e.target.value].label.toLowerCase()}`);
        },
      }, Object.entries(NAG_PRESETS).filter(([, v]) => v.every === 1).map(([k, v]) => h('option', { value: k }, v.times.length ? `${v.label} · ${v.times.join(', ')}` : v.label)))),
    h('p', { class: 'hint', style: { margin: '0' } }, 'Si no te enteras de los avisos: en Android, Ajustes → Aplicaciones → Calendar → Notificaciones, activa sonido, vibración y "mostrar en pantalla" para los recordatorios de eventos, y quita a Calendar la optimización de batería.'),
  );
}

function reviewCard(s) {
  let time = s.reviewTime || CONFIG.DEFAULT_REVIEW_TIME;
  return h('section', { class: 'card' },
    h('h3', null, 'Revisión nocturna'),
    h('p', null, 'Cada noche Google Calendar te avisa con un evento "🌙 Quedan N: …" que la app mantiene al día con lo que te queda.'),
    h('div', { class: 'btn-row', style: { alignItems: 'center' } },
      h('input', { class: 'input', type: 'time', value: time, style: { width: '140px', background: 'var(--bg-2)' }, onchange: (e) => { time = e.target.value || time; } }),
      h('button', {
        class: 'btn btn-sm', type: 'button',
        onclick: () => {
          store.updateSettings({ reviewTime: time });
          const id = store.getSettings().reviewEventId;
          const master = id && sync.getView().masters[id];
          if (master) sync.patch(master, reviewTimeBody(master, time));
          toast(`Revisión a las ${time}`);
        },
      }, 'Guardar hora')),
  );
}

function backupCard() {
  const fileInput = h('input', {
    type: 'file', accept: 'application/json,.json', style: { display: 'none' },
    onchange: async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const r = await importBackup(f);
        toast(`Importado: ${r.created} nuevos, ${r.skipped} ya existían, ${r.occ} marcas${r.notes ? `, ${r.notes} notas` : ''}`, 4000);
      } catch (err) {
        toast(`No se pudo importar: ${err.message}`, 4000);
      }
      e.target.value = '';
    },
  });
  return h('section', { class: 'card' },
    h('h3', null, 'Copia de seguridad'),
    h('p', null, 'Exporta tus tareas, hábitos, su historial y tus notas a un archivo JSON. Al importar no se duplica lo que ya existe.'),
    h('div', { class: 'btn-row' },
      h('button', {
        class: 'btn btn-sm', type: 'button',
        onclick: async () => {
          try {
            const r = await exportBackup();
            toast(`Exportado: ${r.events} elementos${r.source === 'cache' ? ' (desde la copia local)' : ''}`);
          } catch (err) {
            toast(`Error al exportar: ${err.message}`, 4000);
          }
        },
      }, 'Exportar JSON'),
      h('button', { class: 'btn btn-sm', type: 'button', onclick: () => fileInput.click() }, 'Importar JSON'),
      fileInput),
  );
}

/** Datos para depurar sin consola de desarrollador (sin tokens ni secretos). */
function diagnosticsCard() {
  const d = sync.diagnostics();
  const text = [
    `Estado: ${d.state}${d.msg ? ` · ${d.msg}` : ''}`,
    `Última sync: ${d.lastSync ? new Date(d.lastSync).toLocaleString('es-ES') : 'nunca'}`,
    `Sesión: ${auth.status()} · calendario Tracker: ${d.tracker ? 'sí' : 'no'}`,
    `Calendarios: ${d.cals.length ? d.cals.join(', ') : 'ninguno'}`,
    `Eventos en caché: ${d.events} · hábitos: ${d.masters} · cola: ${d.pending}`,
    `Último error: ${d.lastError || 'ninguno'}`,
    `Online: ${navigator.onLine} · ${location.origin}`,
  ].join('\n');
  return h('details', { class: 'card' },
    h('summary', { style: { cursor: 'pointer', fontWeight: 700 } }, 'Diagnóstico'),
    h('pre', { class: 'mono', style: { whiteSpace: 'pre-wrap', margin: '12px 0' } }, text),
    h('button', {
      class: 'btn btn-sm', type: 'button',
      onclick: async () => {
        try { await navigator.clipboard.writeText(text); toast('Diagnóstico copiado'); } catch { toast('No se pudo copiar; haz una captura'); }
      },
    }, 'Copiar'));
}

function demoCard() {
  let offline = false;
  return h('section', { class: 'card' },
    h('h3', null, 'Pruebas (demo)'),
    h('label', { class: 'check-line' },
      h('input', {
        type: 'checkbox',
        checked: !!store.get('mockOffline'),
        onchange: (e) => {
          offline = e.target.checked;
          store.set('mockOffline', offline);
          if (!offline) sync.sync();
          toast(offline ? 'Simulando sin conexión' : 'Conexión simulada restaurada');
        },
      }),
      'Simular sin conexión'),
    h('button', {
      class: 'btn btn-sm btn-danger', type: 'button',
      onclick: () => { if (confirm('¿Borrar todos los datos de la demo?')) { store.clearAll(); location.reload(); } },
    }, 'Reiniciar demo'),
  );
}
