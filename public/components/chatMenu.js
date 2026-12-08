import { togglePin, toggleArchive, moveChat, renameFolder, deleteFolder } from '../core/chatLibrary.js';

export function chatMenuItems(room, { library, actions }) {
  const state = library.get();
  const current = state.placement[room.id];
  const moves = state.folders.filter(f => f.id !== current)
    .map(f => ({ label: 'Mover a ' + f.name, run: () => library.apply(moveChat, room.id, f.id) }));
  const remove = current ? [{ label: 'Quitar de carpeta', run: () => library.apply(moveChat, room.id, null) }] : [];
  return [
    { label: 'Renombrar', run: () => actions.rename(room) },
    { label: state.pinned.includes(room.id) ? 'Desfijar' : 'Fijar', run: () => library.apply(togglePin, room.id) },
    ...moves,
    ...remove,
    { label: state.archived.includes(room.id) ? 'Desarchivar' : 'Archivar', run: () => library.apply(toggleArchive, room.id) },
    { label: 'Eliminar', danger: true, run: () => actions.remove(room) },
  ];
}

export function folderMenuItems(folder, { library, ask }) {
  return [
    { label: 'Renombrar carpeta', run: () => library.apply(renameFolder, folder.id, ask('Nuevo nombre de la carpeta:', folder.name)) },
    { label: 'Eliminar carpeta', danger: true, run: () => library.apply(deleteFolder, folder.id) },
  ];
}
