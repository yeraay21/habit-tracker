// Notificaciones propias (Web Push). La app calcula el plan de avisos (pushplan.js) y lo sube
// al servidor de avisos (push/worker.js, un Cloudflare Worker tuyo), que los envía aunque la
// app esté cerrada. Aquí: activar/desactivar, subir el plan y limpiar avisos ya resueltos.
import * as store from './store.js';
import * as sync from './sync.js';
import { buildPlan, pushConf } from './pushplan.js';
import { TZ } from './model.js';

const cfg = () => store.getSettings().push || {};
const save = (patch) => store.updateSettings({ push: { ...cfg(), ...patch } });

export const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** 'unsupported' | 'off' | 'blocked' (permiso retirado) | 'on' */
export function state() {
  if (!supported()) return 'unsupported';
  if (!cfg().on) return 'off';
  return Notification.permission === 'granted' ? 'on' : 'blocked';
}
export const lastUpload = () => store.get('pushLast', null);

export const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');

/** Deja la URL como "https://nombre.cuenta.workers.dev" o lanza un error explicando qué falla. */
export function cleanUrl(raw) {
  let u = String(raw || '').trim().replace(/\/+$/, '');
  if (u && !/^https?:\/\//.test(u)) u = `https://${u}`;
  if (!/^https:\/\/[a-z0-9.-]+\.workers\.dev$/i.test(u) && !/^http:\/\/localhost:8787$/.test(u)) {
    throw new Error('La URL debe ser la de tu Worker: https://tracker-push.TU-CUENTA.workers.dev');
  }
  return u;
}

async function api(path, { method = 'POST', body, url = cfg().url, key = cfg().key } = {}) {
  let res;
  try {
    res = await fetch(url + path, {
      method,
      headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('No se pudo conectar con el servidor de avisos');
  }
  if (res.status === 401) throw new Error('El servidor no acepta esta clave (ya tiene otra: copia la del otro dispositivo)');
  if (!res.ok) throw new Error(`Servidor de avisos: error ${res.status}`);
  return res.json();
}

const keyBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const sameKey = (sub, bytes) => {
  const cur = new Uint8Array(sub.options.applicationServerKey || []);
  return cur.length === bytes.length && cur.every((b, i) => b === bytes[i]);
};

/** Suscribe este dispositivo (o reutiliza la suscripción) y la registra en el servidor. */
async function subscribe(url, key) {
  const { key: vapid } = await api('/vapid', { method: 'GET', url, key });
  const bytes = keyBytes(vapid);
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub, bytes)) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
  const old = cfg().endpoint;
  await api('/subscribe', { url, key, body: { sub: sub.toJSON(), old: old !== sub.endpoint ? old : undefined } });
  return sub.endpoint;
}

/** Pide permiso, suscribe el dispositivo y sube el primer plan. */
export async function enable(rawUrl, key) {
  if (!supported()) throw new Error('Este navegador no admite notificaciones push');
  const url = cleanUrl(rawUrl);
  if ((key || '').length < 20) throw new Error('La clave debe tener al menos 20 caracteres');
  if ((await Notification.requestPermission()) !== 'granted') {
    throw new Error('Permiso denegado. Actívalo en los ajustes del sitio (candado de la barra de direcciones)');
  }
  const endpoint = await subscribe(url, key);
  save({ url, key, endpoint, on: true });
  store.del('pushLast');
  await upload(true);
}

export async function disable() {
  const c = cfg();
  try {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (sub) {
      await api('/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => {});
      await sub.unsubscribe();
    }
  } catch { /* se desactiva igualmente en local */ }
  save({ ...c, on: false, endpoint: null });
  sync.refresh(); // los avisos de Google Calendar vuelven si estaban silenciados
}

/** Envía una notificación de prueba a todos tus dispositivos. */
export async function test() {
  const r = await api('/test');
  if (!r.codes.length) throw new Error('El servidor no tiene ningún dispositivo suscrito');
  if (!r.ok) throw new Error(`El servicio de push respondió ${r.codes.join(', ')}`);
}

export const serverStatus = () => api('/status', { method: 'GET' });

// ---------- subir el plan ----------

/** Huella corta de un texto (para no subir dos veces el mismo plan). */
function hash(s) {
  let x = 5381;
  for (let i = 0; i < s.length; i++) x = ((x * 33) ^ s.charCodeAt(i)) >>> 0;
  return `${s.length}.${x}`;
}

let timer = null;
export function schedule() {
  if (!cfg().on) return;
  clearTimeout(timer);
  timer = setTimeout(() => upload().catch(() => {}), 1500);
}

async function upload(force = false) {
  if (state() !== 'on') return;
  const born = store.get('pushBorn', {});
  const plan = buildPlan({ events: sync.getView().events, conf: pushConf(store.getSettings()), now: Date.now(), born, tz: TZ });
  store.set('pushBorn', born);
  closeResolved(plan);
  const sig = hash(JSON.stringify(plan));
  const last = lastUpload();
  if (!force && last?.ok && last.sig === sig && Date.now() - last.at < 12 * 3600_000) return;
  if (!navigator.onLine) return;
  try {
    await api('/plan', { method: 'PUT', body: plan });
    store.set('pushLast', { ok: true, sig, at: Date.now(), notes: plan.notes.length });
  } catch (e) {
    store.set('pushLast', { ok: false, at: Date.now(), err: e.message });
    throw e;
  }
}

/** Quita de la bandeja los avisos de cosas ya hechas o que han cambiado (el siguiente saldrá al día). */
async function closeResolved(plan) {
  try {
    const reg = await navigator.serviceWorker.ready;
    const byId = new Map(plan.notes.map((n) => [n.id, n]));
    for (const n of await reg.getNotifications()) {
      const d = n.data || {};
      if (!d.id || d.id === 'test') continue;
      const cur = byId.get(d.id);
      if (!cur || cur.t !== d.t || cur.b !== d.b) n.close();
    }
  } catch { /* sin service worker (p. ej. navegación privada) */ }
}

/** Arranque: mantener la suscripción viva y el plan al día con cada cambio. */
export function start() {
  sync.subscribe(schedule);
  window.addEventListener('online', schedule);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') schedule(); });
  if (state() !== 'on') return;
  // El navegador puede renovar la suscripción por su cuenta: se vuelve a registrar si cambió.
  navigator.serviceWorker.ready
    .then((reg) => reg.pushManager.getSubscription())
    .then((sub) => (sub?.endpoint === cfg().endpoint ? null : subscribe(cfg().url, cfg().key).then((endpoint) => save({ endpoint }))))
    .catch(() => {});
  schedule();
}
