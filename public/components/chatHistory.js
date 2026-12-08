// ChatHistory: coloca mensajes, mantiene el scroll y sigue el borrador en vivo.
import { createMessageViews } from './messageViews.js';
import { createDraftSlot } from './draftSlot.js';

const NEAR_BOTTOM = 80;

function createScroll(root) {
  return {
    pinned: () => root.scrollHeight - root.scrollTop - root.clientHeight < NEAR_BOTTOM,
    toBottom: () => { root.scrollTop = root.scrollHeight; },
  };
}

const isStreamed = (message, isLive) => isLive && message.role === 'agent' && message.kind !== 'pass';

function markSummarised(root, room, add) {
  const cut = room.messages.findIndex(m => m.id === room.summary?.upTo);
  room.messages.forEach((message, i) => {
    add(message, false);
    if (i <= cut) root.lastElementChild.classList.add('old');
  });
}

function createAdd({ root, views, drafts, scroll }) {
  return function add(message, isLive) {
    root.querySelector('.empty')?.remove();
    const stick = scroll.pinned();
    if (isStreamed(message, isLive)) drafts.reveal(message);
    else root.append(views.node(message));
    if (!isLive || stick) scroll.toBottom();
  };
}

export function createChatHistory(dom, { type, later }) {
  const root = dom.h('section', { className: 'timeline', role: 'log', 'aria-label': 'Conversación', tabIndex: 0 });
  const scroll = createScroll(root);
  const views = createMessageViews(dom);
  const drafts = createDraftSlot(dom, { root, views, type, later, scroll });
  const add = createAdd({ root, views, drafts, scroll });

  function load(room) {
    views.setRoom(room.id);
    drafts.reset();
    root.replaceChildren();
    if (!room.messages.length) root.append(dom.h('p', { className: 'empty' }, 'Sala vacía. Tú abres la conversación.'));
    markSummarised(root, room, add);
    drafts.show(room.draft);
    scroll.toBottom();
    // Las fuentes cambian la altura después del primer pintado.
    later(scroll.toBottom, 150);
  }

  return { root, load, add, draft: drafts.show };
}
