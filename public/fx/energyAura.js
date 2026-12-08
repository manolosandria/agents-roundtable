// Aura ascendente sobre el separador: picos irregulares por ruido, nunca ondas periódicas.
import { fitCanvas, clearCanvas } from './surface.js';

const COLUMN = 5;

export function auraHeights(noise, columns, time, level) {
  const seconds = time / 1000;
  return Array.from({ length: columns }, (_, i) => {
    const swell = noise(i * 0.045 + seconds * 0.11, seconds * 0.23);
    const spike = noise(i * 0.31 - seconds * 0.4, seconds * (0.5 + level));
    const flicker = noise(i * 0.9, seconds * (1.6 + level * 2));
    const peak = Math.max(0, spike * 0.8 + swell * 0.5) ** 2;
    return Math.min(1, (0.06 + peak + Math.max(0, flicker) * 0.12) * (0.35 + level * 0.65));
  });
}

// Lengua de energía: base ancha y punta fina, inclinada para que no parezca una barra.
function paintPlume(context, x, reach, lean, height) {
  const top = height - Math.max(3, reach * height), half = COLUMN * (1 + reach * 1.6), waist = height - (height - top) * 0.3;
  const glow = context.createLinearGradient(0, height, 0, top);
  glow.addColorStop(0, `rgba(255,255,255,${0.1 + reach * 0.4})`);
  glow.addColorStop(0.5, `rgba(215,222,230,${0.03 + reach * 0.14})`);
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = glow;
  context.beginPath();
  context.moveTo(x - half, height);
  context.quadraticCurveTo(x - half * 0.15, waist, x + lean, top);
  context.quadraticCurveTo(x + half * 0.15, waist, x + half, height);
  context.fill();
}

function paintBase(context, width, height, level) {
  context.fillStyle = `rgba(255,255,255,${0.18 + level * 0.2})`;
  context.fillRect(0, height - 4, width, 4);
  context.fillStyle = `rgba(255,255,255,${0.75 + level * 0.25})`;
  context.fillRect(0, height - 1.5, width, 1.5);
}

export function createEnergyAura({ canvas, noise, level, ratio }) {
  function draw(time) {
    const { context, width, height } = fitCanvas(canvas, ratio);
    const intensity = level();
    context.clearRect(0, 0, width, height);
    context.globalCompositeOperation = 'lighter';
    context.filter = 'blur(2px)';
    auraHeights(noise, Math.ceil(width / COLUMN) + 1, time, intensity)
      .forEach((reach, i) => paintPlume(context, i * COLUMN, reach, noise(i * 0.7, time / 1400) * COLUMN * 2, height));
    context.filter = 'none';
    paintBase(context, width, height, intensity);
    context.globalCompositeOperation = 'source-over';
  }
  return { decorative: true, draw, clear: () => clearCanvas(canvas) };
}
