// ChatComposer: texto, adjuntos, modo de respuesta y acciones.
import { iconNode } from '../ui/icons.js';
import { bindFiles } from './composerFiles.js';

const MODES = [['discuss', 'Debatir (multi-turno)'], ['once', 'Una vuelta (cada uno una vez)'], ['note', 'Solo anotar']];
const ACTIONS = [['rename', 'Renombrar chat'], ['compact', 'Comprimir historial'], ['roomSettings', 'Ajustes de la sala']];
const HINT = 'Usa @Nombre o @todos. Ctrl+Enter envía.';

const iconButton = (dom, icon, label, run, props = {}) =>
  dom.button(iconNode(dom, icon), run, { className: 'ghost icon-only', title: label, 'aria-label': label, ...props });

const popover = (dom, icon, label, ...kids) => dom.h('details', { className: 'popover' },
  dom.h('summary', { title: label, 'aria-label': label }, iconNode(dom, icon)), dom.h('div', {}, ...kids));

function createParts(dom, actions) {
  const prompt = dom.h('textarea', { className: 'prompt', rows: 1, maxLength: 8000, placeholder: 'Escribe un mensaje…', title: HINT, 'aria-label': 'Mensaje' });
  const picker = dom.h('input', { type: 'file', multiple: true, hidden: true });
  const mode = dom.h('select', { value: 'discuss', 'aria-label': 'Cómo responden' }, ...MODES.map(([value, text]) => dom.h('option', { value }, text)));
  const note = dom.h('span', { className: 'caption', role: 'status' });
  const stop = iconButton(dom, 'stop', 'Detener', () => actions.stop(), { hidden: true });
  stop.append(dom.h('span', {}, 'Detener'));
  const form = dom.h('form', { className: 'composer-box' },
    iconButton(dom, 'clip', 'Adjuntar archivos o imágenes', () => picker.click()), picker, prompt, stop,
    iconButton(dom, 'send', 'Enviar', undefined, { type: 'submit' }));
  return { prompt, picker, mode, note, stop, form };
}

const messageFrom = ({ prompt, mode }, files) => {
  const text = prompt.value.trim() || (files.length ? '(adjuntos)' : '');
  return { text, mode: mode.value || 'discuss', ...(files.length ? { attachments: files } : {}) };
};

function createSubmit(parts, { attachments, send, typing }, status) {
  return async function submit(event) {
    event.preventDefault();
    if (attachments.busy()) return status('Espera a que terminen de subirse los adjuntos.');
    const message = messageFrom(parts, attachments.ids());
    if (!message.text) return parts.prompt.focus();
    try {
      await send(message);
      parts.prompt.value = '';
      attachments.clear();
      typing(false);
      status('');
    } catch (error) { status(error.message); }
  };
}

function bindTyping({ prompt, form }, typing) {
  prompt.addEventListener('keydown', event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) form.requestSubmit(); });
  prompt.addEventListener('input', () => typing(prompt.value.trim() !== ''));
  prompt.addEventListener('blur', () => typing(false));
}

function layout(dom, parts, attachments, actions) {
  const choices = ACTIONS.map(([name, label]) => dom.button(label, () => actions[name](), { className: 'ghost' }));
  const row = dom.h('div', { className: 'composer-row' }, parts.form,
    popover(dom, 'sliders', 'Modo de respuesta', dom.h('label', {}, 'Cómo responden', parts.mode)),
    popover(dom, 'dots', 'Más acciones', ...choices));
  return dom.h('div', { className: 'composer' }, attachments.root, row, parts.note);
}

export function createComposer(dom, deps) {
  const { attachments, actions, typing } = deps;
  const parts = createParts(dom, actions);
  const status = message => { parts.note.textContent = message || ''; };
  parts.form.addEventListener('submit', createSubmit(parts, deps, status));
  bindTyping(parts, typing);
  bindFiles(parts, attachments);
  return {
    root: layout(dom, parts, attachments, actions), status,
    setRoom(room) { attachments.setRoom(room?.id ?? null); status(''); },
    setRunning(running) { parts.stop.hidden = !running; },
  };
}
