// AgentUsagePanel: Codex a la izquierda, mascota al centro y Claude Code a la derecha.
import { engineMeter, limitLines } from '../core/agentMetrics.js';
import { MOOD_LABELS } from '../core/agentMood.js';
import { formatTokens } from '../core/format.js';
import { iconNode } from '../ui/icons.js';

const TITLES = { codex: 'Codex', claude: 'Claude Code' };
const NO_LIMITS = { codex: 'Codex no informa de sus límites en este modo.', claude: 'Límites de cuenta: aún sin medir.' };
const percentText = percent => (percent > 0 && percent < 10 ? percent.toFixed(1) : String(Math.round(percent))) + ' %';

function enginePanel(dom, engine, customize) {
  const metrics = dom.h('div', { className: 'meter' });
  const button = dom.button('Personalización por agente', () => customize(engine), { className: 'customize' });
  button.append(iconNode(dom, 'arrow'));
  const node = dom.h('section', { className: 'engine ' + engine, 'aria-label': TITLES[engine] },
    dom.h('h2', {}, TITLES[engine]), dom.h('div', { className: 'engine-row' }, metrics, button));
  return { node, metrics };
}

function limitsNodes(dom, engine, lines) {
  if (!lines) return [dom.h('p', { className: 'caption' }, NO_LIMITS[engine])];
  return lines.map(line => dom.h('p', { className: 'caption limit ' + line.level }, `${line.label}: ${line.text}`));
}

function meterNodes(dom, engine, meter) {
  const bar = dom.h('progress', { max: 100, value: Math.min(meter.percent, 100), 'aria-label': `Consumo de ${TITLES[engine]} sobre el presupuesto de la sala` });
  const share = `${percentText(meter.percent)} del presupuesto · Quedan ${formatTokens(meter.remaining)} de ${formatTokens(meter.budget)} (compartido)`;
  return [
    dom.h('p', { className: 'caption' }, 'Consumo en la sala / restante'),
    dom.h('p', { className: 'figure' }, `${formatTokens(meter.used)} tokens`),
    bar,
    dom.h('p', { className: 'caption' }, share),
  ];
}

function panelContent(dom, engine, room, lines) {
  const meter = engineMeter(room, engine);
  if (!meter) return [dom.h('p', { className: 'caption' }, 'Sin sala abierta.')];
  return [...meterNodes(dom, engine, meter), ...limitsNodes(dom, engine, lines)];
}

export function createAgentDeck(dom, { customize, now }) {
  const canvas = dom.h('canvas', { className: 'mascot', 'aria-hidden': 'true' });
  const mood = dom.h('p', { className: 'mood', role: 'status' }, MOOD_LABELS.idle);
  const panels = { codex: enginePanel(dom, 'codex', customize), claude: enginePanel(dom, 'claude', customize) };
  const root = dom.h('div', { className: 'deck' }, panels.codex.node, dom.h('div', { className: 'butler-stage' }, canvas, mood), panels.claude.node);

  return {
    root, canvas,
    update(room, limits) {
      for (const [engine, { metrics }] of Object.entries(panels)) {
        metrics.replaceChildren(...panelContent(dom, engine, room, limitLines(limits, engine, now())));
      }
    },
    setMood(name) { mood.textContent = MOOD_LABELS[name]; mood.setAttribute('data-mood', name); },
  };
}
