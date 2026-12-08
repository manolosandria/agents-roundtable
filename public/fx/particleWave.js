// Superficie ondulada de puntos que nacen, derivan y mueren: nunca es la misma imagen deformada.
import { fitCanvas, clearCanvas } from './surface.js';

const AREA_PER_PARTICLE = 80;
const ROWS = 11;
// Alinear a una rejilla da el aspecto de matriz de puntos.
const CELL = 7;

function createSwarm(random) {
  const particles = [];
  let born = 0;
  function spawn(time, age = 0) {
    born++;
    const life = 4000 + random() * 7000;
    return { u: random(), row: Math.floor(random() * ROWS), drift: 0.004 + random() * 0.012, life, start: time - age * life };
  }
  function resize(target, time) {
    while (particles.length < target) particles.push(spawn(time, random()));
    particles.length = target;
  }
  const renew = time => particles.forEach((particle, i) => { if (time - particle.start >= particle.life) particles[i] = spawn(time); });
  return { particles, resize, renew, births: () => born };
}

function project(noise, particle, time, width, height) {
  const depth = particle.row / (ROWS - 1);
  const u = (particle.u + particle.drift * (time - particle.start) / 1000) % 1;
  const swell = noise(u * 3.2 + time / 9000, depth * 2.4 - time / 13000) + 0.5 * noise(u * 8 - time / 5000, depth * 5);
  const x = Math.round(u * width / CELL) * CELL;
  return { x, y: height * (0.22 + depth * 0.56) + swell * height * 0.24, size: 0.7 + depth * 1.3, depth };
}

function paint(context, noise, particle, time, width, height) {
  const age = (time - particle.start) / particle.life;
  const point = project(noise, particle, time, width, height);
  context.globalAlpha = Math.max(0, Math.sin(Math.PI * age)) * (0.3 + point.depth * 0.7);
  context.fillRect(point.x, point.y, point.size, point.size);
}

export function createParticleWave({ canvas, noise, random, ratio, maxCount }) {
  const swarm = createSwarm(random);

  function draw(time) {
    const { context, width, height } = fitCanvas(canvas, ratio);
    swarm.resize(Math.min(maxCount, Math.floor(width * height / AREA_PER_PARTICLE)), time);
    swarm.renew(time);
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#e8e8e8';
    for (const particle of swarm.particles) paint(context, noise, particle, time, width, height);
    context.globalAlpha = 1;
  }

  return { decorative: true, draw, clear: () => clearCanvas(canvas), count: () => swarm.particles.length, births: swarm.births };
}
