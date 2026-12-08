// Distribución de la pantalla: barra lateral, chat, panel de agentes y centro de operaciones.
import { createChat, createPanels, createSide, createHeader } from './viewParts.js';
import { createViewUpdates } from './viewUpdates.js';
import { createCustomization } from './components/agentCustomization.js';
import { createAgentDeck } from './components/agentDeck.js';
import { createOperations } from './components/operationsPanel.js';

function createWorkArea(dom, deps, links) {
  const { state, env } = deps;
  const customization = createCustomization(dom, { save: (agentId, patch) => env.api.patchAgent(state.room.id, agentId, patch) });
  const panels = createPanels(dom, deps, customization);
  const deck = createAgentDeck(dom, { now: env.now, customize: engine => { if (state.room) customization.open(state.room, engine); } });
  const chat = createChat(dom, deps, links);
  return { customization, panels, deck, operations: createOperations(dom, panels), ...chat };
}

function chatSection(dom, header, parts) {
  const wave = dom.h('canvas', { className: 'wave', 'aria-hidden': 'true' });
  const aura = dom.h('canvas', { className: 'aura', 'aria-hidden': 'true' });
  const node = dom.h('section', { className: 'chat', 'aria-label': 'Chat' }, wave, aura, header.root, parts.history.root, parts.composer.root);
  return { node, wave, aura };
}

function linkLayout(links, root, { operations, history }, { preferences, changePreferences }) {
  links.show = name => operations.show(name);
  links.drawer = force => root.classList.toggle('drawer', force);
  links.home = () => { links.drawer(false); operations.show('approvals'); history.root.focus(); };
  // En pantallas angostas el mismo botón cierra el cajón en lugar de plegarlo.
  links.toggleSidebar = () => (root.classList.contains('drawer') ? links.drawer(false) : changePreferences({ collapsed: !preferences.collapsed }));
}

export function createView(dom, deps) {
  const links = {};
  const parts = createWorkArea(dom, deps, links);
  const side = createSide(dom, deps, links);
  const header = createHeader(dom, deps, links);
  const chat = chatSection(dom, header, parts);
  const root = dom.h('div', { className: 'app' }, side.sidebar.root,
    dom.h('main', { className: 'workspace' }, chat.node, parts.deck.root, parts.operations.root), parts.customization.root, ...side.overlays);
  linkLayout(links, root, parts, deps);
  const screen = { root, header, sidebar: side.sidebar, ...parts };

  return {
    root, sidebar: side.sidebar, history: parts.history, composer: parts.composer, deck: parts.deck,
    ...createViewUpdates(screen),
    canvases: () => ({ chatCanvas: chat.wave, sidebarCanvas: side.sidebar.canvas, auraCanvas: chat.aura, mascotCanvas: parts.deck.canvas }),
  };
}
