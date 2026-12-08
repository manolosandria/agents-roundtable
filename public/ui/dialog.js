export function createDialog(dom, title) {
  const body = dom.h('div', { className: 'dialog-body' });
  const root = dom.h('dialog', { className: 'dialog', 'aria-label': title });
  const close = () => root.close();
  root.append(dom.h('header', {}, dom.h('h2', {}, title), dom.button('Cerrar', close, { className: 'ghost' })), body);
  return { root, body, close, show: () => { if (!root.open) root.showModal(); } };
}
