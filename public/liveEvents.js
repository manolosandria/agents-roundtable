// Eventos del servidor aplicados sobre la sala abierta.
const DONE_MS = 6000;

function applyStatus(env, session, view, event) {
  const { room } = session.state;
  if (room.running && !event.running) {
    session.state.doneUntil = env.now() + DONE_MS;
    env.later(session.reflect, DONE_MS);
  }
  Object.assign(room, { running: event.running, status: event.status });
  view.run(room);
  if (!event.running) session.loadRooms();
}

function roomHandlers(env, session, view) {
  const { state } = session;
  return {
    message(event) {
      state.room.messages.push(event.message);
      view.history.add(event.message, true);
      if (event.message.kind === 'approval') session.loadRooms();
    },
    status: event => applyStatus(env, session, view, event),
    room(event) { state.room = { ...event.room, messages: state.room.messages }; view.room(state.room, state.limits); },
    draft(event) { state.room.draft = event.draft; view.history.draft(event.draft); view.speaking(event.draft?.agentId ?? null); },
    usage(event) { state.room.usage = event.usage; view.room(state.room, state.limits); },
  };
}

export function createLiveEvents(env, session, view) {
  const handlers = roomHandlers(env, session, view);
  const isOpenRoom = event => session.state.room?.id === event.roomId;

  return function receive(event) {
    if (event.type === 'notify') env.notify(event.title, event.body);
    if (event.type === 'limits') return session.limits(event.limits);
    if (isOpenRoom(event)) {
      handlers[event.type]?.(event);
      return session.reflect();
    }
    if (event.type === 'status') session.loadRooms();
  };
}
