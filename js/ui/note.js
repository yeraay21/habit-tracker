// Editor de una nota (#nota=<id>): título, texto con autoguardado y modo lectura.
// Formato sencillo tipo Markdown: "- [ ] " casilla, "- " viñeta, "1. " numerada, "## " título,
// "> " cita, "---" separador, **negrita** y enlaces. En modo lectura las casillas se marcan con un toque.
import * as notes from '../notes.js';
import { relative } from '../dates.js';
import { h, svg, ICON, toast, vibrate } from './dom.js';
import { noteActions, pickFolder, folderLabel, takeFromList } from './notes.js';

const CHECK_RE = /^(\s*)- \[[ xX]\] /;
const BULLET_RE = /^(\s*)[-*•] (?!\[[ xX]\] )/;
const NUM_RE = /^(\s*)\d+\. /;
const HEAD_RE = /^(\s*)#{1,3} /;
const ANY_RE = /^(\s*)(- \[[ xX]\] |[-*•] |\d+\. |#{1,3} )/;

const ICONS = {
  eye: '<svg viewBox="0 0 24 24"><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/></svg>',
  pen: '<svg viewBox="0 0 24 24"><path d="M4 20l4.2-1 10.4-10.4a2 2 0 0 0 0-2.8l-.4-.4a2 2 0 0 0-2.8 0L5 15.8 4 20z"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M9 3.5h6M10 3.5v6l-3 4h10l-3-4v-6M12 13.5v7"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5.5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18.5" cy="12" r="1.4"/></svg>',
};

let ed = null; // editor abierto: { id, pending, timer, mode, unsub, fromList, els }

// Guardar lo pendiente si Android manda la app a segundo plano.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
window.addEventListener('pagehide', () => flush());

export function renderNote(root, id) {
  // Sin animación de entrada: su transform haría que la barra fija y la cabecera pegajosa
  // se colocaran respecto a la nota y no a la pantalla.
  root.classList.remove('enter');
  if (ed && ed.id !== id) closeNote();
  const n = notes.getNote(id);
  if (!n) {
    root.append(
      h('div', { class: 'empty', style: { marginTop: '48px' } }, 'Esta nota ya no existe.'),
      h('p', { style: { textAlign: 'center' } }, h('a', { href: '#notas' }, 'Volver a Notas')));
    return;
  }
  const p = notes.prefs();
  const reopen = ed?.id === id;
  if (!reopen) ed = { id, pending: {}, timer: null, mode: initialMode(n, p), fromList: takeFromList(), unsub: null };
  else flush();

  const title = h('input', {
    class: 'note-title', value: n.title, placeholder: 'Título', maxlength: 160, autocomplete: 'off', enterkeyhint: 'next', 'aria-label': 'Título',
    oninput: () => queue({ title: title.value }),
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); setMode('edit', { focusEnd: false }); body.focus(); } },
  });
  const body = h('textarea', {
    class: `note-body f-${p.font}`, value: n.body, placeholder: 'Escribe aquí… Usa ☐ para listas de casillas.', spellcheck: 'true', 'aria-label': 'Texto de la nota',
    oninput: () => { grow(); queue({ body: body.value }); },
    onbeforeinput: onBeforeInput,
  });
  const view = h('div', { class: `note-view f-${p.font}`, onclick: onViewClick });
  const meta = h('div', { class: 'note-meta' });
  const folderBtn = h('button', {
    class: 'folder-pill', type: 'button', 'aria-label': 'Carpeta',
    onclick: () => pickFolder(cur().folder, (fid) => { notes.updateNote(id, { folder: fid }); toast(`Movida a ${folderLabel(fid)}`); }),
  });
  const modeBtn = h('button', { class: 'icon-btn', type: 'button', onclick: () => setMode(ed.mode === 'edit' ? 'view' : 'edit') });
  const pinBtn = h('button', {
    class: 'icon-btn', type: 'button',
    onclick: () => { const on = !cur().pinned; notes.updateNote(id, { pinned: on }); vibrate(5); toast(on ? 'Fijada arriba' : 'Ya no está fijada'); },
  }, svg(ICONS.pin));
  const moreBtn = h('button', {
    class: 'icon-btn', type: 'button', 'aria-label': 'Más opciones',
    onclick: () => { flush(); noteActions(cur(), { onDeleted: goBack }); },
  }, svg(ICONS.more));

  const tool = (label, aria, fn) => h('button', {
    class: 'tool', type: 'button', 'aria-label': aria,
    // pointerdown + preventDefault: el texto no pierde el foco (el teclado no se cierra).
    onpointerdown: (e) => e.preventDefault(),
    onclick: fn,
  }, label);
  const toolbar = h('div', { class: 'note-toolbar', role: 'toolbar', 'aria-label': 'Formato' },
    tool('☐', 'Casilla', () => togglePrefix('- [ ] ', CHECK_RE)),
    tool('•', 'Viñeta', () => togglePrefix('- ', BULLET_RE)),
    tool('1.', 'Lista numerada', () => togglePrefix('1. ', NUM_RE, true)),
    tool('H', 'Título de sección', () => togglePrefix('## ', HEAD_RE)),
    tool('Listo', 'Terminar de editar', () => { flush(); setMode('view'); }));

  const page = h('div', { class: 'note-page' },
    h('div', { class: 'note-top' },
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Volver a Notas', onclick: goBack }, svg(ICON.prev)),
      folderBtn, h('span', { class: 'note-top-gap' }), modeBtn, pinBtn, moreBtn),
    title, meta, body, view, toolbar);
  root.append(page);

  ed.els = { page, title, body, view, meta, folderBtn, modeBtn, pinBtn, toolbar };
  ed.unsub?.();
  ed.unsub = notes.subscribe(onStoreChange);
  paintTop();
  paintMeta();
  setMode(ed.mode, { focus: !reopen && notes.isEmpty(n) });
}

const cur = () => notes.getNote(ed?.id) || {};

function initialMode(n, p) {
  if (notes.isEmpty(n) || p.open === 'edit') return 'edit';
  if (p.open === 'view') return 'view';
  return notes.checklist(n).total ? 'view' : 'edit'; // automático: las listas se abren para marcar
}

/** Cambios de fuera (Drive, menú ⋯): repintar cabecera sin tocar lo que estás escribiendo. */
function onStoreChange() {
  if (!ed?.els) return;
  if (!notes.getNote(ed.id)) { goBack(); return; }
  paintTop();
}

function paintTop() {
  const n = cur();
  const { page, folderBtn, pinBtn } = ed.els;
  page.className = `note-page${n.color ? ` c-${n.color}` : ''}`;
  folderBtn.textContent = `${folderLabel(n.folder)} ▾`;
  pinBtn.classList.toggle('on', !!n.pinned);
  pinBtn.setAttribute('aria-label', n.pinned ? 'Quitar de fijadas' : 'Fijar arriba');
  pinBtn.setAttribute('aria-pressed', String(!!n.pinned));
}

function paintMeta(saving = false) {
  if (!ed?.els) return;
  const n = cur();
  const text = `${n.title || ''} ${ed.els.body.value}`.trim();
  const words = text ? text.split(/\s+/).length : 0;
  const cl = notes.checklist({ body: ed.els.body.value });
  ed.els.meta.textContent = [
    saving ? 'Guardando…' : `Guardada · ${relative(new Date(n.updated || Date.now())).replace('ahora', 'ahora mismo')}`,
    `${words} palabra${words === 1 ? '' : 's'}`,
    cl.total ? `☑ ${cl.done}/${cl.total}` : null,
  ].filter(Boolean).join(' · ');
}

function setMode(mode, { focus = false, focusEnd = true } = {}) {
  ed.mode = mode;
  const { body, view, toolbar, modeBtn } = ed.els;
  const edit = mode === 'edit';
  body.hidden = !edit;
  toolbar.hidden = !edit;
  view.hidden = edit;
  modeBtn.replaceChildren(svg(edit ? ICONS.eye : ICONS.pen));
  modeBtn.setAttribute('aria-label', edit ? 'Modo lectura' : 'Editar');
  if (edit) {
    grow();
    if (focus) {
      const target = cur().title ? body : ed.els.title;
      target.focus();
      if (focusEnd && target === body) body.setSelectionRange(body.value.length, body.value.length);
    }
  } else {
    if (document.activeElement === body) body.blur();
    paintView();
  }
}

function grow() {
  const { body } = ed.els;
  const y = window.scrollY;
  body.style.height = 'auto';
  body.style.height = `${body.scrollHeight + 4}px`;
  window.scrollTo(0, y);
}

// ---------- guardado ----------

function queue(patch) {
  Object.assign(ed.pending, patch);
  clearTimeout(ed.timer);
  ed.timer = setTimeout(flush, 400);
  paintMeta(true);
}

function flush() {
  if (!ed) return;
  clearTimeout(ed.timer);
  if (Object.keys(ed.pending).length && notes.getNote(ed.id)) {
    const patch = ed.pending;
    ed.pending = {};
    notes.updateNote(ed.id, patch);
  }
  paintMeta();
}

/** Al salir del editor: guardar y, si la nota quedó vacía, borrarla. */
export function closeNote() {
  if (!ed) return;
  flush();
  ed.unsub?.();
  const n = notes.getNote(ed.id);
  if (n && notes.isEmpty(n)) notes.deleteNote(n.id);
  ed = null;
}

function goBack() {
  if (!ed || ed.leaving) return;
  ed.leaving = true;
  flush();
  if (ed.fromList) history.back();
  else location.replace('#notas');
}

// ---------- edición cómoda ----------

/** Pone o quita un prefijo ("- [ ] ", "- ", "## "...) en las líneas seleccionadas. */
function togglePrefix(prefix, re, numbered = false) {
  const ta = ed.els.body;
  const v = ta.value;
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  const ls = v.lastIndexOf('\n', s - 1) + 1;
  let le = v.indexOf('\n', e);
  if (le < 0) le = v.length;
  const lines = v.slice(ls, le).split('\n');
  const all = lines.every((l) => re.test(l));
  const out = lines.map((l, k) => (all
    ? l.replace(re, '$1')
    : l.replace(ANY_RE, '$1').replace(/^(\s*)/, `$1${numbered ? `${k + 1}. ` : prefix}`)));
  ta.focus();
  ta.setRangeText(out.join('\n'), ls, le, lines.length > 1 ? 'select' : 'end');
  vibrate(5);
  grow();
  queue({ body: ta.value });
}

/** Al pulsar Intro dentro de una lista, la siguiente línea continúa la lista (y una vacía la cierra). */
function onBeforeInput(e) {
  if (e.inputType !== 'insertLineBreak' && e.inputType !== 'insertParagraph') return;
  const ta = ed.els.body;
  const s = ta.selectionStart;
  if (s !== ta.selectionEnd) return;
  const v = ta.value;
  const ls = v.lastIndexOf('\n', s - 1) + 1;
  const line = v.slice(ls, s);
  const m = line.match(/^(\s*)(- \[[ xX]\] |[-*•] |(\d+)\. )/);
  if (!m) return;
  e.preventDefault();
  if (!line.slice(m[0].length).trim()) {
    ta.setRangeText(m[1], ls, s, 'end'); // elemento vacío: terminar la lista
  } else {
    const next = m[2].startsWith('- [') ? '- [ ] ' : m[3] ? `${Number(m[3]) + 1}. ` : m[2];
    ta.setRangeText(`\n${m[1]}${next}`, s, s, 'end');
  }
  grow();
  queue({ body: ta.value });
}

// ---------- modo lectura ----------

function onViewClick(e) {
  if (e.target.closest('a, .md-check')) return;
  setMode('edit', { focus: true });
}

function toggleCheck(i) {
  const ta = ed.els.body;
  const lines = ta.value.split('\n');
  lines[i] = lines[i].replace(/\[([ xX])\]/, (_, c) => (c === ' ' ? '[x]' : '[ ]'));
  ta.value = lines.join('\n');
  vibrate(6);
  queue({ body: ta.value });
  flush();
  paintView();
}

function paintView() {
  const text = ed.els.body.value;
  const { view } = ed.els;
  view.replaceChildren(...(text.trim()
    ? renderMarkdown(text)
    : [h('p', { class: 'note-placeholder' }, 'Nota vacía. Toca para escribir.')]));
}

function renderMarkdown(text) {
  return text.split('\n').map((line, i) => {
    let m;
    if ((m = line.match(/^(\s*)- \[([ xX])\] ?(.*)$/))) {
      const done = m[2] !== ' ';
      return h('label', { class: `md-check${done ? ' done' : ''}`, style: m[1] ? { paddingLeft: `${Math.min(m[1].length, 8) * 10}px` } : null },
        h('input', { type: 'checkbox', checked: done, onchange: () => toggleCheck(i) }),
        h('span', null, inline(m[3])));
    }
    if ((m = line.match(/^(#{1,3}) (.*)$/))) return h(`h${m[1].length + 1}`, { class: 'md-h' }, inline(m[2]));
    if ((m = line.match(/^(\s*)[-*•] (.*)$/))) return h('div', { class: 'md-li', style: m[1] ? { marginLeft: `${Math.min(m[1].length, 8) * 10}px` } : null }, inline(m[2]));
    if ((m = line.match(/^(\s*)(\d+)\. (.*)$/))) return h('div', { class: 'md-li md-ol', 'data-n': `${m[2]}.` }, inline(m[3]));
    if ((m = line.match(/^> ?(.*)$/))) return h('blockquote', { class: 'md-quote' }, inline(m[1]));
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) return h('hr', { class: 'md-hr' });
    if (!line.trim()) return h('div', { class: 'md-gap' });
    return h('p', { class: 'md-p' }, inline(line));
  });
}

/** **negrita** y enlaces http(s); todo como nodos de texto (nunca HTML). */
function inline(text) {
  const parts = [];
  const re = /(\*\*[^*]+\*\*|https?:\/\/[^\s<>"]+)/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**')) parts.push(h('strong', null, t.slice(2, -2)));
    else {
      const url = t.replace(/[).,;:!?]+$/, '');
      parts.push(h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, url));
      if (url.length < t.length) parts.push(t.slice(url.length));
    }
    last = m.index + t.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}
