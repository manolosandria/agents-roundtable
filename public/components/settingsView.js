// Ajustes de la sala: comportamiento. Los campos y textos viven en settingsForm.js.
import { createExtraFolders } from './extraFolders.js';
import { createFields, createNotes, layout, patchFrom, fill, describe } from './settingsForm.js';

const createButtons = (dom, actions, fields) => ({
  compact: dom.button('Comprimir historial', () => actions.compact()),
  reset: dom.button('Reiniciar historial', () => actions.reset(fields.keepSummary.checked), { className: 'danger' }),
  remove: dom.button('Borrar sala', () => actions.remove(), { className: 'danger' }),
});

function bindForm(dom, { root, fields, actions, room, redraw }) {
  root.addEventListener('submit', async event => {
    event.preventDefault();
    dom.document.activeElement?.blur();
    await actions.save(patchFrom(fields, room()));
  });
  fields.tools.addEventListener('change', redraw);
  fields.network.addEventListener('change', async () => {
    room().network = await actions.network(fields.network.checked);
    fields.network.checked = room().network;
    redraw();
  });
}

export function createSettingsView(dom, { actions, later }) {
  const fields = createFields(dom), notes = createNotes(dom);
  const extra = createExtraFolders(dom, { save: folders => actions.folders(folders), later });
  const buttons = createButtons(dom, actions, fields);
  const root = layout(dom, { fields, notes, extra, buttons });
  let room = null;
  const redraw = () => describe(notes, fields, room);

  function update(next) {
    const editing = room?.id === next.id && root.contains(dom.document.activeElement);
    room = next;
    if (!editing) fill(fields, room);
    buttons.compact.disabled = buttons.reset.disabled = !!room.running;
    extra.update(room);
    redraw();
  }

  bindForm(dom, { root, fields, actions, room: () => room, redraw });
  return { root, update };
}
