// Agentes de la sala: estado y desglose de consumo. El alta vive en agentForm.js.
import { usageRows, roomUsageSummary } from '../core/agentMetrics.js';
import { formatTokens } from '../core/format.js';
import { createAgentForm } from './agentForm.js';

const ENGINE_NAMES = { codex: 'Codex', claude: 'Claude' };

function buttons(dom, agent, { actions, confirm }) {
  const lead = agent.role === 'orchestrator';
  const remove = () => { if (confirm(`¿Quitar a ${agent.name} de la sala?`)) actions.remove(agent.id); };
  return dom.h('div', { className: 'row' },
    dom.button(agent.active ? 'Pausar' : 'Activar', () => actions.patch(agent.id, { active: !agent.active }), { className: 'ghost' }),
    dom.button('Editar', () => actions.customize(agent.engine), { className: 'ghost' }),
    dom.button(lead ? 'Quitar ★' : '★', () => actions.patch(agent.id, { role: lead ? 'member' : 'orchestrator' }), { className: 'ghost', title: 'Orquestador' }),
    dom.button('Quitar', remove, { className: 'ghost danger' }));
}

const rowClasses = (agent, speakingId) => ['agent', agent.active ? '' : 'off', agent.id === speakingId ? 'speaking' : ''].filter(Boolean).join(' ');
const describe = agent => `${ENGINE_NAMES[agent.engine]} · ${agent.model || 'modelo por defecto'} · ${agent.effort || 'esfuerzo por defecto'}`;

function agentRow(dom, agent, speakingId, handlers) {
  const name = (agent.role === 'orchestrator' ? '★ ' : '') + agent.name;
  return dom.h('li', { className: rowClasses(agent, speakingId), 'data-id': agent.id, title: agent.persona || 'Sin rol' },
    dom.h('div', {}, dom.h('b', {}, name), dom.h('small', {}, describe(agent))), buttons(dom, agent, handlers));
}

const usageItem = (dom, row) => dom.h('li', { className: row.warn ? 'warn' : '', title: row.title },
  dom.h('span', {}, (row.warn ? '⚠ ' : '') + row.name), dom.h('span', {}, formatTokens(row.tokens)));

function usageNodes(dom, room) {
  const summary = roomUsageSummary(room.usage);
  if (!summary) return [];
  return [
    dom.h('h3', {}, 'Consumo por agente'),
    dom.h('p', { className: 'caption ' + summary.level, title: summary.title }, summary.text),
    dom.h('ul', {}, ...usageRows(room).map(row => usageItem(dom, row))),
  ];
}

export function createAgentsView(dom, { actions, confirm }) {
  const list = dom.h('ul', { className: 'agent-list' });
  const usage = dom.h('div', { className: 'usage' });
  const form = createAgentForm(dom, { add: actions.add });
  let speakingId = null;

  return {
    root: dom.h('div', { className: 'agents-view' }, list, form.root, usage),
    setConfig: form.setConfig,
    update(room) {
      list.replaceChildren(...room.agents.map(agent => agentRow(dom, agent, speakingId, { actions, confirm })));
      usage.replaceChildren(...usageNodes(dom, room));
    },
    speaking(id) {
      speakingId = id;
      for (const node of list.children) node.classList.toggle('speaking', node.dataset.id === id);
    },
  };
}
