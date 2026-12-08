import test from 'node:test';
import assert from 'node:assert/strict';
import { createNoise } from '../../public/fx/noise.js';
import { fitCanvas } from '../../public/fx/surface.js';
import { createAnimator } from '../../public/fx/animator.js';
import { createParticleWave } from '../../public/fx/particleWave.js';
import { createEnergyAura, auraHeights } from '../../public/fx/energyAura.js';
import { createMascot, expressionFor } from '../../public/fx/mascot.js';
import { createStage } from '../../public/fx/stage.js';
import { fakeDocument } from './fake-dom.mjs';

const canvas = (width, height) => Object.assign(fakeDocument().createElement('canvas'), { clientWidth: width, clientHeight: height });
const sequence = () => { let n = 0; return () => (n = (n + 0.37) % 1); };
const painted = c => c.getContext('2d').calls.filter(([name]) => name === 'fill' || name === 'fillRect' || name === 'stroke').length;

test('ruido: acotado, determinista y continuo', () => {
  const noise = createNoise(7);
  const samples = Array.from({ length: 200 }, (_, i) => noise(i * 0.13, i * 0.07));
  assert.ok(samples.every(v => v >= -1 && v <= 1));
  assert.equal(noise(1.5, 2.5), createNoise(7)(1.5, 2.5));
  assert.notEqual(noise(1.5, 2.5), createNoise(8)(1.5, 2.5));
  assert.ok(Math.abs(noise(3, 3) - noise(3.001, 3)) < 0.02);
});

test('lienzo: escala por densidad con tope', () => {
  const c = canvas(100, 50);
  const fit = fitCanvas(c, 3);
  assert.deepEqual([c.width, c.height, fit.width, fit.height], [200, 100, 100, 50]);
  assert.deepEqual(c.getContext('2d').calls.at(-1), ['setTransform', 2, 0, 0, 2, 0, 0]);
});

function harness({ reduced = false, hidden = false } = {}) {
  const frames = [], drawn = [], cleared = [];
  const document = Object.assign(fakeDocument(), { hidden });
  const media = { matches: reduced, listeners: [], addEventListener(_, fn) { this.listeners.push(fn); } };
  const animator = createAnimator({ requestFrame: fn => frames.push(fn), cancelFrame: () => { frames.length = 0; }, document, reducedMotion: media, minInterval: 30 });
  const layer = (name, decorative = true) => ({ decorative, draw: t => drawn.push([name, t]), clear: () => cleared.push(name) });
  const step = t => frames.shift()?.(t);
  return { animator, frames, drawn, cleared, document, media, layer, step };
}

test('animador: dibuja a ritmo limitado y deja de pedir cuadros al ocultar la ventana', () => {
  const h = harness();
  h.animator.add(h.layer('a'));
  h.animator.start();
  h.step(100); h.step(110); h.step(140);
  assert.deepEqual(h.drawn.map(d => d[1]), [0, 100, 140]);
  h.document.hidden = true;
  h.document.body.dispatch('visibilitychange');
  assert.equal(h.frames.length, 0);
  assert.equal(h.animator.running(), false);
  h.document.hidden = false;
  h.document.body.dispatch('visibilitychange');
  assert.equal(h.animator.running(), true);
});

test('animador: con movimiento reducido solo pinta un cuadro fijo', () => {
  const h = harness({ reduced: true });
  h.animator.add(h.layer('a'));
  h.animator.start();
  assert.equal(h.frames.length, 0);
  h.animator.redraw();
  assert.equal(h.drawn.length, 2);
  h.media.matches = false;
  h.media.listeners.forEach(fn => fn());
  assert.equal(h.animator.running(), true);
});

test('animador: apagar efectos limpia lo decorativo y conserva la mascota fija', () => {
  const h = harness();
  h.animator.add(h.layer('fondo'));
  const remove = h.animator.add(h.layer('mascota', false));
  h.animator.start();
  h.drawn.length = 0;
  h.animator.setEnabled(false);
  assert.deepEqual(h.cleared, ['fondo']);
  assert.deepEqual(h.drawn.map(d => d[0]), ['mascota']);
  assert.equal(h.animator.running(), false);
  h.animator.setEnabled(true);
  assert.equal(h.animator.running(), true);
  remove();
  h.drawn.length = 0;
  h.animator.redraw();
  assert.deepEqual(h.drawn.map(d => d[0]), ['fondo']);
  h.animator.stop();
  assert.equal(h.animator.running(), false);
});

test('partículas: limita por tamaño, regenera y pinta', () => {
  const c = canvas(300, 100);
  const wave = createParticleWave({ canvas: c, noise: createNoise(1), random: sequence(), ratio: 1, maxCount: 80 });
  wave.draw(0);
  assert.equal(wave.count(), 80);
  const born = wave.births();
  for (let t = 100; t <= 20000; t += 100) wave.draw(t);
  assert.ok(wave.births() > born);
  assert.ok(painted(c) > 0);
  c.clientWidth = 100; c.clientHeight = 44;
  wave.draw(20100);
  assert.equal(wave.count(), 55);
  wave.clear();
  assert.equal(c.getContext('2d').calls.at(-1)[0], 'clearRect');
});

test('partículas: sin tamaño no hace nada', () => {
  const c = canvas(0, 0);
  const wave = createParticleWave({ canvas: c, noise: createNoise(1), random: sequence(), ratio: 1, maxCount: 80 });
  wave.draw(0);
  assert.equal(wave.count(), 0);
});

test('aura: alturas irregulares que crecen con la actividad', () => {
  const noise = createNoise(3);
  const calm = auraHeights(noise, 120, 5000, 0.2), busy = auraHeights(noise, 120, 5000, 1);
  assert.equal(calm.length, 120);
  assert.ok(calm.every(h => h >= 0 && h <= 1));
  assert.ok(busy.reduce((a, b) => a + b) > calm.reduce((a, b) => a + b));
  assert.ok(new Set(busy.map(h => h.toFixed(3))).size > 40);
  assert.notDeepEqual(auraHeights(noise, 120, 9000, 1), busy);
});

test('aura: pinta columnas y base según el nivel real', () => {
  const c = canvas(240, 80);
  let level = 0.2, asked = 0;
  const aura = createEnergyAura({ canvas: c, noise: createNoise(3), level: () => (asked++, level), ratio: 1 });
  aura.draw(0);
  assert.ok(painted(c) > 20);
  assert.equal(asked, 1);
  aura.clear();
  assert.equal(c.getContext('2d').calls.at(-1)[0], 'clearRect');
});

test('mascota: cada estado tiene su expresión', () => {
  const moods = ['idle', 'listening', 'thinking', 'executing', 'waiting', 'error', 'done'];
  assert.equal(new Set(moods.map(m => JSON.stringify(expressionFor(m)))).size, moods.length);
  assert.deepEqual(expressionFor('otro'), expressionFor('idle'));
});

test('mascota: dibuja todos los estados y parpadea', () => {
  const c = canvas(160, 170);
  let mood = 'idle';
  const mascot = createMascot({ canvas: c, noise: createNoise(2), mood: () => mood, ratio: 1 });
  for (mood of ['idle', 'listening', 'thinking', 'executing', 'waiting', 'error', 'done']) mascot.draw(1000);
  assert.ok(painted(c) > 100);
  assert.equal(mascot.decorative, false);
  const eyes = () => c.getContext('2d').calls.filter(([name, , , radiusX]) => name === 'ellipse' && radiusX === 3.2).map(call => call[4]);
  c.getContext('2d').calls.length = 0;
  mood = 'idle';
  mascot.draw(4150);
  const closed = Math.max(...eyes());
  c.getContext('2d').calls.length = 0;
  mascot.draw(2000);
  assert.ok(Math.max(...eyes()) > closed);
  mascot.clear();
  assert.equal(c.getContext('2d').calls.at(-1)[0], 'clearRect');
});

test('escenario: monta cuatro capas, anima y obedece el interruptor', () => {
  const added = [], seen = [];
  const animator = { add: layer => added.push(layer), start: () => seen.push('start'), redraw: () => seen.push('redraw'), setEnabled: v => seen.push(v) };
  const stage = createStage({ animator, ratio: 1, random: sequence() });
  stage.mount({ chatCanvas: canvas(100, 40), sidebarCanvas: canvas(100, 40), auraCanvas: canvas(100, 40), mascotCanvas: canvas(100, 100), mood: () => 'executing' });
  assert.deepEqual(added.map(layer => layer.decorative), [true, true, true, false]);
  added.forEach(layer => layer.draw(0));
  stage.enable(false);
  stage.redraw();
  assert.deepEqual(seen, ['start', false, 'redraw']);
});
