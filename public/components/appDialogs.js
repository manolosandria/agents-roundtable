// Diálogos de la barra lateral: Proyectos y Configuración.
import { createDialog } from '../ui/dialog.js';
import { groupByWorkspace } from '../core/projects.js';

export function createProjectsDialog(dom, { open }) {
  const dialog = createDialog(dom, 'Proyectos');
  const choose = room => dom.button(room.name, () => { dialog.close(); open(room.id); }, { className: 'ghost' });
  const group = ({ folder, rooms }) => dom.h('section', {}, dom.h('h3', {}, folder), dom.h('div', { className: 'row' }, ...rooms.map(choose)));

  function show(rooms) {
    dialog.body.replaceChildren(dom.h('p', { className: 'caption' }, 'Chats agrupados por la carpeta donde trabajan sus agentes.'), ...groupByWorkspace(rooms).map(group));
    dialog.show();
  }

  return { root: dialog.root, show };
}

const PERMISSION_TEXT = { granted: 'Avisos del navegador activados.', denied: 'Avisos del navegador bloqueados; cámbialo en el navegador.', unsupported: 'Este navegador no admite avisos.' };

export function createPreferencesDialog(dom, { change, permission, requestPermission }) {
  const dialog = createDialog(dom, 'Configuración');

  function notifications(redraw) {
    if (permission() !== 'default') return dom.h('p', { className: 'caption' }, PERMISSION_TEXT[permission()]);
    return dom.button('Activar avisos del navegador', async () => { await requestPermission(); redraw(); });
  }

  function show(preferences, config) {
    const effects = dom.h('input', { type: 'checkbox', checked: preferences.effects });
    effects.addEventListener('change', () => { preferences.effects = effects.checked; change({ effects: effects.checked }); });
    dialog.body.replaceChildren(
      dom.h('p', { className: 'caption' }, config.real ? 'Modo real: los mensajes consumen tu cuenta.' : 'Demo: respuestas simuladas.'),
      dom.h('label', { className: 'check' }, effects, 'Efectos visuales (partículas y aura)'),
      dom.h('p', { className: 'caption' }, 'Con «movimiento reducido» activo en el sistema no hay animación.'),
      notifications(() => show(preferences, config)));
    dialog.show();
  }

  return { root: dialog.root, show };
}
