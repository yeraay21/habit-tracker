// Arranque de la app: rutas por hash (#hoy, #cal, #ajustes), service worker y sincronización.
import * as store from './store.js';
import * as auth from './auth.js';
import * as sync from './sync.js';
import { renderToday } from './ui/today.js';
import { renderCalendar, selectedDate } from './ui/calendar.js';
import { renderSettings } from './ui/settings.js';
import { openEditor } from './ui/editor.js';
import { renderTodos } from './ui/todos.js';
import * as push from './push.js';
import * as notes from './notes.js';
import { renderNotes, newNote } from './ui/notes.js';
import { renderNote, closeNote } from './ui/note.js';
import { todoItems, priv, isTracker, kindOf, displayTitle, donePatch, todoDonePatch } from './model.js';
import { toast } from './ui/dom.js';
import { ymd } from './dates.js';

let noteId = null; // nota abierta en el editor (#nota=<id>)
const views = {
  hoy: renderToday, pendientes: renderTodos, notas: renderNotes, cal: renderCalendar, ajustes: renderSettings,
  nota: (root) => renderNote(root, noteId),
};
const main = document.getElementById('view');
let current = 'hoy';

/** Botón "Hecha" de una notificación: marca el elemento y deja la app en su pantalla. */
function doneFromNotification(key) {
  const ev = sync.getView().events[key];
  const todo = ev && kindOf(ev) === 'todo';
  history.replaceState(null, '', todo ? '#pendientes' : '#hoy');
  if (!ev || !isTracker(ev)) { toast('Esa tarea ya no está en la lista'); return; }
  if (priv(ev).done === '1') { toast('Ya estaba hecha ✓'); return; }
  sync.patch(ev, todo ? todoDonePatch(ev, true) : donePatch(ev, true));
  toast(`Hecha ✓ · ${displayTitle(ev)}`, 3500);
}

function route() {
  if (location.hash.startsWith('#hecha=')) doneFromNotification(decodeURIComponent(location.hash.slice(7)));
  const name = location.hash.slice(1) || 'hoy';
  if (name === 'nueva') { // atajo del icono en Android
    history.replaceState(null, '', '#hoy');
    current = 'hoy';
    render(true);
    openEditor({});
    return;
  }
  if (name === 'nueva-nota') { newNote({ replace: true }); return; } // atajo del icono
  if (name.startsWith('nota=')) {
    noteId = decodeURIComponent(name.slice(5));
    current = 'nota';
  } else {
    closeNote(); // guarda y borra la nota si se quedó vacía
    current = views[name] && name !== 'nota' ? name : 'hoy';
  }
  const tab = current === 'nota' ? 'notas' : current;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === tab));
  document.body.classList.toggle('note-open', current === 'nota');
  render(true);
  window.scrollTo(0, 0);
}

function render(enter = false) {
  // El editor de notas se repinta solo: repintarlo desde fuera borraría el cursor.
  if (!enter && current === 'nota') return;
  // En Ajustes no repintamos mientras escribes en un campo.
  if (!enter && current === 'ajustes' && main.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName)) return;
  const y = window.scrollY;
  const openDetails = [...main.querySelectorAll('details[open]')].length > 0;
  // Campos marcados con data-keep (alta rápida de pendientes): conservan el foco al repintar.
  const a = document.activeElement;
  const keep = !enter && a && main.contains(a) && a.dataset.keep ? a : null;
  main.classList.toggle('enter', enter);
  main.replaceChildren();
  views[current](main);
  if (!enter) {
    if (openDetails) main.querySelectorAll('details').forEach((d) => { d.open = true; });
    if (keep?.isConnected) keep.focus({ preventScroll: true });
    window.scrollTo(0, y);
  }
  badge();
}

/** Número de pendientes abiertas sobre la pestaña (en naranja si hay alguna de prioridad alta). */
function badge() {
  const el = document.getElementById('todo-badge');
  const { open } = todoItems(sync.getView().events);
  el.textContent = open.length ? String(open.length) : '';
  el.classList.toggle('hot', open.some((t) => t.prio === 'high'));
}

let raf = 0;
const scheduleRender = () => {
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => render(false));
};

async function boot() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('SW', e));
    // Al tocar una notificación con la app ya abierta, el service worker dice a dónde ir.
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'trk-nav') location.hash = e.data.hash; });
  }
  if (store.DEMO) (await import('./mock.js')).install();

  try {
    if (await auth.handleRedirect()) toast('Sesión iniciada');
  } catch (e) {
    toast(e.message, 4500);
  }

  document.getElementById('fab').addEventListener('click', () => {
    if (current === 'pendientes') openEditor({ kind: 'todo' });
    else if (current === 'notas') newNote();
    else openEditor({ date: current === 'cal' ? selectedDate() : ymd(new Date()) });
  });
  window.addEventListener('hashchange', route);
  sync.subscribe(scheduleRender);
  notes.subscribe(scheduleRender);
  auth.onChange(scheduleRender);
  route();

  // Mantener "Hoy" al día (lo siguiente que toca cambia con la hora).
  setInterval(() => { if (current === 'hoy' && document.visibilityState === 'visible') scheduleRender(); }, 30_000);
  sync.start();
  push.start();
  notes.start();
}

boot();
