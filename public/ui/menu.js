// Menú contextual único: sirve al clic derecho y al botón «⋯», también con teclado.
function step(root, from, delta) {
  const items = [...root.querySelectorAll('button')];
  items[(items.indexOf(from) + delta + items.length) % items.length].focus();
}

function bindClosing(dom, root, close) {
  const keys = { Escape: close, ArrowDown: target => step(root, target, 1), ArrowUp: target => step(root, target, -1) };
  root.addEventListener('keydown', event => {
    if (!keys[event.key]) return;
    event.preventDefault();
    keys[event.key](event.target);
  });
  dom.document.addEventListener('pointerdown', event => { if (!root.contains(event.target)) close(); });
}

export function createMenu(dom) {
  const root = dom.h('div', { className: 'menu', role: 'menu', hidden: true });
  const close = () => { root.hidden = true; };
  const itemNode = item => dom.button(item.label, () => { close(); item.run(); }, {
    role: 'menuitem', className: item.danger ? 'danger' : '',
  });

  function open(items, { x, y }) {
    root.replaceChildren(...items.map(itemNode));
    root.style.left = x + 'px';
    root.style.top = y + 'px';
    root.hidden = false;
    root.querySelector('button').focus();
  }

  bindClosing(dom, root, close);
  return { root, open, close };
}
