// Avanza el texto visible hacia el objetivo, más rápido cuanto más falta.
function finish(node, state) {
  state.running = false;
  node.textContent = state.shown = state.target;
  state.done?.();
}

function step(node, state, frame) {
  const left = state.target.length - state.shown.length;
  if (left <= 0) return finish(node, state);
  state.shown = state.target.slice(0, state.shown.length + Math.max(2, Math.ceil(left / 25)));
  node.textContent = state.shown;
  frame(() => step(node, state, frame));
}

function retarget(states, node, target, done) {
  const state = states.get(node) ?? { shown: node.textContent, running: false };
  states.set(node, state);
  Object.assign(state, { target, done });
  if (!target.startsWith(state.shown)) state.shown = '';
  return state;
}

export function createTypewriter({ frame, instant }) {
  const states = new WeakMap();
  return function type(node, target, done) {
    const state = retarget(states, node, target, done);
    if (instant()) return finish(node, state);
    if (state.running) return;
    state.running = true;
    frame(() => step(node, state, frame));
  };
}
