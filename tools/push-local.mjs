// Servidor de avisos en local, para probar sin desplegar en Cloudflare (sin dependencias).
// Ejecuta el mismo push/worker.js con un KV en memoria y un "cron" cada minuto.
// Uso: node tools/push-local.mjs   ->  en Ajustes, URL del servidor: http://localhost:8787
// Envía push de verdad: sirve para probar las notificaciones en Chrome de escritorio.
import http from 'node:http';
import worker from '../push/worker.js';

const kv = new Map();
const env = {
  KV: {
    get: async (k, type) => (kv.has(k) ? (type === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null),
    put: async (k, v) => { kv.set(k, v); },
  },
};
const port = Number(process.env.PUSH_PORT) || 8787;

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const request = new Request(`http://localhost:${port}${req.url}`, {
    method: req.method,
    headers: req.headers,
    body: ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? undefined : Buffer.concat(chunks),
  });
  const r = await worker.fetch(request, env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
  console.log(new Date().toLocaleTimeString('es-ES'), req.method, req.url, r.status);
}).listen(port, () => console.log(`Servidor de avisos local en http://localhost:${port}`));

setInterval(() => {
  const pending = [];
  worker.scheduled({ scheduledTime: Date.now() }, env, { waitUntil: (p) => pending.push(p) });
  Promise.all(pending).catch((e) => console.warn('cron', e));
}, 60_000);
