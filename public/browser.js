// Único punto que toca las APIs del navegador.
import { createApi, createRoomApi } from './api.js';
import { createAnimator } from './fx/animator.js';
import { createStage } from './fx/stage.js';

function encodeFile(window, file) {
  return new Promise((done, fail) => {
    const reader = new window.FileReader();
    reader.onload = () => done(String(reader.result).slice(String(reader.result).indexOf(',') + 1));
    reader.onerror = () => fail(Error('No se pudo leer ' + file.name));
    reader.readAsDataURL(file);
  });
}

function notifications(window) {
  const permission = () => window.Notification?.permission ?? 'unsupported';
  return {
    permission,
    requestPermission: () => window.Notification.requestPermission(),
    notify(title, body) {
      if (window.document.hidden && permission() === 'granted') new window.Notification(title, { body });
    },
  };
}

function uploadTimeout(window, ms) {
  const controller = new window.AbortController();
  const timer = window.setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, done: () => window.clearTimeout(timer) };
}

function visuals(window) {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const frame = callback => window.requestAnimationFrame(callback);
  const cancelFrame = handle => window.cancelAnimationFrame(handle);
  const animator = createAnimator({ requestFrame: frame, cancelFrame, document: window.document, reducedMotion });
  return {
    frame,
    instant: () => reducedMotion.matches || window.document.hidden,
    effects: createStage({ animator, ratio: window.devicePixelRatio, random: () => Math.random() }),
  };
}

const dialogsAndClocks = window => ({
  confirm: message => window.confirm(message),
  ask: (message, initial) => window.prompt(message, initial),
  makeId: () => window.crypto.randomUUID(),
  now: () => Date.now(),
  later: (callback, ms) => window.setTimeout(callback, ms),
  every: (callback, ms) => window.setInterval(callback, ms),
});

const files = window => ({
  encode: file => encodeFile(window, file),
  preview: file => window.URL.createObjectURL(file),
  timeout: ms => uploadTimeout(window, ms),
});

export function createBrowserEnv(window) {
  return {
    document: window.document,
    storage: window.localStorage,
    api: createRoomApi(createApi((path, options) => window.fetch(path, options))),
    events: url => new window.EventSource(url),
    ...dialogsAndClocks(window),
    ...files(window),
    ...visuals(window),
    ...notifications(window),
  };
}
