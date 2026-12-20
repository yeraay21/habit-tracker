// Vista "Notas": buscador, carpetas en una fila deslizable y las notas en cuadrícula o lista.
// También las hojas compartidas con el editor: elegir carpeta, color, editar carpeta y acciones.
import * as notes from '../notes.js';
import { hm, relative, sameDay, addDays } from '../dates.js';
import { h, svg, toast, vibrate, sheet, actionSheet, pressable } from './dom.js';

const ui = { folder: 'all', fromList: false };
let listBox = null;

// Se crea una sola vez para que no pierda lo escrito al repintar la vista.
const search = h('input', {
  class: 'input note-search', type: 'search', 'data-keep': '1', autocomplete: 'off', enterkeyhint: 'search',
  placeholder: 'Buscar en tus notas…', 'aria-label': 'Buscar en las notas', oninput: () => fillList(),
});

const ICONS = {
  grid: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/></svg>',
  list: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="5" rx="2"/><rect x="4" y="14" width="16" height="5" rx="2"/></svg>',
};

/** Carpeta para una nota nueva ('' si estás en "Todas" o "Sin carpeta"). */
export const currentFolder = () => (notes.getFolder(ui.folder) ? ui.folder : '');
/** ¿Se abrió el editor desde la lista? (entonces "volver" es un simple atrás) */
export function takeFromList() { const v = ui.fromList; ui.fromList = false; return v; }

export function openNote(id) {
  ui.fromList = true;
  location.hash = `#nota=${encodeURIComponent(id)}`;
}

/** Crea una nota vacía en la carpeta actual y abre el editor. */
export function newNote({ replace = false } = {}) {
  vibrate();
  const id = notes.createNote({ folder: currentFolder() });
  if (replace) location.replace(`#nota=${encodeURIComponent(id)}`);
  else openNote(id);
}

export function renderNotes(root) {
  if (ui.folder !== 'all' && ui.folder !== 'none' && !notes.getFolder(ui.folder)) ui.folder = 'all';
  const p = notes.prefs();
  const f = notes.getFolder(ui.folder);
  const c = notes.counts();

  const layoutBtn = h('button', {
    class: 'icon-btn', type: 'button', 'aria-label': p.layout === 'grid' ? 'Ver en lista' : 'Ver en cuadrícula',
    onclick: () => notes.setPrefs({ layout: p.layout === 'grid' ? 'list' : 'grid' }),
  }, svg(p.layout === 'grid' ? ICONS.list : ICONS.grid));

  const row = folderRow(c);
  root.append(
    h('div', { class: 'topline' }, h('span', { class: 'eyebrow' }, 'Notas'), driveChip()),
    h('header', { class: 'head' },
      h('h1', { class: 'title-l' }, f ? `${f.emoji} ${f.name}` : ui.folder === 'none' ? 'Sin carpeta' : 'Notas'),
      h('div', { class: 'head-actions' }, h('span', { class: 'eyebrow' }, plural(f ? c[f.id] || 0 : ui.folder === 'none' ? c.none : c.all)), layoutBtn)),
    search,
    row,
    listBox = h('div', { class: 'notes-box' }),
  );
  // La fila de carpetas conserva su desplazamiento aunque la vista se repinte.
  row.scrollLeft = ui.rowLeft || 0;
  row.addEventListener('scroll', () => { ui.rowLeft = row.scrollLeft; }, { passive: true });
  fillList();
}

const plural = (n) => `${n} nota${n === 1 ? '' : 's'}`;

function rerender() {
  const root = document.getElementById('view');
  root.replaceChildren();
  renderNotes(root);
}

function selectFolder(id) {
  vibrate(5);
  ui.folder = ui.folder === id && id !== 'all' ? 'all' : id;
  rerender();
  document.querySelector('.folder-chip.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
}

function folderRow(c) {
  const list = notes.folders();
  const chip = (id, emoji, name, n, f) => pressable(
    h('button', { class: `folder-chip${ui.folder === id ? ' on' : ''}${f?.color ? ` c-${f.color}` : ''}`, type: 'button', role: 'tab', 'aria-selected': String(ui.folder === id) },
      h('span', { class: 'fc-emoji', 'aria-hidden': 'true' }, emoji), name, h('b', null, String(n || 0))),
    () => selectFolder(id),
    f ? () => folderActions(f) : null,
  );
  return h('div', { class: 'folder-row', role: 'tablist', 'aria-label': 'Carpetas' },
    chip('all', '🗂️', 'Todas', c.all),
    list.map((f) => chip(f.id, f.emoji, f.name, c[f.id], f)),
    list.length && c.none ? chip('none', '📄', 'Sin carpeta', c.none) : null,
    h('button', { class: 'folder-chip add', type: 'button', onclick: () => editFolder(null, (id) => { ui.folder = id; rerender(); }) }, '+ Carpeta'));
}

function fillList() {
  if (!listBox) return;
  const q = search.value.trim();
  const p = notes.prefs();
  const list = notes.listNotes({ folder: ui.folder, q });
  const showFolder = ui.folder === 'all' || !!q;
  const grid = (arr) => h('div', { class: `notes-${p.layout}` }, arr.map((n) => noteCard(n, showFolder)));
  listBox.replaceChildren();

  if (!list.length) {
    const f = notes.getFolder(ui.folder);
    listBox.append(h('div', { class: 'empty notes-empty' },
      q ? `Nada coincide con "${q}".`
        : f ? `"${f.name}" está vacía. Pulsa + para escribir la primera nota.`
          : 'Aún no tienes notas. Pulsa + para empezar: apuntes del TFG, ideas, listas de la compra…'));
    return;
  }
  if (q) listBox.append(h('p', { class: 'hint' }, `${list.length} resultado${list.length === 1 ? '' : 's'}`));
  const pinned = list.filter((n) => n.pinned);
  const rest = list.filter((n) => !n.pinned);
  if (pinned.length && rest.length && !q) {
    listBox.append(h('h2', { class: 'section-h' }, 'Fijadas'), grid(pinned), h('h2', { class: 'section-h' }, 'Otras'), grid(rest));
  } else {
    listBox.append(grid(list));
  }
}

/** Fragmento de la nota para la tarjeta, con las casillas como ☐/☑. */
function snippet(n) {
  const lines = (n.body || '').split('\n');
  if (!n.title.trim()) {
    const i = lines.findIndex((l) => l.trim());
    if (i >= 0) lines.splice(i, 1); // esa línea ya hace de título
  }
  return lines
    .map((l) => l.replace(/^\s*- \[ \] /, '☐ ').replace(/^\s*- \[[xX]\] /, '☑ ').replace(/^\s*[-*•] /, '• ').replace(/^#{1,3} /, '').replace(/\*\*/g, ''))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 280);
}

export function shortDate(ts) {
  const d = new Date(ts);
  const now = new Date();
  if (sameDay(d, now)) return hm(d);
  if (sameDay(d, addDays(now, -1))) return 'Ayer';
  if (now - d < 6 * 864e5) return d.toLocaleDateString('es-ES', { weekday: 'short' }).replace('.', '');
  return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) }).replace('.', '');
}

function noteCard(n, showFolder) {
  const f = notes.getFolder(n.folder);
  const cl = notes.checklist(n);
  const snip = snippet(n);
  const card = h('button', { class: `note-card${n.color ? ` c-${n.color}` : ''}`, type: 'button' },
    h('div', { class: 'note-card-title' }, n.pinned ? h('span', { class: 'pin', 'aria-label': 'Fijada' }, '📌 ') : null, notes.noteTitle(n)),
    snip ? h('div', { class: 'note-card-body' }, snip) : null,
    h('div', { class: 'note-card-meta' },
      cl.total ? h('span', { class: `tag${cl.done === cl.total ? ' done' : ''}` }, `☑ ${cl.done}/${cl.total}`) : null,
      showFolder && f ? h('span', null, `${f.emoji} ${f.name}`) : null,
      h('span', { class: 'note-card-date' }, shortDate(n.updated))));
  return pressable(card, () => openNote(n.id), () => noteActions(n));
}

/** Chip de estado de la copia en Drive; al tocarlo lleva a Ajustes o sincroniza. */
function driveChip() {
  const s = notes.syncInfo();
  let state = s.state;
  let text;
  if (!s.enabled) { state = 'idle'; text = 'Solo en este móvil'; }
  else if (!s.available) { state = 'auth'; text = 'Falta permiso de Drive'; }
  else text = {
    syncing: 'Guardando en Drive…',
    ok: `En Drive · ${relative(new Date(s.lastSync)).replace('ahora', 'ahora mismo')}`,
    offline: 'Sin conexión · guardadas aquí',
    error: 'Error con Drive',
    auth: 'Falta permiso de Drive',
    idle: s.lastSync ? `En Drive · ${relative(new Date(s.lastSync))}` : 'Drive pendiente',
  }[state] || 'Drive';
  return h('button', {
    class: 'sync', type: 'button', 'data-state': state, title: s.msg || '',
    onclick: () => (s.enabled && s.available && state !== 'error' ? notes.syncNow() : (location.hash = '#ajustes')),
  }, h('span', { class: 'dot' }), text);
}

// ---------- hojas compartidas con el editor ----------

export function folderLabel(id) {
  const f = notes.getFolder(id);
  return f ? `${f.emoji} ${f.name}` : 'Sin carpeta';
}

/** Menú de una nota (mantener pulsado en la lista, o "⋯" en el editor). */
export function noteActions(n, { onDeleted } = {}) {
  actionSheet(notes.noteTitle(n), `${folderLabel(n.folder)} · editada ${shortDate(n.updated).toLowerCase()}`, [
    !onDeleted && { label: 'Abrir', run: () => openNote(n.id) },
    { label: n.pinned ? 'Quitar de fijadas' : 'Fijar arriba', hint: '📌', run: () => { notes.updateNote(n.id, { pinned: !n.pinned }); toast(n.pinned ? 'Ya no está fijada' : 'Fijada arriba'); } },
    { label: 'Mover a carpeta…', hint: folderLabel(n.folder), run: () => pickFolder(n.folder, (fid) => { notes.updateNote(n.id, { folder: fid }); toast(`Movida a ${folderLabel(fid)}`); }) },
    { label: 'Color…', run: () => pickColor(n.color, (c) => notes.updateNote(n.id, { color: c })) },
    { label: 'Duplicar', run: () => { notes.duplicateNote(n.id); toast('Nota duplicada'); } },
    { label: 'Copiar texto', run: () => copyNote(n) },
    navigator.share && { label: 'Compartir…', run: () => navigator.share({ title: notes.noteTitle(n), text: noteText(n) }).catch(() => {}) },
    { label: 'Eliminar', danger: true, run: () => { deleteWithUndo(n.id); onDeleted?.(); } },
  ]);
}

const noteText = (n) => [n.title.trim(), n.body.trim()].filter(Boolean).join('\n\n');

async function copyNote(n) {
  try {
    await navigator.clipboard.writeText(noteText(n));
    toast('Texto copiado');
  } catch {
    toast('No se pudo copiar');
  }
}

export function deleteWithUndo(id) {
  const n = notes.deleteNote(id);
  if (!n) return;
  vibrate(12);
  toast(`Nota eliminada · ${notes.noteTitle(n)}`, 6000, { action: 'Deshacer', onAction: () => { notes.restoreNote(n); toast('Nota recuperada'); } });
}

/** Elegir carpeta (o crear una nueva al vuelo). */
export function pickFolder(current, onPick) {
  const s = sheet(h('div', null,
    h('h2', { class: 'sheet-h' }, 'Mover a…'),
    h('div', { class: 'action-list' },
      notes.folders().map((f) => h('button', {
        class: 'action-item', type: 'button', onclick: () => { s.close(); onPick(f.id); },
      }, `${f.emoji} ${f.name}`, current === f.id ? h('small', null, '✓ aquí') : null)),
      h('button', { class: 'action-item', type: 'button', onclick: () => { s.close(); onPick(''); } },
        '📄 Sin carpeta', !notes.getFolder(current) ? h('small', null, '✓ aquí') : null),
      h('button', {
        class: 'action-item', type: 'button',
        onclick: () => { s.close(); setTimeout(() => editFolder(null, (id) => onPick(id)), 0); },
      }, '+ Nueva carpeta')),
  ));
}

function swatches(current, onPick) {
  return h('div', { class: 'swatches' }, notes.COLORS.map((c) => h('button', {
    type: 'button', class: `swatch${c.id ? ` c-${c.id}` : ' none'}${c.id === current ? ' on' : ''}`,
    'aria-label': c.label, 'aria-pressed': String(c.id === current), title: c.label,
    onclick: () => onPick(c.id),
  })));
}

export function pickColor(current, onPick) {
  const s = sheet(h('div', null,
    h('h2', { class: 'sheet-h' }, 'Color de la nota'),
    swatches(current, (c) => { s.close(); onPick(c); vibrate(5); })));
}

/** Crear (f = null) o editar una carpeta: nombre, icono y color. */
export function editFolder(f, onSaved) {
  const st = { emoji: f?.emoji || '📁', color: f?.color || '' };
  const name = h('input', {
    class: 'big', value: f?.name || '', maxlength: 40, placeholder: 'p. ej. TFG, Inglés, Compras…', autocomplete: 'off', enterkeyhint: 'done',
    onkeydown: (e) => { if (e.key === 'Enter') save(); },
  });
  const body = h('div');
  const s = sheet(body);

  function save() {
    const n = name.value.trim();
    if (!n) { toast('Ponle un nombre'); name.focus(); return; }
    let id = f?.id;
    if (f) notes.updateFolder(f.id, { name: n, emoji: st.emoji, color: st.color });
    else id = notes.createFolder({ name: n, emoji: st.emoji, color: st.color });
    s.close();
    toast(f ? 'Carpeta guardada' : `Carpeta "${n}" creada`);
    onSaved?.(id);
  }

  function paint() {
    body.replaceChildren(
      h('h2', { class: 'sheet-h' }, f ? 'Editar carpeta' : 'Nueva carpeta'),
      h('label', { class: 'field' }, h('span', null, 'Nombre'), name),
      h('div', { class: 'field' }, h('span', null, 'Icono'),
        h('div', { class: 'emoji-grid' }, notes.EMOJIS.map((e) => h('button', {
          type: 'button', class: e === st.emoji ? 'on' : '', 'aria-pressed': String(e === st.emoji),
          onclick: () => { st.emoji = e; paint(); },
        }, e)))),
      h('div', { class: 'field' }, h('span', null, 'Color'), swatches(st.color, (c) => { st.color = c; paint(); })),
      h('div', { class: 'sheet-actions' },
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => s.close() }, 'Cancelar'),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: save }, 'Guardar')),
    );
  }
  paint();
  if (!f) setTimeout(() => name.focus(), 80);
}

function folderActions(f) {
  const n = notes.counts()[f.id] || 0;
  actionSheet(`${f.emoji} ${f.name}`, `${n} nota${n === 1 ? '' : 's'}`, [
    { label: 'Nueva nota aquí', run: () => { ui.folder = f.id; newNote(); } },
    { label: 'Editar nombre, icono y color', run: () => editFolder(f) },
    { label: 'Mover a la izquierda', hint: '←', run: () => notes.moveFolder(f.id, -1) },
    { label: 'Mover a la derecha', hint: '→', run: () => notes.moveFolder(f.id, +1) },
    {
      label: 'Eliminar carpeta', hint: n ? 'las notas se quedan' : '', danger: true,
      run: () => {
        if (n && !confirm(`¿Eliminar "${f.name}"? Sus ${n} notas pasarán a "Sin carpeta".`)) return;
        if (ui.folder === f.id) ui.folder = 'all';
        notes.deleteFolder(f.id);
        toast('Carpeta eliminada');
      },
    },
  ]);
}
