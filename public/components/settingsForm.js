// Campos, disposición y textos explicativos de los ajustes de sala.
import { formatClock } from '../core/format.js';

const TOOLS = [['none', 'Ninguna (solo conversación)'], ['read', 'Leer la carpeta'], ['write', 'Leer y editar la carpeta']];
const TOOLS_TEXT = {
  none: () => 'Los agentes solo conversan. Corren en una carpeta temporal vacía.',
  read: () => 'Codex y Claude pueden leer la carpeta. No pueden modificar nada.',
  write: network => `Claude: edita dentro de la carpeta, comandos solo de una lista segura y los que apruebes; borrar, push, instalar y red están bloqueados. Codex: sandbox de Windows ${network ? 'con red (puede salir a internet)' : 'sin red'}, puede escribir en la carpeta (incluso borrar), así que aquí pedir permiso es de palabra. Usa git para poder deshacer.`,
};
const lines = text => text.split('\n').map(line => line.trim()).filter(Boolean);
const rule = line => { const at = line.indexOf('|'); return { label: line.slice(0, at).trim(), pattern: line.slice(at + 1).trim() }; };
const input = (dom, name, props = {}) => dom.h('input', { name, ...props });
const area = (dom, name, rows) => dom.h('textarea', { name, rows });

export const createFields = dom => ({
  workspace: input(dom, 'workspace', { placeholder: 'C:\\ruta\\al\\proyecto (vacío = raíz de la app)' }),
  tools: dom.h('select', { name: 'tools' }, ...TOOLS.map(([value, text]) => dom.h('option', { value }, text))),
  network: input(dom, 'network', { type: 'checkbox' }),
  maxTurns: input(dom, 'maxTurns', { type: 'number', min: 1, max: 30 }),
  tokenBudget: input(dom, 'tokenBudget', { type: 'number', min: 1, step: 1 }),
  profile: input(dom, 'profile', { maxLength: 24, placeholder: 'vacío = tus sesiones globales' }),
  notify: input(dom, 'notify', { type: 'checkbox' }),
  allow: area(dom, 'allow', 3),
  sensitive: area(dom, 'sensitive', 6),
  keepSummary: input(dom, 'keepSummary', { type: 'checkbox', checked: true }),
});

export function createNotes(dom) {
  const note = () => dom.h('p', { className: 'caption' });
  return { tools: note(), network: note(), profile: note(), history: note() };
}

const label = (dom, text, field) => dom.h('label', {}, text, field);
const check = (dom, field, text) => dom.h('label', { className: 'check' }, field, text);

const accessSection = (dom, fields, notes, extra) => [
  label(dom, 'Carpeta del proyecto', fields.workspace), dom.h('p', { className: 'caption' }, 'Ahí leen y editan los agentes. Vacía = la propia app.'), extra.root,
  label(dom, 'Herramientas', fields.tools), notes.tools, check(dom, fields.network, 'Dar red a Codex (salir a internet)'), notes.network,
];

const limitsSection = (dom, fields, notes) => [
  label(dom, 'Tope de turnos por mensaje', fields.maxTurns), label(dom, 'Presupuesto de tokens', fields.tokenBudget),
  dom.h('p', { className: 'caption' }, 'Solo cuenta entrada sin caché + salida. Las CLI no informan el saldo real de tu cuenta.'),
  label(dom, 'Perfil de cuentas', fields.profile), notes.profile, check(dom, fields.notify, 'Notificarme cuando me necesiten'),
  label(dom, 'Reglas aprobadas (Claude), una por línea', fields.allow), label(dom, 'Siempre pasan por mí: «Etiqueta | patrón regex», una por línea', fields.sensitive),
];

const historySection = (dom, fields, notes, buttons) => [
  notes.history, buttons.compact, check(dom, fields.keepSummary, 'Conservar resumen al reiniciar'), buttons.reset, buttons.remove,
];

export const layout = (dom, { fields, notes, extra, buttons }) => dom.h('form', { className: 'stack' }, dom.h('h2', {}, 'Sala'),
  ...accessSection(dom, fields, notes, extra), ...limitsSection(dom, fields, notes),
  dom.h('button', { type: 'submit' }, 'Guardar sala'), ...historySection(dom, fields, notes, buttons));

const profileText = profile => (profile
  ? `Esta sala usa cuentas propias. Inicia sesión una vez: $env:CODEX_HOME="…\\data\\profiles\\${profile}\\codex"; codex login  y  $env:CLAUDE_CONFIG_DIR="…\\data\\profiles\\${profile}\\claude"; claude`
  : 'Usa las sesiones de Codex y Claude que tengas iniciadas en Windows.');
const historyText = summary => (summary
  ? `Resumen guardado (${formatClock(summary.at)}, ${summary.text.length} caracteres).`
  : 'Sin resumen: los agentes reciben el historial completo.');
const networkText = room => (room.network ? 'Codex tiene red en esta sala.' : 'Sin red (por defecto).') + (room.tools !== 'write' ? ' Solo tiene efecto con «Leer y editar la carpeta».' : '');

export function describe(notes, fields, room) {
  notes.tools.textContent = TOOLS_TEXT[fields.tools.value](fields.network.checked);
  notes.network.textContent = networkText(room);
  notes.history.textContent = historyText(room.summary);
  notes.profile.textContent = profileText(room.profile);
}

export function patchFrom(fields, room) {
  const workspace = fields.workspace.value;
  return {
    // La carpeta solo viaja si cambia: con carpetas adicionales el servidor revalida y daría 409 en marcha.
    ...(workspace.trim() !== room.workspace ? { workspace } : {}),
    ...(fields.tokenBudget.value ? { tokenBudget: Number(fields.tokenBudget.value) } : {}),
    tools: fields.tools.value, maxTurns: Number(fields.maxTurns.value), profile: fields.profile.value, notify: fields.notify.checked,
    allow: lines(fields.allow.value), sensitive: lines(fields.sensitive.value).map(rule),
  };
}

export function fill(fields, room) {
  const values = {
    workspace: room.workspace, tools: room.tools, maxTurns: room.maxTurns, profile: room.profile,
    tokenBudget: room.usage?.budget || 1_000_000, allow: room.allow.join('\n'),
    sensitive: room.sensitive.map(s => `${s.label} | ${s.pattern}`).join('\n'),
  };
  for (const [name, value] of Object.entries(values)) fields[name].value = value;
  fields.notify.checked = room.notify;
  fields.network.checked = room.network === true;
}
