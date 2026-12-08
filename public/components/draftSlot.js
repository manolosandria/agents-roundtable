// El borrador en vivo y su relevo por la respuesta final.
const ENDING_MS = 600;

function draftNode(dom, views, draft) {
  const dots = dom.h('span', { className: 'typing', title: 'Escribiendo' }, dom.h('i'), dom.h('i'), dom.h('i'));
  const sender = { role: 'agent', name: draft.name, engine: draft.engine, model: draft.model };
  const node = views.bubble(sender, dom.h('div', { className: 'body' }), dots);
  node.classList.add('draft');
  node.setAttribute('data-agent', draft.agentId);
  node.querySelector('.bubble').append(dom.h('p', { className: 'activity' }));
  return node;
}

function mountDraft(dom, { root, views }, draft) {
  root.querySelector('.empty')?.remove();
  const node = draftNode(dom, views, draft);
  root.append(node);
  return node;
}

function takeSlot(slots, agentId) {
  const name = ['live', 'ending'].find(key => slots[key]?.dataset.agent === agentId);
  if (!name) return undefined;
  const node = slots[name];
  slots[name] = null;
  return node;
}

// Quién ocupa el borrador: el que se está escribiendo o el que espera su mensaje final.
function createOccupancy(dom, { root, views, later }) {
  const slots = { live: null, ending: null };

  function end() {
    const node = slots.live;
    slots.live = null;
    if (!node) return;
    slots.ending = node;
    // Si no llega su mensaje (pasó, falló o pidió aprobación), el borrador se retira.
    later(() => { if (slots.ending !== node) return; node.remove(); slots.ending = null; }, ENDING_MS);
  }

  function claim(draft) {
    if (slots.live?.dataset.agent === draft.agentId) return slots.live;
    slots.live?.remove();
    slots.live = mountDraft(dom, { root, views }, draft);
    return slots.live;
  }

  return { end, claim, take: agentId => takeSlot(slots, agentId), reset: () => { slots.live = slots.ending = null; } };
}

export function createDraftSlot(dom, { root, views, type, later, scroll }) {
  const slot = createOccupancy(dom, { root, views, later });

  function show(draft) {
    if (!draft) return slot.end();
    const stick = scroll.pinned();
    const node = slot.claim(draft);
    node.querySelector('.activity').textContent = draft.activity ? draft.activity + '…' : '';
    type(node.querySelector('.body'), draft.text || '');
    if (stick) scroll.toBottom();
  }

  // La respuesta ocupa el lugar de su borrador y termina de escribirse desde donde iba.
  function reveal(message) {
    const draft = slot.take(message.agentId);
    const plain = dom.h('div', { className: 'body typing-text' }, draft?.querySelector('.body').textContent ?? '');
    const node = views.bubble(message, plain);
    if (draft) draft.replaceWith(node); else root.append(node);
    type(plain, message.text, () => plain.replaceWith(views.markdownBody(message.text)));
  }

  return { show, reveal, reset: slot.reset };
}
