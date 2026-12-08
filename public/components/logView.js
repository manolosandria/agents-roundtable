import { formatDay } from '../core/format.js';

const MARKS = { pending: '⏳', approved: '✔', denied: '✖' };

export function createLogView(dom, { now = Date.now } = {}) {
  const root = dom.h('div', { className: 'log' });

  function entry(item) {
    const extra = [item.decidedBy && 'decidió ' + item.decidedBy, item.sensitive.length && 'sensible', item.reason].filter(Boolean);
    return dom.h('li', {},
      dom.h('p', {}, dom.h('b', {}, `${MARKS[item.status]} ${item.agentName}: `), item.request),
      dom.h('small', {}, [formatDay(item.at, now()), ...extra].join(' · ')));
  }

  function update(room) {
    const body = room.log.length ? dom.h('ul', {}, ...[...room.log].reverse().map(entry)) : dom.h('p', { className: 'caption' }, 'Sin decisiones todavía.');
    root.replaceChildren(dom.h('header', {}, dom.h('h2', {}, 'Bitácora')), body);
  }

  return { root, update };
}
