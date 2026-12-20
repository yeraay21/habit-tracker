// Notas: se guardan primero en el móvil (funcionan sin conexión) y, si lo activas,
// se copian a un archivo JSON en la carpeta oculta de la app en Google Drive.
//
//   nota    = { id, title, body, folder ('' = sin carpeta), color, pinned, created, updated }
//   carpeta = { id, name, emoji, color, order, created, updated }
//   deleted = { id: cuándo se borró }  -> para que un borrado se propague a otros dispositivos
//
// Fusión con Drive: por cada nota/carpeta gana la versión con `updated` más reciente;
// un borrado gana si es posterior a la última edición.
import * as store from './store.js';
import * as auth from './auth.js';
import * as drive from './drive.js';
import { ApiError } from './gcal.js';

const FILE = 'tracker-notes.json';
const TOMBSTONE_DAYS = 120;

export const COLORS = [
  { id: '', label: 'Sin color' },
  { id: 'lima', label: 'Lima' },
  { id: 'ambar', label: 'Ámbar' },
  { id: 'coral', label: 'Coral' },
  { id: 'rosa', label: 'Rosa' },
  { id: 'violeta', label: 'Violeta' },
  { id: 'azul', label: 'Azul' },
  { id: 'verde', label: 'Verde' },
];
export const EMOJIS = ['📁', '📚', '🎓', '🧠', '💼', '📝', '💡', '🎯', '🏋️', '🍎', '🛒', '💰', '✈️', '🏠', '🎮', '🎵', '❤️', '⭐'];
export const PREFS_DEFAULT = { layout: 'grid', sort: 'updated', font: 'm', open: 'auto' };

let db = load();
const subs = new Set();

function load() {
  const d = store.get('notes');
  return { notes: d?.notes || {}, folders: d?.folders || {}, deleted: d?.deleted || {} };
}
function save() { store.set('notes', db); }
export const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };
function emit() { subs.forEach((fn) => fn()); }
function changed() {
  save();
  emit();
  scheduleSync();
}

const newId = () => (crypto.randomUUID?.() || `${Date.now()}${Math.random()}`).replace(/[^a-z0-9]/gi, '').slice(0, 16);
const norm = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ---------- preferencias ----------

export const prefs = () => ({ ...PREFS_DEFAULT, ...(store.getSettings().notes || {}) });
export function setPrefs(p) {
  store.updateSettings({ notes: { ...prefs(), ...p } });
  emit();
}

// ---------- lectura ----------

export const getNote = (id) => db.notes[id] || null;
export const getFolder = (id) => (id ? db.folders[id] || null : null);
export const folders = () => Object.values(db.folders).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.created - b.created);
export const isEmpty = (n) => !n.title.trim() && !n.body.trim();

/** Primera línea con texto, sin marcas de lista ni de título. */
export function firstLine(body) {
  const line = (body || '').split('\n').find((l) => l.trim()) || '';
  return line.replace(/^\s*(- \[[ xX]\] |[-*•] |#{1,3} |> |\d+\. )/, '').trim();
}
export const noteTitle = (n) => n.title.trim() || firstLine(n.body) || 'Nota sin título';

/** Progreso de las casillas "- [ ]" de una nota. */
export function checklist(n) {
  const all = (n.body || '').match(/^\s*- \[[ xX]\] /gm) || [];
  return { total: all.length, done: all.filter((x) => /\[[xX]\]/.test(x)).length };
}

/** Notas de una carpeta ('all', 'none' o id), filtradas por texto y ordenadas (fijadas primero). */
export function listNotes({ folder = 'all', q = '', sort } = {}) {
  const by = sort || prefs().sort;
  const needle = norm(q.trim());
  let list = Object.values(db.notes);
  if (folder === 'none') list = list.filter((n) => !db.folders[n.folder]);
  else if (folder !== 'all') list = list.filter((n) => n.folder === folder);
  if (needle) list = list.filter((n) => norm(`${n.title}\n${n.body}`).includes(needle));
  const cmp = {
    updated: (a, b) => b.updated - a.updated,
    created: (a, b) => b.created - a.created,
    title: (a, b) => noteTitle(a).localeCompare(noteTitle(b), 'es', { sensitivity: 'base' }),
  }[by] || ((a, b) => b.updated - a.updated);
  return list.sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || cmp(a, b));
}

export function counts() {
  const c = { all: 0, none: 0 };
  for (const n of Object.values(db.notes)) {
    c.all++;
    if (db.folders[n.folder]) c[n.folder] = (c[n.folder] || 0) + 1;
    else c.none++;
  }
  return c;
}

// ---------- escritura ----------

export function createNote(p = {}) {
  const t = Date.now();
  const n = { id: newId(), title: '', body: '', folder: '', color: '', pinned: false, created: t, updated: t, ...p };
  db.notes[n.id] = n;
  changed();
  return n.id;
}

export function updateNote(id, patch) {
  const n = db.notes[id];
  if (!n) return;
  Object.assign(n, patch, { updated: Date.now() });
  changed();
}

/** Borra y devuelve la nota (para poder deshacer). */
export function deleteNote(id, { silent = false } = {}) {
  const n = db.notes[id];
  if (!n) return null;
  delete db.notes[id];
  if (!silent) db.deleted[id] = Date.now();
  changed();
  return n;
}

export function restoreNote(n) {
  delete db.deleted[n.id];
  db.notes[n.id] = { ...n, updated: Date.now() };
  changed();
}

export function duplicateNote(id) {
  const n = db.notes[id];
  if (!n) return null;
  const { id: _old, ...rest } = n;
  return createNote({ ...rest, title: n.title ? `${n.title} (copia)` : '', pinned: false, created: Date.now(), updated: Date.now() });
}

export function createFolder({ name, emoji = '📁', color = '' }) {
  const t = Date.now();
  const f = { id: newId(), name: name.trim() || 'Carpeta', emoji, color, order: folders().length, created: t, updated: t };
  db.folders[f.id] = f;
  changed();
  return f.id;
}

export function updateFolder(id, patch) {
  const f = db.folders[id];
  if (!f) return;
  Object.assign(f, patch, { updated: Date.now() });
  changed();
}

/** Borra la carpeta; sus notas pasan a "Sin carpeta" (no se borran). */
export function deleteFolder(id) {
  if (!db.folders[id]) return;
  const t = Date.now();
  for (const n of Object.values(db.notes)) if (n.folder === id) Object.assign(n, { folder: '', updated: t });
  delete db.folders[id];
  db.deleted[id] = t;
  changed();
}

/** Mueve una carpeta una posición antes (-1) o después (+1). */
export function moveFolder(id, dir) {
  const list = folders();
  const i = list.findIndex((f) => f.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  const t = Date.now();
  list.forEach((f, k) => { if (f.order !== k) Object.assign(db.folders[f.id], { order: k, updated: t }); });
  changed();
}

// ---------- copia de seguridad ----------

export const snapshot = () => structuredClone(db);
/** Mezcla datos de otra copia (importar JSON) sin duplicar. */
export function mergeIn(data) {
  const before = Object.keys(db.notes).length;
  db = merge(db, data);
  changed();
  return Object.keys(db.notes).length - before;
}

export function merge(a, b) {
  const out = { notes: {}, folders: {}, deleted: {} };
  const cutoff = Date.now() - TOMBSTONE_DAYS * 864e5;
  for (const src of [a?.deleted || {}, b?.deleted || {}]) {
    for (const [id, t] of Object.entries(src)) if (t > cutoff) out.deleted[id] = Math.max(out.deleted[id] || 0, t);
  }
  for (const k of ['notes', 'folders']) {
    const A = a?.[k] || {};
    const B = b?.[k] || {};
    for (const id of new Set([...Object.keys(A), ...Object.keys(B)])) {
      const x = A[id];
      const y = B[id];
      const win = !x ? y : !y ? x : (y.updated > x.updated ? y : x);
      if ((out.deleted[id] || 0) >= win.updated) continue;
      out[k][id] = structuredClone(win);
    }
  }
  return out;
}

/** Representación estable para saber si dos copias son iguales. */
function canon(d) {
  const sorted = (o) => Object.keys(o || {}).sort().map((k) => [k, o[k]]);
  return JSON.stringify([sorted(d?.notes), sorted(d?.folders), sorted(d?.deleted)]);
}

// ---------- sincronización con Google Drive ----------

let conf = store.get('notesSync', { enabled: false, fileId: null, lastSync: 0 });
let state = { state: 'idle', msg: '' };
let running = null;
let again = false;
let timer = null;

function saveConf(patch) {
  conf = { ...conf, ...patch };
  store.set('notesSync', conf);
}
function setState(s, msg = '') {
  state = { state: s, msg };
  emit();
}

/** ¿Tenemos permiso de Drive? (en demo, un Drive falso) */
export const driveAvailable = () => store.DEMO || (auth.status() === 'signedIn' && auth.hasScope(auth.DRIVE_SCOPE));
export const syncInfo = () => ({ ...conf, ...state, available: driveAvailable() });

export function setDriveEnabled(on) {
  saveConf({ enabled: !!on });
  setState('idle');
  if (on) syncNow();
}

/** Al cerrar sesión: olvidar el archivo de esa cuenta (las notas se quedan en el móvil). */
export function forgetDriveFile() { saveConf({ fileId: null, lastSync: 0 }); }

function scheduleSync() {
  clearTimeout(timer);
  if (conf.enabled) timer = setTimeout(syncNow, 2000);
}

export function syncNow() {
  if (!conf.enabled || !driveAvailable()) return Promise.resolve();
  if (running) { again = true; return running; }
  running = run().finally(() => {
    running = null;
    if (again) { again = false; syncNow(); }
  });
  return running;
}

async function run() {
  if (!navigator.onLine) { setState('offline'); return; }
  setState('syncing');
  try {
    let file = conf.fileId ? { id: conf.fileId } : await drive.findFile(FILE);
    let remote = null;
    if (file) {
      try {
        remote = await drive.readFile(file.id);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 404)) throw e;
        file = await drive.findFile(FILE); // el archivo guardado ya no existe: buscarlo de nuevo
        remote = file ? await drive.readFile(file.id) : null;
      }
    }
    const merged = merge(db, remote);
    if (canon(merged) !== canon(db)) {
      db = merged;
      save();
    }
    if (!remote || canon(merged) !== canon(remote)) {
      const payload = { app: 'tracker-notes', version: 1, savedAt: new Date().toISOString(), ...merged };
      file = file ? await drive.updateFile(file.id, payload) : await drive.createFile(FILE, payload);
    }
    saveConf({ fileId: file.id, lastSync: Date.now() });
    setState('ok');
  } catch (e) {
    console.warn('Notas · Drive:', e);
    // Un fallo de red: las notas siguen guardadas en el móvil y se suben en el siguiente intento.
    if (e instanceof TypeError) setState('offline', navigator.onLine ? e.message : '');
    else if (e instanceof ApiError && /accessNotConfigured|SERVICE_DISABLED/i.test(`${e.reason} ${e.message}`)) {
      setState('error', 'La Google Drive API no está activada en tu proyecto de Google Cloud (mira el README).');
    } else if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
      setState('auth', 'Falta el permiso de Google Drive: pulsa "Activar" y marca la casilla de Drive.');
    } else if (e instanceof auth.AuthError) setState('auth', e.message);
    else setState('error', e.message);
  }
}

/** Sincroniza al abrir, al recuperar la conexión, al volver a la app y cada 5 min. */
export function start() {
  syncNow();
  window.addEventListener('online', () => syncNow());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - conf.lastSync > 60_000) syncNow();
  });
  setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 5 * 60_000);
  // Si otra pestaña cambia las notas, recargarlas.
  window.addEventListener('storage', (e) => { if (e.key?.endsWith('notes')) { db = load(); emit(); } });
}
