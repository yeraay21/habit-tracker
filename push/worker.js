// Servidor de avisos de Tracker: un Cloudflare Worker gratuito, sin dependencias.
//
// La app le sube un "plan" (lista de avisos con su hora y su insistencia) y este Worker,
// con un cron cada minuto, envía por Web Push los que tocan. No sabe nada de Google Calendar.
//
// Claves en KV (cada una la escribe un solo lado, para que no se pisen):
//   vapid  claves del servidor para firmar los push (se generan solas la primera vez)
//   auth   { hash, act, origin }  hash de la clave de la app (la primera que llega se queda
//          como dueña), token para los botones de la notificación y la URL de este Worker
//   subs   suscripciones push de tus dispositivos        (escribe la app)
//   plan   { tz, quiet:[min,min], notes:[...] }           (escribe la app)
//   mute   { idAviso: hastaCuándo }  "Posponer"            (escribe la notificación)
//   sent   { idAviso: últimoEnvío }                       (escribe el cron)
//
// Aviso (note): { id, t, b, tag, key, url, first, every, until, q, st, si, sn }
//   first/until en ms; every en minutos (0 = una sola vez); q=1 respeta las horas de silencio.

const enc = new TextEncoder();
const MAX_PER_TICK = 20; // el plan gratuito permite 50 peticiones salientes por ejecución

export const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let o = 0;
  for (const p of parts) { out.set(new Uint8Array(p.buffer || p, p.byteOffset || 0, p.byteLength), o); o += p.byteLength; }
  return out;
}

// ---------- cifrado Web Push (RFC 8291, aes128gcm) ----------

async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}

/** Cifra `plain` (Uint8Array) para una suscripción. `fixed` solo se usa en las pruebas. */
export async function encryptPayload(p256dh, auth, plain, fixed = {}) {
  const uaPub = unb64u(p256dh);
  const local = fixed.keys || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(unb64u(auth), secret, concat(enc.encode('WebPush: info\0'), uaPub, asPub), 32);
  const salt = fixed.salt || crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(plain, new Uint8Array([2])));
  const head = new Uint8Array(21);
  head.set(salt);
  new DataView(head.buffer).setUint32(16, 4096);
  head[20] = asPub.length;
  return concat(head, asPub, new Uint8Array(ct));
}

// ---------- VAPID (RFC 8292) ----------

async function vapidKeys(env) {
  let v = await env.KV.get('vapid', 'json');
  if (!v) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    v = { jwk: await crypto.subtle.exportKey('jwk', kp.privateKey), pub: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)) };
    await env.KV.put('vapid', JSON.stringify(v));
  }
  return v;
}

export async function vapidHeader(v, endpoint, subject, now = Date.now()) {
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${v.pub}`;
}

/** Envía un push. Devuelve el código HTTP del servicio (201 = aceptado, 404/410 = suscripción muerta). */
async function sendPush(v, sub, payload, subject, ttl) {
  try {
    const body = await encryptPayload(sub.keys.p256dh, sub.keys.auth, enc.encode(JSON.stringify(payload)));
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: await vapidHeader(v, sub.endpoint, subject),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(ttl),
        Urgency: 'high',
      },
      body,
    });
    return res.status;
  } catch (e) {
    console.log('push', e.message);
    return 0;
  }
}

// ---------- qué avisos tocan ----------

function inQuiet(plan, now) {
  const [s, e] = plan.quiet || [0, 0];
  if (s === e) return false;
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: plan.tz || 'Europe/Madrid', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now));
  const m = Number(p.find((x) => x.type === 'hour').value) * 60 + Number(p.find((x) => x.type === 'minute').value);
  return s < e ? m >= s && m < e : m >= s || m < e;
}

/** Avisos que hay que enviar ahora. Función pura (se prueba con Node). */
export function dueNotes(plan, sent, mute, now) {
  const quiet = inQuiet(plan, now);
  return (plan.notes || []).filter((n) => {
    if (now < n.first || (n.until && now >= n.until)) return false;
    if (n.q && quiet) return false;
    const m = mute[n.id] || 0;
    if (m > now) return false;
    const last = sent[n.id];
    if (last == null) return true;
    if (m && last < m) return true; // se pospuso y ya ha pasado el plazo
    return n.every > 0 && now - last >= n.every * 60000 - 20000; // margen por si el cron se retrasa
  });
}

async function tick(env, now = Date.now()) {
  const [plan, subs0] = await Promise.all([env.KV.get('plan', 'json'), env.KV.get('subs', 'json')]);
  if (!plan?.notes?.length || !subs0?.length) return;
  const [sent0, mute, auth, v] = await Promise.all([env.KV.get('sent', 'json'), env.KV.get('mute', 'json'), env.KV.get('auth', 'json'), vapidKeys(env)]);
  const sent = sent0 || {};
  const due = dueNotes(plan, sent, mute || {}, now).slice(0, MAX_PER_TICK);
  if (!due.length) return;

  const dead = new Set();
  for (const n of due) {
    const { first, every, until, q, ...show } = n;
    const payload = { ...show, u: auth?.origin, k: auth?.act };
    const ttl = every ? Math.min(every * 60, 4 * 3600) : 3600;
    const codes = await Promise.all(subs0.map((s) => (dead.has(s.endpoint) ? 410 : sendPush(v, s, payload, auth?.origin || 'https://workers.dev', ttl))));
    codes.forEach((c, i) => { if (c === 404 || c === 410) dead.add(subs0[i].endpoint); });
    // Si ningún dispositivo lo aceptó por un fallo temporal, se reintenta en el siguiente minuto.
    if (codes.some((c) => c >= 200 && c < 300) || codes.every((c) => c === 404 || c === 410)) sent[n.id] = now;
  }
  const ids = new Set(plan.notes.map((n) => n.id));
  for (const id of Object.keys(sent)) if (!ids.has(id)) delete sent[id];
  await env.KV.put('sent', JSON.stringify(sent));
  if (dead.size) await env.KV.put('subs', JSON.stringify(subs0.filter((s) => !dead.has(s.endpoint))));
}

// ---------- API para la app ----------

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...CORS } });

/** 'owner' (la app), 'act' (botones de una notificación) o null. La primera clave que llega se queda como dueña. */
async function role(req, env) {
  const tok = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (tok.length < 20) return null;
  const hash = b64u(await crypto.subtle.digest('SHA-256', enc.encode(tok)));
  const a = await env.KV.get('auth', 'json');
  if (!a) {
    await env.KV.put('auth', JSON.stringify({ hash, act: b64u(crypto.getRandomValues(new Uint8Array(24))), origin: new URL(req.url).origin }));
    return 'owner';
  }
  if (hash === a.hash) return 'owner';
  return tok === a.act ? 'act' : null;
}

async function handle(req, env) {
  const { pathname } = new URL(req.url);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method === 'GET' && pathname === '/') return json({ ok: true, app: 'tracker-push' });
  if (req.method === 'GET' && pathname === '/vapid') return json({ key: (await vapidKeys(env)).pub });

  const who = await role(req, env);
  if (!who) return json({ error: 'clave incorrecta' }, 401);
  const body = req.method === 'GET' ? {} : await req.json().catch(() => ({}));

  if (pathname === '/snooze' && req.method === 'POST') {
    const now = Date.now();
    const mute = (await env.KV.get('mute', 'json')) || {};
    for (const [id, t] of Object.entries(mute)) if (t < now - 86400000) delete mute[id];
    mute[String(body.id).slice(0, 200)] = now + Math.min(Math.max(Number(body.min) || 60, 5), 1440) * 60000;
    await env.KV.put('mute', JSON.stringify(mute));
    return json({ ok: true });
  }
  if (who !== 'owner') return json({ error: 'no permitido' }, 403);

  if (pathname === '/subscribe' && req.method === 'POST') {
    const s = body.sub;
    if (!/^https:\/\//.test(s?.endpoint || '') || !s.keys?.p256dh || !s.keys?.auth) return json({ error: 'suscripción no válida' }, 400);
    const subs = ((await env.KV.get('subs', 'json')) || []).filter((x) => x.endpoint !== s.endpoint && x.endpoint !== body.old);
    subs.push({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } });
    await env.KV.put('subs', JSON.stringify(subs.slice(-5)));
    return json({ ok: true, devices: Math.min(subs.length, 5) });
  }
  if (pathname === '/unsubscribe' && req.method === 'POST') {
    const subs = ((await env.KV.get('subs', 'json')) || []).filter((x) => x.endpoint !== body.endpoint);
    await env.KV.put('subs', JSON.stringify(subs));
    return json({ ok: true, devices: subs.length });
  }
  if (pathname === '/plan' && req.method === 'PUT') {
    if (!Array.isArray(body.notes)) return json({ error: 'plan no válido' }, 400);
    await env.KV.put('plan', JSON.stringify({ tz: body.tz, quiet: body.quiet, notes: body.notes.slice(0, 500) }));
    return json({ ok: true, notes: body.notes.length });
  }
  if (pathname === '/test' && req.method === 'POST') {
    const [subs, auth, v] = await Promise.all([env.KV.get('subs', 'json'), env.KV.get('auth', 'json'), vapidKeys(env)]);
    const payload = { id: 'test', tag: 'test', t: 'Tracker · prueba', b: 'Si lees esto, los avisos funcionan ✓', url: '#ajustes' };
    const codes = await Promise.all((subs || []).map((s) => sendPush(v, s, payload, auth.origin, 600)));
    return json({ ok: codes.some((c) => c >= 200 && c < 300), codes });
  }
  if (pathname === '/status' && req.method === 'GET') {
    const [subs, plan, sent] = await Promise.all([env.KV.get('subs', 'json'), env.KV.get('plan', 'json'), env.KV.get('sent', 'json')]);
    const last = Math.max(0, ...Object.values(sent || {}));
    return json({ ok: true, devices: (subs || []).length, notes: (plan?.notes || []).length, lastSent: last });
  }
  return json({ error: 'ruta desconocida' }, 404);
}

export default {
  async fetch(req, env) {
    try {
      return await handle(req, env);
    } catch (e) {
      return json({ error: e.message }, 500);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(tick(env, event.scheduledTime || Date.now()));
  },
};
