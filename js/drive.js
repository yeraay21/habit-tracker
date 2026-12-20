// Cliente mínimo de Google Drive para la copia de las notas.
// Solo usa la carpeta oculta "appDataFolder": privada de esta app, no aparece en tu Drive
// y la app no puede ver ningún otro archivo tuyo (permiso drive.appdata).
import { getAccessToken } from './auth.js';
import { ApiError } from './gcal.js';

const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

async function call(url, opts = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getAccessToken({ force: attempt > 0 });
    const res = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
    if (res.status === 401 && attempt === 0) continue;
    if (!res.ok) {
      const err = (await res.json().catch(() => null))?.error;
      throw new ApiError(res.status, err?.message || res.statusText, err?.errors?.[0]?.reason || err?.status || '');
    }
    return res;
  }
}

const real = {
  /** { id, modifiedTime } o null */
  async findFile(name) {
    const q = encodeURIComponent(`name='${name}' and trashed=false`);
    const res = await call(`${API}?spaces=appDataFolder&q=${q}&fields=files(id,modifiedTime)&orderBy=modifiedTime desc&pageSize=5`);
    return (await res.json()).files?.[0] || null;
  },
  async readFile(id) {
    return (await call(`${API}/${encodeURIComponent(id)}?alt=media`)).json();
  },
  async createFile(name, data) {
    const b = `trk${Date.now()}`;
    const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: ['appDataFolder'] })}\r\n`
      + `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(data)}\r\n--${b}--`;
    const res = await call(`${UPLOAD}?uploadType=multipart&fields=id,modifiedTime`, {
      method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body,
    });
    return res.json();
  },
  async updateFile(id, data) {
    const res = await call(`${UPLOAD}/${encodeURIComponent(id)}?uploadType=media&fields=id,modifiedTime`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(data),
    });
    return res.json();
  },
};

let impl = real;
/** En modo demo se sustituye por un Drive falso (mock.js). */
export function useMock(fake) { impl = fake; }

export const findFile = (name) => impl.findFile(name);
export const readFile = (id) => impl.readFile(id);
export const createFile = (name, data) => impl.createFile(name, data);
export const updateFile = (id, data) => impl.updateFile(id, data);
