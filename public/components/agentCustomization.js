// AgentCustomization: modelo, esfuerzo, rol y orquestación de cada agente.
import { createDialog } from '../ui/dialog.js';

export const effortOptions = (dom, efforts) => efforts.map(value => dom.h('option', { value }, value ? 'Esfuerzo ' + value : 'Esfuerzo por defecto'));

function agentFields(dom, agent, efforts) {
  const effort = dom.h('select', { name: 'effort' }, ...effortOptions(dom, efforts));
  effort.value = agent.effort || '';
  return {
    effort,
    model: dom.h('input', { name: 'model', maxLength: 64, value: agent.model || '', placeholder: 'Modelo (vacío = por defecto)' }),
    persona: dom.h('textarea', { name: 'persona', rows: 3, maxLength: 1500, value: agent.persona || '' }),
    orchestrator: dom.h('input', { name: 'orchestrator', type: 'checkbox', checked: agent.role === 'orchestrator' }),
  };
}

const patchOf = fields => ({
  model: fields.model.value.trim(), effort: fields.effort.value, persona: fields.persona.value,
  role: fields.orchestrator.checked ? 'orchestrator' : 'member',
});

function agentForm(dom, agent, { efforts, save }) {
  const fields = agentFields(dom, agent, efforts);
  const result = dom.h('span', { className: 'caption', role: 'status' });
  const form = dom.h('form', { className: 'stack' }, dom.h('h3', {}, agent.name),
    dom.h('label', {}, 'Modelo', fields.model), dom.h('label', {}, 'Esfuerzo', fields.effort), dom.h('label', {}, 'Rol', fields.persona),
    dom.h('label', { className: 'check' }, fields.orchestrator, 'Orquestador'),
    dom.h('div', { className: 'row' }, dom.h('button', { type: 'submit' }, 'Guardar ' + agent.name), result));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    try { await save(agent.id, patchOf(fields)); result.textContent = 'Guardado.'; }
    catch (error) { result.textContent = error.message; }
  });
  return form;
}

export function createCustomization(dom, { save }) {
  const dialog = createDialog(dom, 'Personalización por agente');
  let config = { engines: {}, efforts: [] };

  function open(room, engine) {
    const agents = room.agents.filter(a => a.engine === engine);
    const empty = dom.h('p', { className: 'caption' }, `No hay agentes de ${config.engines[engine]} en esta sala. Añádelos en «Agentes».`);
    const forms = agents.map(agent => agentForm(dom, agent, { efforts: config.efforts, save }));
    dialog.body.replaceChildren(...(forms.length ? forms : [empty]));
    dialog.show();
  }

  return { root: dialog.root, open, setConfig: value => { config = value; } };
}
