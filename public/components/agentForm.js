// Alta de un agente en la sala.
import { effortOptions } from './agentCustomization.js';

const createFields = dom => ({
  name: dom.h('input', { name: 'name', maxLength: 24, placeholder: 'Nombre', required: true }),
  engine: dom.h('select', { name: 'engine', 'aria-label': 'Motor' }),
  model: dom.h('input', { name: 'model', maxLength: 64, placeholder: 'Modelo (vacío = por defecto)' }),
  effort: dom.h('select', { name: 'effort', 'aria-label': 'Esfuerzo' }),
  persona: dom.h('textarea', { name: 'persona', rows: 2, maxLength: 1500, placeholder: 'Rol: p. ej. crítico de seguridad' }),
  orchestrator: dom.h('input', { name: 'orchestrator', type: 'checkbox' }),
});

const agentFrom = fields => ({
  name: fields.name.value.trim(), engine: fields.engine.value, model: fields.model.value.trim(), effort: fields.effort.value,
  persona: fields.persona.value, role: fields.orchestrator.checked ? 'orchestrator' : 'member',
});

function clear(fields) {
  for (const key of ['name', 'model', 'persona']) fields[key].value = '';
  fields.orchestrator.checked = false;
}

function fillOptions(dom, fields, config) {
  fields.engine.replaceChildren(...Object.entries(config.engines).map(([value, text]) => dom.h('option', { value }, text)));
  fields.engine.value = Object.keys(config.engines)[0];
  fields.effort.replaceChildren(...effortOptions(dom, config.efforts));
  fields.effort.value = '';
}

export function createAgentForm(dom, { add }) {
  const fields = createFields(dom);
  const root = dom.h('form', { className: 'stack add-agent' }, dom.h('h3', {}, 'Añadir agente'),
    dom.h('div', { className: 'row' }, fields.name, fields.engine), dom.h('div', { className: 'row' }, fields.model, fields.effort),
    fields.persona, dom.h('label', { className: 'check' }, fields.orchestrator, 'Orquestador'), dom.h('button', { type: 'submit' }, 'Añadir agente'));
  root.addEventListener('submit', async event => {
    event.preventDefault();
    // Si el servidor rechaza el alta, lo escrito se conserva para corregirlo.
    if (await add(agentFrom(fields)) !== false) clear(fields);
  });
  return { root, setConfig: config => fillOptions(dom, fields, config) };
}
