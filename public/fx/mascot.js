// Mayordomo digital: esfera de puntos con sombrero, monóculo con cadena y bigote.
import { fitCanvas, clearCanvas } from './surface.js';

const POINTS = 520;
const EXPRESSIONS = {
  idle: { eye: 7, brow: 0, curl: 0, speed: 0.00018, jitter: 0.015, pulse: 0 },
  listening: { eye: 8, brow: -2, curl: 1, speed: 0.00022, jitter: 0.02, pulse: 0.045 },
  thinking: { eye: 5, brow: 2, curl: 0, speed: 0.0006, jitter: 0.14, pulse: 0 },
  executing: { eye: 6, brow: 0, curl: 1, speed: 0.0012, jitter: 0.09, pulse: 0.02 },
  waiting: { eye: 10, brow: -5, curl: 0, speed: 0.0003, jitter: 0.03, pulse: 0.025 },
  error: { eye: 6, brow: 6, curl: -5, speed: 0.0001, jitter: 0.06, pulse: 0 },
  done: { eye: 2, brow: -3, curl: 6, speed: 0.0004, jitter: 0.02, pulse: 0.03 },
};
export const expressionFor = mood => EXPRESSIONS[mood] ?? EXPRESSIONS.idle;

// Espiral de Fibonacci: reparte puntos uniformes sobre una esfera.
const SPHERE = Array.from({ length: POINTS }, (_, i) => {
  const y = 1 - 2 * (i + 0.5) / POINTS, radius = Math.sqrt(1 - y * y), angle = i * 2.39996323;
  return { x: Math.cos(angle) * radius, y, z: Math.sin(angle) * radius };
});

const isBlinking = time => time % 4300 > 4100;

function paintBody(context, noise, look, time) {
  const turn = time * look.speed, cos = Math.cos(turn), sin = Math.sin(turn);
  const swell = 1 + look.pulse * Math.sin(time / 260);
  SPHERE.forEach(({ x, y, z }, i) => {
    const depth = z * cos - x * sin;
    const radius = 42 * swell * (1 + look.jitter * noise(i * 0.17, time / 700));
    context.globalAlpha = 0.18 + (depth + 1) * 0.3;
    context.fillRect((x * cos + z * sin) * radius, y * radius, 1.2, 1.2);
  });
  context.globalAlpha = 1;
}

function stroke(context, trace) {
  context.beginPath();
  trace(context);
  context.stroke();
}

function paintHat(context) {
  stroke(context, c => { c.moveTo(-21, -42); c.lineTo(-23, -70); c.quadraticCurveTo(0, -76, 23, -70); c.lineTo(21, -42); });
  stroke(context, c => c.ellipse(0, -41, 36, 6, 0, 0, Math.PI * 2));
  stroke(context, c => { c.moveTo(-21, -50); c.quadraticCurveTo(0, -46, 21, -50); });
}

function paintMonocle(context, time) {
  const sway = Math.sin(time / 900) * 3;
  stroke(context, c => c.ellipse(-15, -10, 13, 13, 0, 0, Math.PI * 2));
  context.setLineDash([1.5, 3]);
  stroke(context, c => { c.moveTo(-27, -6); c.bezierCurveTo(-40 + sway, 8, -34 + sway, 28, -29 + sway, 46); });
  context.setLineDash([]);
}

function paintEyes(context, look, open) {
  for (const x of [-15, 14]) {
    context.beginPath();
    context.ellipse(x, -10, 3.2, Math.max(1, open ? look.eye : 1), 0, 0, Math.PI * 2);
    context.fill();
    const lean = x < 0 ? 1 : -1;
    stroke(context, c => { c.moveTo(x - 7, -27 - look.brow * lean / 2); c.lineTo(x + 7, -27 + look.brow * lean / 2); });
  }
}

function paintMustache(context, look) {
  for (const side of [-1, 1]) {
    context.beginPath();
    context.moveTo(0, 11);
    context.bezierCurveTo(side * 8, 4, side * 19, 13, side * 30, 12 - look.curl);
    context.bezierCurveTo(side * 22, 24 - look.curl / 2, side * 8, 22, 0, 15);
    context.fill();
  }
}

export function createMascot({ canvas, noise, mood, ratio }) {
  function draw(time) {
    const { context, width, height } = fitCanvas(canvas, ratio);
    const look = expressionFor(mood()), scale = Math.min(width / 110, height / 140);
    context.clearRect(0, 0, width, height);
    context.save();
    context.translate(width / 2, height * 0.58 + Math.sin(time / 1100) * 3);
    context.scale(scale, scale);
    context.fillStyle = context.strokeStyle = '#f5f5f5';
    context.lineWidth = 1.6;
    paintBody(context, noise, look, time);
    paintHat(context);
    paintMonocle(context, time);
    paintEyes(context, look, !isBlinking(time));
    paintMustache(context, look);
    context.restore();
  }
  return { decorative: false, draw, clear: () => clearCanvas(canvas) };
}
