// Fijados, carpetas, recientes y archivados, con arrastre y menú contextual.
import { createFolder, toggleFolder, togglePin, moveChat, forgetChat } from '../core/chatLibrary.js';
import { iconNode } from '../ui/icons.js';
import { createChatItem, moreButton, openMenu } from './chatItem.js';
import { folderMenuItems } from './chatMenu.js';

function dropZone(node, drag, drop) {
  node.addEventListener('dragover', event => { if (drag.id) event.preventDefault(); });
  node.addEventListener('drop', event => {
    event.preventDefault();
    event.stopPropagation();
    if (drag.id) drop(drag.id);
    drag.id = null;
  });
  return node;
}

const section = (dom, key, title, ...kids) => dom.h('section', { 'data-section': key }, dom.h('h2', {}, title), ...kids);

function chatList(ctx, chats, empty) {
  const items = chats.map(room => createChatItem(ctx, room));
  return ctx.dom.h('ul', {}, ...(items.length ? items : [ctx.dom.h('li', { className: 'hint' }, empty)]));
}

function folderHead(ctx, folder) {
  const { dom, library } = ctx;
  const toggle = dom.button('', () => library.apply(toggleFolder, folder.id), { className: 'folder-toggle', 'aria-expanded': folder.open });
  toggle.append(iconNode(dom, 'chevron'), iconNode(dom, 'folder'), dom.h('span', { className: 'label' }, folder.name));
  const items = () => folderMenuItems(folder, ctx);
  const head = dom.h('div', { className: 'folder-head' }, toggle, moreButton(ctx, folder.name, items));
  head.addEventListener('contextmenu', event => openMenu(ctx.menu, event, items(), head));
  return head;
}

function folderNode(ctx, folder) {
  const body = folder.open ? chatList(ctx, folder.chats, 'Arrastra chats aquí') : null;
  const node = ctx.dom.h('div', { className: 'folder' + (folder.open ? ' open' : ''), 'data-folder': folder.id }, folderHead(ctx, folder), body);
  return dropZone(node, ctx.drag, id => ctx.library.apply(moveChat, id, folder.id));
}

function foldersSection(ctx, folders) {
  const { dom, library, ask, makeId } = ctx;
  const add = dom.button(iconNode(dom, 'folderPlus'), () => library.apply(createFolder, ask('Nombre de la carpeta:', ''), makeId),
    { className: 'ghost icon-only', title: 'Nueva carpeta', 'aria-label': 'Nueva carpeta' });
  const node = section(dom, 'folders', 'Carpetas', ...folders.map(folder => folderNode(ctx, folder)));
  node.querySelector('h2').append(add);
  return node;
}

const pin = (library, id) => { if (!library.get().pinned.includes(id)) library.apply(togglePin, id); };

function looseSection(ctx, key, title, chats, empty, drop) {
  return dropZone(section(ctx.dom, key, title, chatList(ctx, chats, empty)), ctx.drag, drop);
}

function archivedSection(ctx, chats) {
  if (!chats.length) return null;
  return ctx.dom.h('details', { 'data-section': 'archived' }, ctx.dom.h('summary', {}, `Archivados (${chats.length})`), chatList(ctx, chats, ''));
}

function sections(ctx, groups) {
  const { library } = ctx;
  return [
    looseSection(ctx, 'pinned', 'Fijados', groups.pinned, 'Fija chats importantes', id => pin(library, id)),
    foldersSection(ctx, groups.folders),
    // Soltar en Recientes devuelve el chat a su estado suelto: sin fijar y sin carpeta.
    looseSection(ctx, 'recents', 'Recientes', groups.recents, 'Sin chats recientes', id => library.apply(forgetChat, id)),
  ];
}

export function createChatLists(dom, deps) {
  const root = dom.h('div', { className: 'chat-lists' });
  const ctx = { ...deps, dom, drag: { id: null } };

  function draw(groups) {
    const wasOpen = !!root.querySelector('details')?.open;
    const archived = archivedSection(ctx, groups.archived);
    if (archived) archived.open = wasOpen;
    root.replaceChildren(...[...sections(ctx, groups), archived].filter(Boolean));
  }

  return { root, draw };
}
