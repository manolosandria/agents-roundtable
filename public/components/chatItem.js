// Una conversación en la barra lateral y su acceso al menú contextual.
import { iconNode } from '../ui/icons.js';
import { chatMenuItems } from './chatMenu.js';

export function openMenu(menu, event, items, anchor) {
  event.preventDefault();
  // Con teclado no hay coordenadas: el menú sale junto al elemento.
  const box = anchor.getBoundingClientRect?.() ?? { right: 0, bottom: 0 };
  menu.open(items, { x: event.clientX ?? box.right, y: event.clientY ?? box.bottom });
}

export function moreButton({ dom, menu }, name, items) {
  const label = 'Opciones de ' + name;
  const button = dom.button(iconNode(dom, 'dots'), event => openMenu(menu, event, items(), button),
    { className: 'ghost more', title: label, 'aria-label': label });
  return button;
}

function openButton({ dom, library, actions }, room) {
  const button = dom.button('', () => actions.open(room.id), { className: 'chat-open', title: room.name });
  button.append(iconNode(dom, library.get().pinned.includes(room.id) ? 'pin' : 'chat'), dom.h('span', { className: 'label' }, room.name));
  if (room.pending) button.append(dom.h('span', { className: 'pill', title: 'Aprobaciones pendientes' }, String(room.pending)));
  if (room.running) button.append(dom.h('span', { className: 'dot', title: 'Debatiendo' }));
  return button;
}

export function createChatItem(ctx, room) {
  const items = () => chatMenuItems(room, ctx);
  const current = room.id === ctx.currentId() ? ' current' : '';
  const node = ctx.dom.h('li', { className: 'chat-item' + current, draggable: true, 'data-id': room.id },
    openButton(ctx, room), moreButton(ctx, room.name, items));
  node.addEventListener('contextmenu', event => openMenu(ctx.menu, event, items(), node));
  node.addEventListener('dragstart', event => {
    ctx.drag.id = room.id;
    event.dataTransfer.setData('text/plain', room.id);
  });
  return node;
}
