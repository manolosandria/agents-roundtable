// La sala abierta y la lista de salas.
import { agentMood, turnFailed } from './core/agentMood.js';

const LAST_ROOM = 'mesa-room';
const pendingOf = room => room?.log.filter(l => l.status === 'pending').length ?? 0;

const snapshot = (state, now) => ({
  typing: state.typing, now, doneUntil: state.doneUntil, running: !!state.room?.running, draft: state.room?.draft,
  pending: pendingOf(state.room), failed: turnFailed(state.room?.messages ?? []),
});

function createMoodControls(env, state, view) {
  const mood = () => agentMood(snapshot(state, env.now()));
  const reflect = () => { view().deck.setMood(mood()); env.effects.redraw(); };
  const typing = value => {
    if (state.typing === value) return;
    state.typing = value;
    reflect();
  };
  const limits = value => { state.limits = value; view().deck.update(state.room, value); };
  return { mood, reflect, typing, limits };
}

function createRoomLoading(env, state, view, reflect) {
  async function loadRooms() {
    state.rooms = await env.api.list();
    view().sidebar.render(state.rooms, state.room?.id);
  }

  async function show(id) {
    state.room = await env.api.get(id);
    view().history.load(state.room);
    view().room(state.room, state.limits);
    reflect();
    await loadRooms();
  }

  async function open(id) {
    state.doneUntil = 0;
    env.storage.setItem(LAST_ROOM, id);
    view().composer.setRoom({ id });
    await show(id);
  }

  return { loadRooms, show, open };
}

export function createSession(env, view) {
  const state = { config: null, rooms: [], room: null, limits: null, typing: false, doneUntil: 0 };
  const controls = createMoodControls(env, state, view);
  const { loadRooms, show, open } = createRoomLoading(env, state, view, controls.reflect);
  const refresh = id => (state.room?.id === id ? show(id) : loadRooms());

  async function openLast() {
    const last = env.storage.getItem(LAST_ROOM);
    const pick = state.rooms.find(r => r.id === last) || state.rooms[0];
    if (pick) return open(pick.id);
    view().empty();
  }

  async function dropped(id) {
    if (state.room?.id !== id) return loadRooms();
    state.room = null;
    await loadRooms();
    await openLast();
  }

  return { state, ...controls, loadRooms, open, refresh, openLast, dropped, room: () => state.room, status: text => view().composer.status(text) };
}
