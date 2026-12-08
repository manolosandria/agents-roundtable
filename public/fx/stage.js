// Conecta los lienzos de la interfaz con el bucle de animación.
import { createNoise } from './noise.js';
import { createParticleWave } from './particleWave.js';
import { createEnergyAura } from './energyAura.js';
import { createMascot } from './mascot.js';
import { auraLevel } from '../core/agentMood.js';

export function createStage({ animator, ratio, random }) {
  const noise = createNoise(11);
  const wave = (canvas, maxCount) => createParticleWave({ canvas, noise, random, ratio, maxCount });

  function mount({ chatCanvas, sidebarCanvas, auraCanvas, mascotCanvas, mood }) {
    animator.add(wave(chatCanvas, 1100));
    animator.add(wave(sidebarCanvas, 700));
    animator.add(createEnergyAura({ canvas: auraCanvas, noise, ratio, level: () => auraLevel(mood()) }));
    animator.add(createMascot({ canvas: mascotCanvas, noise, ratio, mood }));
    animator.start();
  }

  return { mount, enable: value => animator.setEnabled(value), redraw: () => animator.redraw() };
}
