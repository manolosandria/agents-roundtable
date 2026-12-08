const APP_FOLDER = 'Mesa de agentes (carpeta de la app)';

export function groupByWorkspace(rooms) {
  const groups = Map.groupBy(rooms, room => room.workspace || APP_FOLDER);
  return [...groups].map(([folder, members]) => ({ folder, rooms: members })).sort((a, b) => a.folder.localeCompare(b.folder, 'es'));
}
