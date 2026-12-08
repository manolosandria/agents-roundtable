// OperationsPanel: navegación vertical y su contenido a la derecha, sin salir de la pantalla.
import { iconNode } from '../ui/icons.js';

const TABS = [['approvals', 'Aprobaciones', 'check'], ['agents', 'Agentes', 'users'], ['room', 'Sala', 'chat'], ['log', 'Bitácora', 'log']];
const NAMES = TABS.map(([name]) => name);
const STEPS = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

const neighbour = (name, delta) => NAMES[(NAMES.indexOf(name) + delta + NAMES.length) % NAMES.length];

function createTab(dom, [name, label, icon], show, move) {
  const tab = dom.button(iconNode(dom, icon), () => show(name), { role: 'tab', id: 'tab-' + name, 'data-tab': name, 'aria-controls': 'panel-' + name });
  tab.append(dom.h('span', {}, label));
  tab.addEventListener('keydown', event => {
    if (!STEPS[event.key]) return;
    event.preventDefault();
    move(neighbour(name, STEPS[event.key]));
  });
  return tab;
}

const createPanel = (dom, name, view) => dom.h('div', { className: 'panel', role: 'tabpanel', id: 'panel-' + name, 'aria-labelledby': 'tab-' + name }, view.root);

function createTabs(dom, views) {
  const tabs = {}, panels = {};
  function show(name) {
    for (const key of NAMES) {
      tabs[key].setAttribute('aria-selected', key === name);
      tabs[key].tabIndex = key === name ? 0 : -1;
      panels[key].hidden = key !== name;
    }
  }
  const move = name => { show(name); tabs[name].focus(); };
  for (const definition of TABS) {
    const name = definition[0];
    tabs[name] = createTab(dom, definition, show, move);
    panels[name] = createPanel(dom, name, views[name]);
  }
  return { tabs, panels, show };
}

function createPendingBadge(dom, show) {
  const node = dom.h('span', { className: 'pill', hidden: true });
  let lastCount = 0, lastRoom = null;
  function refresh(count, roomId) {
    node.hidden = !count;
    node.textContent = String(count);
    // Solo roba el foco de pestaña cuando aparece algo nuevo que decidir.
    if (count && (count > lastCount || lastRoom !== roomId)) show('approvals');
    lastCount = count;
    lastRoom = roomId;
  }
  return { node, refresh };
}

export function createOperations(dom, views) {
  const { tabs, panels, show } = createTabs(dom, views);
  const badge = createPendingBadge(dom, show);
  tabs.approvals.append(badge.node);
  const root = dom.h('section', { className: 'operations', 'aria-label': 'Centro de operaciones' },
    dom.h('div', { className: 'tabs', role: 'tablist', 'aria-orientation': 'vertical' }, ...Object.values(tabs)),
    dom.h('div', { className: 'panels' }, ...Object.values(panels)));

  function update(room) {
    for (const view of Object.values(views)) view.update(room);
    badge.refresh(views.approvals.count(), room.id);
  }

  show('approvals');
  return { root, show, update };
}
