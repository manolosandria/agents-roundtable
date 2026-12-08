export const MOOD_LABELS = {
  idle: 'En reposo', listening: 'Escuchando', thinking: 'Pensando', executing: 'Ejecutando',
  waiting: 'Esperando tu aprobación', error: 'Algo falló', done: 'Tarea completada',
};

const AURA = { idle: 0.22, listening: 0.4, thinking: 0.65, executing: 1, waiting: 0.55, error: 0.35, done: 0.5 };
export const auraLevel = mood => AURA[mood] ?? AURA.idle;

const isThinking = draft => draft?.activity === 'Pensando' && !draft.text;

// El orden es la prioridad: lo que necesita de ti gana sobre lo decorativo.
const RULES = [
  ['waiting', s => s.pending > 0],
  ['thinking', s => s.running && isThinking(s.draft)],
  ['executing', s => s.running],
  ['listening', s => s.typing],
  ['error', s => s.failed],
  ['done', s => s.doneUntil > s.now],
];

export const agentMood = snapshot => RULES.find(([, applies]) => applies(snapshot))?.[0] ?? 'idle';

export function turnFailed(messages) {
  const since = messages.findLastIndex(m => m.role === 'human') + 1;
  const last = messages.slice(since).findLast(m => m.role === 'system' && m.kind === 'turn');
  return !!last?.text.startsWith('✖');
}
