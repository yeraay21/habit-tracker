// Vista "Pendientes": tareas generales sin fecha, ordenadas por prioridad.
// Cuanto más alta la prioridad, más veces al día avisa el calendario (ver Ajustes).
import * as sync from '../sync.js';
import * as store from '../store.js';
import { todoItems, todoBody, PRIOS, NAG_PRESETS, NAG_DEFAULTS } from '../model.js';
import { h, toast, vibrate } from './dom.js';
import { todoRow, syncChip } from './items.js';

const ui = { prio: 'med' };

// El campo de alta rápida se crea una sola vez: así no pierde lo escrito cuando la vista se repinta.
const input = h('input', {
  class: 'input quick-input', 'data-keep': '1', maxlength: 120, enterkeyhint: 'done', autocomplete: 'off',
  placeholder: 'Nueva pendiente…', 'aria-label': 'Nueva pendiente',
  onkeydown: (e) => { if (e.key === 'Enter') add(); },
});

function add() {
  const title = input.value.trim();
  if (!title) { input.focus(); return; }
  vibrate();
  sync.create(todoBody({ title, prio: ui.prio }));
  input.value = '';
  toast(`Añadida · prioridad ${PRIOS.find((p) => p.id === ui.prio).label.toLowerCase()}`);
}

export function renderTodos(root) {
  const { open, done } = todoItems(sync.getView().events);
  const conf = { ...NAG_DEFAULTS, ...(store.getSettings().nag || {}) };
  const recent = done.filter((t) => Date.now() - (t.doneAt || t.start) < 7 * 86400e3);

  root.append(
    h('div', { class: 'topline' }, h('span', { class: 'eyebrow' }, 'Sin fecha'), syncChip()),
    h('header', { class: 'head' },
      h('h1', { class: 'title-l' }, 'Pendientes'),
      h('div', { class: 'score', 'aria-label': `${open.length} abiertas` }, h('b', null, String(open.length)), h('span', null, ' abiertas'))),
    h('div', { class: 'quick' },
      h('div', { class: 'quick-line' },
        input,
        h('button', { class: 'btn btn-primary quick-add', type: 'button', 'aria-label': 'Añadir pendiente', onclick: add }, '+')),
      h('div', { class: 'seg prio-seg' }, PRIOS.map((p) => h('button', {
        type: 'button', class: p.id === ui.prio ? 'on' : '', 'data-prio': p.id, 'aria-pressed': String(p.id === ui.prio),
        onclick: () => { ui.prio = p.id; root.replaceChildren(); renderTodos(root); if (input.value) input.focus(); },
      }, p.label)))),
  );

  for (const p of PRIOS) {
    const list = open.filter((t) => t.prio === p.id);
    if (!list.length) continue;
    const preset = NAG_PRESETS[conf[p.id]] || NAG_PRESETS.off;
    root.append(h('section', { class: 'section' },
      h('h2', { class: 'section-h' }, `${p.label} · ${list.length}`, h('b', null, `🔔 ${preset.label.toLowerCase()}`)),
      h('div', { class: 'list' }, list.map(todoRow))));
  }

  if (!open.length) {
    root.append(h('div', { class: 'empty' }, 'Nada pendiente. Apunta aquí lo que no tiene fecha: según la prioridad, el móvil te lo recordará más o menos veces.'));
  }

  if (recent.length) {
    root.append(h('details', { class: 'section done-list' },
      h('summary', null, `Hechas esta semana (${recent.length})`),
      h('div', { class: 'list' }, recent.map(todoRow))));
  }
}
