// Plan de avisos push: a partir de lo que hay en la app, la lista de notificaciones que el
// servidor (push/worker.js) tiene que enviar durante los próximos días, aunque no abras la app.
// Función pura (sin red ni almacenamiento) para poder probarla con Node.
//
// Cada aviso: { id, t (título), b (texto), tag, key?, url, first, every, until, q, st, si, sn }
//   first / until  ms desde 1970 (until 0 = sin fin)
//   every          minutos entre repeticiones (0 = una sola vez)
//   key            si el aviso es de un solo elemento: sale el botón "Hecha"
//   q=1 respeta las horas de silencio · st=1 reaparece al quitarla · si=1 sin sonido · sn = minutos de "Posponer"
import { priv, itemsForDay, overdueTasks, todoItems, PRIOS } from './model.js';
import { addDays, startOfDay, ymd, hm } from './dates.js';

export const PUSH_DEFAULTS = {
  high: 120, med: 360, low: 1440, // pendientes sin fecha, por prioridad (minutos)
  day: 120,                       // tareas del día sin hora y atrasadas
  late: 30,                       // tareas y hábitos con hora que se te han pasado
  habit: 120, habitFrom: '18:00', // hábitos sin hora: desde qué hora y cada cuánto
  quiet: ['23:00', '09:00'],      // horas de silencio
  sticky: 'high',                 // 'off' | 'high' | 'all': avisos que reaparecen al quitarlos
  snooze: 60,                     // minutos del botón "Posponer"
  lowSilent: true,                // prioridad baja sin sonido
  keepCal: true,                  // mantener también los avisos de Google Calendar
};
export const pushConf = (settings) => ({ ...PUSH_DEFAULTS, ...(settings?.push || {}) });

/** Opciones de insistencia para los desplegables. */
export const EVERY = [
  [0, 'No avisar'], [15, 'Cada 15 min'], [30, 'Cada 30 min'], [60, 'Cada hora'], [120, 'Cada 2 h'],
  [180, 'Cada 3 h'], [360, 'Cada 6 h'], [1440, 'Una vez al día'], [4320, 'Cada 3 días'],
];

const DAYS = 7;
const mins = (t) => { const [hh, mm] = String(t).split(':').map(Number); return (hh || 0) * 60 + (mm || 0); };
const at = (day, t) => { const d = new Date(day); d.setHours(0, mins(t), 0, 0); return d.getTime(); };
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const span = (m) => (m < 60 ? `${m} min` : `${m / 60} h`.replace('.5', ',5'));

/** Insistencia propia del elemento (minutos), o null si sigue los ajustes. */
const own = (ev) => (priv(ev).nagm == null || priv(ev).nagm === '' ? null : Number(priv(ev).nagm) || 0);

/**
 * born: { idAviso: cuándo apareció por primera vez } — se modifica aquí y la app lo guarda.
 * Sirve para que un aviso recién creado no salte al instante, sino una "insistencia" después.
 */
export function buildPlan({ events, conf, now, born, tz }) {
  const today = startOfDay(new Date(now));
  const notes = [];
  const sn = conf.snooze || 0;
  const wake = conf.quiet[0] === conf.quiet[1] ? '09:00' : conf.quiet[1]; // primera hora "despierta" del día

  /** Primer envío: en su hora si el aviso ya existía entonces; si no, una insistencia después de crearse. */
  const anchor = (id, first, every) => {
    const b = born[id] ?? (born[id] = now);
    return b <= first + 60000 ? first : b + every * 60000;
  };
  const sticky = (prio) => (conf.sticky === 'all' || (conf.sticky === 'high' && prio === 'high') ? 1 : 0);

  /** Aviso repetido de una lista: con un solo elemento lleva su nombre y el botón "Hecha". */
  function group({ id, icon, many, sub, items, first, every, until = 0, url, prio }) {
    if (!items.length || !every) return;
    const one = items.length === 1 ? items[0] : null;
    const names = items.map((i) => `• ${i.late ? '⚠ ' : ''}${i.label || i.title}`);
    notes.push({
      id, tag: id, url, every, until, q: 1, sn,
      t: cut(one ? `${icon} ${one.label || one.title}` : `${icon} ${items.length} ${many}`, 90),
      b: cut(one ? sub(one) : names.slice(0, 8).join('\n') + (names.length > 8 ? `\n… y ${names.length - 8} más` : ''), 500),
      ...(one ? { key: one.key } : {}),
      first: anchor(id, first, every),
      st: sticky(prio),
      si: prio === 'low' && conf.lowSilent ? 1 : 0,
    });
  }
  /** Aviso repetido de un elemento con insistencia propia. */
  function solo(it, { icon, body, first, every, until = 0, url }) {
    const id = `own:${it.key}`;
    notes.push({ id, tag: id, key: it.key, url, every, until, q: 1, sn, t: cut(`${icon} ${it.title}`, 90), b: body, first: anchor(id, first, every), st: sticky(it.prio), si: 0 });
  }

  // --- pendientes sin fecha: un aviso por prioridad ---
  const { open } = todoItems(events);
  const days = (t) => Math.floor((today - startOfDay(t.since)) / 86400000);
  const waiting = (t) => (days(t) > 0 ? `Pendiente desde hace ${days(t)} día${days(t) === 1 ? '' : 's'}` : 'Pendiente sin fecha');
  for (const p of PRIOS) {
    const list = open.filter((t) => t.prio === p.id);
    for (const t of list.filter((x) => own(x.ev) > 0)) solo(t, { icon: p.icon, body: waiting(t), first: 0, every: own(t.ev), url: '#pendientes' });
    group({
      id: `todo:${p.id}`, icon: p.icon, many: p.noun[1], sub: waiting, prio: p.id, url: '#pendientes',
      items: list.filter((x) => own(x.ev) == null), first: 0, every: conf[p.id],
    });
  }

  // --- día a día (hoy y los 6 siguientes) ---
  const late0 = overdueTasks(events, today); // sin hacer de días anteriores
  const carried = [...late0]; // lo que seguiría sin hacer al llegar cada día, si no marcas nada
  for (let i = 0; i < DAYS; i++) {
    const day = addDays(today, i);
    const d = ymd(day);
    const next = at(addDays(day, 1), wake);
    const items = itemsForDay(events, day).filter((it) => it.tracker && !it.done && !it.quotaMet && (it.kind === 'task' || it.kind === 'habit'));

    // Con hora: aviso previo, aviso al empezar e insistencia si se pasa.
    for (const it of items.filter((x) => !x.allDay)) {
      const rem = priv(it.ev).rem;
      const s = it.start.getTime();
      const tag = `t:${it.key}`;
      const base = { tag, key: it.key, url: '#hoy', si: 0 };
      const range = `${hm(it.start)}–${hm(it.end)}`;
      const fresh = (id, first) => (born[id] ?? (born[id] = now)) <= first + 120000; // creado a tiempo
      if (Number(rem) > 0 && fresh(`pre:${it.key}`, s - rem * 60000)) {
        notes.push({ ...base, id: `pre:${it.key}`, t: cut(`⏰ En ${span(Number(rem))} · ${it.title}`, 90), b: range, first: s - rem * 60000, every: 0, until: s, q: 0, st: 0, sn: 0 });
      }
      if (rem !== '' && rem != null && fresh(`now:${it.key}`, s)) {
        notes.push({ ...base, id: `now:${it.key}`, t: cut(`▶ Ahora · ${it.title}`, 90), b: range, first: s, every: 0, until: s + 15 * 60000, q: 0, st: 0, sn: 0 });
      }
      const every = own(it.ev) ?? conf.late;
      if (every > 0) {
        const id = `late:${it.key}`;
        notes.push({
          ...base, id, t: cut(`⚠ Se te pasó · ${it.title}`, 90), b: `Era a las ${hm(it.start)}. ${it.kind === 'habit' ? 'Aún estás a tiempo.' : 'Hazla o muévela.'}`,
          first: anchor(id, it.end.getTime(), every), every, q: 1, sn, st: sticky('late'),
          until: it.kind === 'habit' ? addDays(day, 1).getTime() : next,
        });
      }
    }

    // Tareas sin hora de ese día, más todo lo atrasado: un resumen que insiste.
    const tasks = items.filter((x) => x.kind === 'task' && x.allDay);
    for (const t of tasks.filter((x) => own(x.ev) > 0)) solo(t, { icon: '📌', body: 'Tarea sin hora', first: at(day, wake), every: own(t.ev), url: '#hoy' });
    group({
      id: `day:${d}`, icon: '📌', many: 'tareas sin hacer', url: '#hoy',
      sub: (t) => (t.late ? 'Atrasada: hazla o muévela' : 'Tarea de hoy'),
      items: [...carried.filter((x) => own(x.ev) !== 0), ...tasks.filter((x) => own(x.ev) == null)],
      first: at(day, wake), every: conf.day, until: i < DAYS - 1 ? next : 0, // al día siguiente toma el relevo su resumen
    });
    carried.push(...items.filter((x) => x.kind === 'task' && !(x.allDay && own(x.ev) > 0)).map((x) => ({ ...x, late: true })));

    // Hábitos sin hora: empiezan a insistir por la tarde y caducan al acabar el día.
    group({
      id: `hab:${d}`, icon: '🔁', many: 'hábitos sin hacer', url: '#hoy',
      sub: (x) => (x.target > 1 ? `Llevas ${x.count}/${x.target} ${x.unit}`.trim() : x.perWeek ? `Esta semana: ${x.weekDone}/${x.perWeek}` : 'Hábito de hoy'),
      items: items.filter((x) => x.kind === 'habit' && x.allDay && own(x.ev) !== 0),
      first: at(day, conf.habitFrom), every: conf.habit, until: addDays(day, 1).getTime(),
    });
  }

  const ids = new Set(notes.map((n) => n.id));
  for (const id of Object.keys(born)) if (!ids.has(id)) delete born[id];
  return { v: 1, tz, quiet: [mins(conf.quiet[0]), mins(conf.quiet[1])], notes };
}
