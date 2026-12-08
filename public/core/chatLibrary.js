// La organización de chats vive en el navegador: no cambia el contrato del servidor.
// Los ids de salas ausentes se conservan porque demo y modo real comparten origen.
const KEY = 'mesa-library';

export const emptyLibrary = () => ({ pinned: [], archived: [], folders: [], placement: {} });

const without = (list, id) => list.filter(item => item !== id);
const toggled = (list, id) => (list.includes(id) ? without(list, id) : [...list, id]);
const omit = (map, drop) => Object.fromEntries(Object.entries(map).filter(([key, value]) => !drop(key, value)));
const unplaced = (state, chatId) => omit(state.placement, key => key === chatId);
const editFolder = (state, folderId, edit) => ({ ...state, folders: state.folders.map(f => (f.id === folderId ? { ...f, ...edit(f) } : f)) });

export const togglePin = (state, chatId) => ({ ...state, pinned: toggled(state.pinned, chatId) });
export const toggleArchive = (state, chatId) => ({ ...state, archived: toggled(state.archived, chatId) });

export function createFolder(state, name, makeId) {
  const clean = String(name ?? '').trim().slice(0, 60);
  if (!clean) return state;
  return { ...state, folders: [...state.folders, { id: makeId(), name: clean, open: true }] };
}

export function renameFolder(state, folderId, name) {
  const clean = String(name ?? '').trim().slice(0, 60);
  return clean ? editFolder(state, folderId, () => ({ name: clean })) : state;
}

export const toggleFolder = (state, folderId) => editFolder(state, folderId, folder => ({ open: !folder.open }));

export const deleteFolder = (state, folderId) => ({
  ...state, folders: state.folders.filter(f => f.id !== folderId), placement: omit(state.placement, (_, value) => value === folderId),
});

export function moveChat(state, chatId, folderId) {
  if (!folderId) return { ...state, placement: unplaced(state, chatId) };
  if (!state.folders.some(f => f.id === folderId)) return state;
  return { ...state, pinned: without(state.pinned, chatId), placement: { ...state.placement, [chatId]: folderId } };
}

export const forgetChat = (state, chatId) => ({
  ...state, pinned: without(state.pinned, chatId), archived: without(state.archived, chatId), placement: unplaced(state, chatId),
});

export function groupChats(state, rooms) {
  const sorted = [...rooms].sort((a, b) => b.updatedAt - a.updatedAt);
  const live = sorted.filter(r => !state.archived.includes(r.id));
  const loose = live.filter(r => !state.pinned.includes(r.id));
  return {
    pinned: live.filter(r => state.pinned.includes(r.id)),
    folders: state.folders.map(folder => ({ ...folder, chats: loose.filter(r => state.placement[r.id] === folder.id) })),
    recents: loose.filter(r => !state.placement[r.id]),
    archived: sorted.filter(r => state.archived.includes(r.id)),
  };
}

const isLibrary = value => ['pinned', 'archived', 'folders'].every(key => Array.isArray(value?.[key])) && !!value.placement;

export function loadLibrary(storage) {
  try {
    const saved = JSON.parse(storage.getItem(KEY));
    return isLibrary(saved) ? saved : emptyLibrary();
  } catch { return emptyLibrary(); }
}

export function createLibraryStore(storage) {
  let state = loadLibrary(storage);
  const listeners = [];
  return {
    get: () => state,
    subscribe: listener => listeners.push(listener),
    apply(change, ...args) {
      state = change(state, ...args);
      storage.setItem(KEY, JSON.stringify(state));
      for (const listener of listeners) listener(state);
    },
  };
}
