// Un solo bucle para todos los efectos: se detiene si nadie puede verlo.
function createLayers() {
  const layers = new Set();
  const clock = { enabled: true, time: 0 };
  return {
    clock,
    add(layer) { layers.add(layer); return () => layers.delete(layer); },
    redraw: () => layers.forEach(layer => { if (clock.enabled || !layer.decorative) layer.draw(clock.time); }),
    clearDecorative: () => layers.forEach(layer => { if (layer.decorative) layer.clear(); }),
  };
}

function createLoop({ requestFrame, cancelFrame, minInterval }, mayAnimate, paint) {
  let handle = null, drawnAt = -Infinity;
  function tick(time) {
    handle = requestFrame(tick);
    if (time - drawnAt < minInterval) return;
    drawnAt = time;
    paint(time);
  }
  return {
    running: () => handle !== null,
    sync() {
      if (mayAnimate() && handle === null) handle = requestFrame(tick);
      if (!mayAnimate() && handle !== null) { cancelFrame(handle); handle = null; }
    },
  };
}

function createControls(layers, loop, session) {
  return {
    add: layers.add,
    redraw: layers.redraw,
    running: loop.running,
    start() { session.started = true; layers.redraw(); loop.sync(); },
    stop() { session.started = false; loop.sync(); },
    setEnabled(value) {
      layers.clock.enabled = value;
      if (!value) layers.clearDecorative();
      layers.redraw();
      loop.sync();
    },
  };
}

export function createAnimator({ requestFrame, cancelFrame, document, reducedMotion, minInterval = 33 }) {
  const layers = createLayers(), session = { started: false };
  const mayAnimate = () => session.started && layers.clock.enabled && !document.hidden && !reducedMotion.matches;
  const loop = createLoop({ requestFrame, cancelFrame, minInterval }, mayAnimate, time => {
    layers.clock.time = time;
    layers.redraw();
  });
  document.addEventListener('visibilitychange', loop.sync);
  reducedMotion.addEventListener('change', loop.sync);
  return createControls(layers, loop, session);
}
