// Acciones del usuario sobre salas y agentes. Cada fallo se muestra en la línea de estado.
import { forgetChat } from './core/chatLibrary.js';

const resetQuestion = (name, keep) => `¿Reiniciar el historial de «${name}»? Se guarda una copia en data/archive y el chat queda vacío${keep ? ', conservando el resumen.' : ' y sin resumen.'}`;
const compactText = reply => (reply.failed ? 'No se pudo comprimir; el historial sigue completo.' : reply.compacted ? 'Historial comprimido.' : 'No había nada que comprimir.');

const guardWith = session => work => async (...args) => {
  try { await work(...args); return true; }
  catch (error) { session.status(error.message); return false; }
};

function chatActions({ api, session, library, ask, confirm }, guard) {
  const rename = guard(async target => {
    if (target.running) return session.status('No se puede renombrar una sala en marcha.');
    const name = ask('Nombre del chat:', target.name)?.trim();
    if (!name || name === target.name) return;
    await api.patch(target.id, { name });
    await session.refresh(target.id);
  });
  const remove = guard(async target => {
    if (!confirm(`¿Borrar la sala «${target.name}» y todo su historial? No se puede deshacer.`)) return;
    await api.remove(target.id);
    library.apply(forgetChat, target.id);
    await session.dropped(target.id);
  });
  return { rename, remove, newChat: guard(async () => session.open((await api.create('')).id)) };
}

function agentActions({ api, session }, guard) {
  const current = () => session.room().id;
  return {
    stop: guard(() => api.stop(current())),
    decide: guard(async (approvalId, approve, note) => { await api.decide(current(), approvalId, approve, note); await session.refresh(current()); }),
    addAgent: guard(async agent => { await api.addAgent(current(), agent); session.status('Agente añadido.'); }),
    patchAgent: guard((agentId, patch) => api.patchAgent(current(), agentId, patch)),
    removeAgent: guard(agentId => api.removeAgent(current(), agentId)),
  };
}

function historyActions({ api, session, confirm }, guard) {
  const current = () => session.room().id;
  return {
    save: guard(async patch => { await api.patch(current(), patch); await session.refresh(current()); session.status('Sala guardada.'); }),
    compact: guard(async () => {
      session.status('Comprimiendo historial…');
      const reply = await api.compact(current());
      await session.refresh(current());
      session.status(compactText(reply));
    }),
    reset: guard(async keepSummary => {
      if (!confirm(resetQuestion(session.room().name, keepSummary))) return;
      await api.reset(current(), keepSummary);
      await session.refresh(current());
      session.status('Historial reiniciado.');
    }),
  };
}

const networkToggle = ({ api, session }) => async on => {
  try {
    const reply = await api.patch(session.room().id, { network: on });
    session.status(reply.network ? 'Red activada.' : 'Red desactivada.');
    return reply.network === true;
  } catch (error) {
    session.status(error.message);
    return session.room().network === true;
  }
};

export function createRoomActions(deps) {
  const guard = guardWith(deps.session);
  return { guard, network: networkToggle(deps), ...chatActions(deps, guard), ...agentActions(deps, guard), ...historyActions(deps, guard) };
}
