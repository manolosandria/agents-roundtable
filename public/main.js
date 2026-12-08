// Composición de la aplicación. Todo lo externo (red, almacenamiento, reloj, efectos) llega por parámetro.
import { createDom } from './ui/dom.js';
import { createView } from './view.js';
import { createRoomActions } from './roomActions.js';
import { createSession } from './session.js';
import { createLiveEvents } from './liveEvents.js';
import { createLibraryStore } from './core/chatLibrary.js';
import { loadPreferences, savePreferences } from './core/preferences.js';

function createPreferencesChange(env, preferences, view) {
  return function change(patch) {
    Object.assign(preferences, patch);
    savePreferences(env.storage, preferences);
    view().collapse(preferences.collapsed);
    if ('effects' in patch) env.effects.enable(preferences.effects);
  };
}

function compose(env) {
  const library = createLibraryStore(env.storage);
  const preferences = loadPreferences(env.storage);
  let view = null;
  const session = createSession(env, () => view);
  const actions = createRoomActions({ api: env.api, session, library, ask: env.ask, confirm: env.confirm });
  const changePreferences = createPreferencesChange(env, preferences, () => view);
  view = createView(createDom(env.document), {
    env, library, actions, preferences, changePreferences, state: session.state, open: session.open, typing: session.typing,
  });
  return { session, preferences, view };
}

async function connect(env, session, view) {
  session.state.config = await env.api.config();
  view.config(session.state.config);
  const live = createLiveEvents(env, session, view);
  env.events('/api/rooms/*/events').onmessage = message => live(JSON.parse(message.data));
  env.api.limits().then(session.limits).catch(() => {});
  await session.loadRooms();
  await session.openLast();
}

export function createMesa(env) {
  const { session, preferences, view } = compose(env);

  async function start() {
    env.document.body.replaceChildren(view.root);
    view.collapse(preferences.collapsed);
    env.effects.mount({ ...view.canvases(), mood: session.mood });
    env.effects.enable(preferences.effects);
    // «hace…» y las ventanas reiniciadas caducan solas.
    env.every?.(() => view.deck.update(session.state.room, session.state.limits), 60e3);
    try { await connect(env, session, view); }
    catch (error) { view.composer.status(error.message); }
  }

  return { start, mood: session.mood };
}
