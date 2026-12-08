import { formatDay } from '../core/format.js';

const reasons = (dom, item) => [
  item.sensitive.length ? dom.h('p', { className: 'warn' }, 'Sensible: ' + item.sensitive.join(', ')) : null,
  item.reason ? dom.h('p', { className: 'caption' }, item.reason) : null,
];

function requestRow(dom, item, { decide, now }) {
  const note = dom.h('input', { placeholder: 'Nota opcional para los agentes', 'aria-label': 'Nota para ' + item.agentName });
  const choose = approve => () => decide(item.id, approve, note.value);
  return dom.h('li', { className: 'request' },
    dom.h('div', { className: 'what' }, dom.h('p', {}, item.request), ...reasons(dom, item), note),
    dom.h('span', { className: 'tag' }, item.agentName),
    dom.h('time', {}, formatDay(item.at, now())),
    dom.h('div', { className: 'row' }, dom.button('Aprobar', choose(true)), dom.button('Rechazar', choose(false), { className: 'danger' })));
}

export function createApprovalsView(dom, { decide, now = Date.now }) {
  const root = dom.h('div', { className: 'approvals' });
  let pending = [];

  function update(room) {
    pending = room.log.filter(entry => entry.status === 'pending');
    const head = dom.h('header', {}, dom.h('h2', {}, 'Aprobaciones'), dom.h('span', { className: 'caption' }, `Pendientes (${pending.length})`));
    const rows = pending.map(item => requestRow(dom, item, { decide, now }));
    root.replaceChildren(head, rows.length ? dom.h('ul', {}, ...rows) : dom.h('p', { className: 'caption' }, 'Nada pendiente.'));
  }

  return { root, update, count: () => pending.length };
}
