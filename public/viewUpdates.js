// Cómo se refresca la pantalla cuando cambia la sala o la configuración.
const IDLE_STATUS = 'Asistente de desarrollo';

function showEmpty({ root, header, composer, deck, history }) {
  root.classList.add('no-room');
  header.title.textContent = 'Sin salas';
  header.status.textContent = 'Crea una con «Nuevo chat»';
  history.load({ id: null, messages: [] });
  composer.setRoom(null);
  deck.update(null, null);
}

function roomUpdates(screen) {
  const { root, header, composer, deck, operations, panels } = screen;
  function run(room) {
    header.status.textContent = room.running ? room.status || 'Debatiendo…' : IDLE_STATUS;
    composer.setRunning(!!room.running);
    panels.room.update(room);
  }
  return {
    run,
    room(room, limits) {
      root.classList.remove('no-room');
      header.title.textContent = room.name;
      deck.update(room, limits);
      operations.update(room);
      panels.agents.speaking(room.draft?.agentId ?? null);
      run(room);
    },
    empty: () => showEmpty(screen),
  };
}

export const createViewUpdates = screen => ({
  ...roomUpdates(screen),
  speaking: id => screen.panels.agents.speaking(id),
  collapse: value => screen.root.classList.toggle('collapsed', value),
  config(config) {
    screen.sidebar.setMode(config.real ? 'Modo real' : 'Demo', config.real);
    screen.panels.agents.setConfig(config);
    screen.customization.setConfig(config);
  },
});
