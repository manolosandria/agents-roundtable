// AppSidebar: navegación fija y las listas de chats.
import { groupChats } from '../core/chatLibrary.js';
import { iconNode } from '../ui/icons.js';
import { createChatLists } from './chatLists.js';

const NAV = [['home', 'Inicio', 'home'], ['projects', 'Proyectos', 'code'], ['settings', 'Configuración', 'gear']];

function labelled(dom, label, icon, run, className = 'nav-item') {
  const button = dom.button(iconNode(dom, icon), run, { className, title: label, 'aria-label': label });
  button.append(dom.h('span', { className: 'label' }, label));
  return button;
}

function brand(dom, actions) {
  const fold = dom.button(iconNode(dom, 'panel'), () => actions.toggleSidebar(),
    { className: 'ghost icon-only', title: 'Plegar barra lateral', 'aria-label': 'Plegar barra lateral' });
  return dom.h('header', { className: 'brand' }, dom.h('strong', {}, 'Mesa de agentes'), fold);
}

const navigation = (dom, actions) => [
  dom.h('nav', {}, ...NAV.map(([action, label, icon]) => labelled(dom, label, icon, () => actions[action]()))),
  labelled(dom, 'Nuevo chat', 'plus', () => actions.newChat(), 'nav-item new-chat'),
];

export function createSidebar(dom, deps) {
  const { library, actions } = deps;
  const badge = dom.h('span', { className: 'badge', role: 'status' }, 'Comprobando…');
  const canvas = dom.h('canvas', { className: 'wave', 'aria-hidden': 'true' });
  let rooms = [], currentId = null;
  const lists = createChatLists(dom, { ...deps, currentId: () => currentId });
  const draw = () => lists.draw(groupChats(library.get(), rooms));
  const root = dom.h('aside', { className: 'sidebar', 'aria-label': 'Navegación' },
    brand(dom, actions), badge, ...navigation(dom, actions), lists.root, canvas);
  library.subscribe(draw);

  return {
    root, canvas,
    render(nextRooms, nextId) { rooms = nextRooms; currentId = nextId; draw(); },
    setMode(text, live) { badge.textContent = text; badge.classList.toggle('live', live); },
  };
}
