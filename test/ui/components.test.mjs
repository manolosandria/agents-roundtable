import test from 'node:test';
import assert from 'node:assert/strict';
import { createDom } from '../../public/ui/dom.js';
import { iconNode, butlerAvatar } from '../../public/ui/icons.js';
import { renderMarkdown } from '../../public/ui/markdownView.js';
import { createMenu } from '../../public/ui/menu.js';
import { createTypewriter } from '../../public/ui/typewriter.js';
import { createDialog } from '../../public/ui/dialog.js';
import { createApi, createRoomApi } from '../../public/api.js';
import { createLibraryStore, togglePin, createFolder, moveChat } from '../../public/core/chatLibrary.js';
import { createSidebar } from '../../public/components/sidebar.js';
import { createChatHistory } from '../../public/components/chatHistory.js';
import { createComposer } from '../../public/components/composer.js';
import { createAttachments } from '../../public/components/attachments.js';
import { createAgentDeck } from '../../public/components/agentDeck.js';
import { createCustomization } from '../../public/components/agentCustomization.js';
import { createApprovalsView } from '../../public/components/approvalsView.js';
import { createLogView } from '../../public/components/logView.js';
import { createAgentsView } from '../../public/components/agentsView.js';
import { createSettingsView } from '../../public/components/settingsView.js';
import { createExtraFolders } from '../../public/components/extraFolders.js';
import { createOperations } from '../../public/components/operationsPanel.js';
import { createProjectsDialog, createPreferencesDialog } from '../../public/components/appDialogs.js';
import { fakeDocument, fakeStorage, byText, settle, submit } from './fake-dom.mjs';
import { roomFixture, summaryFixture, approvalFixture, configFixture } from './fixtures.mjs';

const setup = () => { const document = fakeDocument(); return { document, dom: createDom(document) }; };
const mount = (s, node) => { s.document.body.append(node); return node; };
const recorder = calls => new Proxy({}, { get: (_, name) => (...args) => { calls.push([name, ...args]); } });
const press = (root, label) => (root.querySelectorAll('button').find(b => b.textContent === label || b.getAttribute('aria-label') === label)).click();

test('dom: crea nodos con atributos, hijos y botones', () => {
  const { dom } = setup();
  let clicked = 0;
  const node = dom.h('div', { className: 'x', 'data-id': '7', role: 'list', 'aria-label': 'l' }, 'hola', null, dom.button('ok', () => clicked++));
  assert.deepEqual([node.className, node.dataset.id, node.getAttribute('role'), node.getAttribute('aria-label')], ['x', '7', 'list', 'l']);
  assert.equal(node.textContent, 'holaok');
  assert.equal(node.querySelector('button').type, 'button');
  node.querySelector('button').click();
  assert.equal(clicked, 1);
  assert.equal(iconNode(dom, 'pin').getAttribute('aria-hidden'), 'true');
  assert.equal(butlerAvatar(dom).getAttribute('class'), 'butler');
});

test('markdown en DOM: formato sin interpretar HTML', () => {
  const { dom } = setup();
  const root = dom.h('div', {}, ...renderMarkdown(dom, '## T\n- **a** *b* `c` [x](https://e.mx)\n> q\n\n```js\n<img onerror=x>\n```\n| h |\n|--|\n| v |\n\n1. n\n\nfin <script>'));
  for (const tag of ['h4', 'ul', 'ol', 'strong', 'em', 'code', 'a', 'blockquote', 'pre', 'table', 'th', 'td', 'p']) assert.ok(root.querySelector(tag), tag);
  assert.equal(root.querySelector('script'), null);
  assert.equal(root.querySelector('img'), null);
  assert.equal(root.querySelector('a').rel, 'noopener noreferrer');
});

test('menú: abre, ejecuta, navega con teclado y se cierra', () => {
  const s = setup();
  const menu = createMenu(s.dom);
  mount(s, menu.root);
  const done = [];
  menu.open([{ label: 'Uno', run: () => done.push(1) }, { label: 'Dos', run: () => done.push(2), danger: true }], { x: 5, y: 6 });
  const [first, second] = menu.root.querySelectorAll('button');
  assert.equal(s.document.activeElement, first);
  first.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(s.document.activeElement, second);
  second.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(s.document.activeElement, first);
  first.click();
  assert.deepEqual([done, menu.root.hidden], [[1], true]);
  menu.open([{ label: 'Uno', run: () => {} }], { x: 0, y: 0 });
  menu.root.dispatch('keydown', { key: 'Escape' });
  assert.equal(menu.root.hidden, true);
  menu.open([{ label: 'Uno', run: () => {} }], { x: 0, y: 0 });
  s.document.body.dispatch('pointerdown');
  assert.equal(menu.root.hidden, true);
});

test('máquina de escribir: avanza por cuadros o de golpe y avisa al terminar', () => {
  const { dom } = setup();
  const frames = [], finished = [];
  let instant = false;
  const type = createTypewriter({ frame: fn => frames.push(fn), instant: () => instant });
  const node = dom.h('div');
  type(node, 'abcdef', () => finished.push(1));
  frames.shift()();
  assert.equal(node.textContent, 'ab');
  while (frames.length) frames.shift()();
  assert.deepEqual([node.textContent, finished], ['abcdef', [1]]);
  instant = true;
  type(node, 'otro', () => finished.push(2));
  assert.deepEqual([node.textContent, finished], ['otro', [1, 2]]);
});

test('diálogo: abre con título y se cierra', () => {
  const s = setup();
  const dialog = createDialog(s.dom, 'Título');
  dialog.body.append('cuerpo');
  dialog.show();
  assert.equal(dialog.root.open, true);
  assert.match(dialog.root.textContent, /Títulocuerpo|cuerpo/);
  press(dialog.root, 'Cerrar');
  assert.equal(dialog.root.open, false);
});

test('api: serializa, propaga errores y mapea las rutas de sala', async () => {
  const seen = [];
  const fetch = async (path, options) => { seen.push([options.method, path, options.body]); return { ok: !path.includes('mal'), status: 400, json: async () => (path.includes('mal') ? { error: 'no' } : { v: 1 }) }; };
  const call = createApi(fetch);
  assert.deepEqual(await call('POST', '/a', { b: 1 }), { v: 1 });
  await assert.rejects(call('GET', '/mal'), /no/);
  await assert.rejects(createApi(async () => ({ ok: false, status: 500, json: async () => { throw Error('x'); } }))('GET', '/a'), /Error 500/);
  const rooms = createRoomApi(call);
  await Promise.all([rooms.config(), rooms.limits(), rooms.list(), rooms.get('r'), rooms.create('n'), rooms.patch('r', {}), rooms.remove('r'),
    rooms.addAgent('r', {}), rooms.patchAgent('r', 'a', {}), rooms.removeAgent('r', 'a'), rooms.post('r', {}), rooms.compact('r'),
    rooms.reset('r', true), rooms.upload('r', {}), rooms.stop('r'), rooms.decide('r', 'p', true, 'ok')]);
  const routes = seen.slice(2).map(([m, p]) => m + ' ' + p);
  assert.ok(routes.includes('POST /api/rooms/r/approvals/p'));
  assert.ok(routes.includes('DELETE /api/rooms/r/agents/a'));
  assert.equal(new Set(routes).size, 16);
});

function sidebarHarness() {
  const s = setup();
  const calls = [];
  const library = createLibraryStore(fakeStorage());
  const menu = createMenu(s.dom);
  let answer = 'Mesa';
  const sidebar = createSidebar(s.dom, { library, menu, actions: recorder(calls), ask: () => answer, makeId: () => 'f1' });
  mount(s, sidebar.root); mount(s, menu.root);
  const rooms = [summaryFixture('a', 1, { pending: 2 }), summaryFixture('b', 2, { running: true })];
  sidebar.render(rooms, 'a');
  const section = name => sidebar.root.querySelector(`[data-section=${name}]`);
  const item = id => sidebar.root.querySelector(`[data-id=${id}]`);
  const choose = (id, label) => { press(item(id), 'Opciones de Chat ' + id); press(menu.root, label); };
  return { ...s, calls, library, menu, sidebar, rooms, section, item, choose, reply: v => { answer = v; } };
}

test('barra lateral: navegación en español, estados y apertura', () => {
  const h = sidebarHarness();
  for (const label of ['Inicio', 'Proyectos', 'Configuración', 'Nuevo chat']) press(h.sidebar.root, label);
  press(h.sidebar.root, 'Plegar barra lateral');
  h.item('b').querySelector('.chat-open').click();
  assert.deepEqual(h.calls.map(c => c[0]), ['home', 'projects', 'settings', 'newChat', 'toggleSidebar', 'open']);
  assert.equal(h.item('a').querySelector('.pill').textContent, '2');
  assert.ok(h.item('b').querySelector('.dot'));
  assert.ok(h.item('a').classList.contains('current'));
  assert.match(h.sidebar.root.textContent, /Fijados.*Carpetas.*Recientes/);
  assert.doesNotMatch(h.sidebar.root.textContent, /Workspaces/);
});

test('barra lateral: menú contextual fija, archiva, renombra y elimina', () => {
  const h = sidebarHarness();
  h.choose('a', 'Fijar');
  assert.ok(h.section('pinned').querySelector('[data-id=a]'));
  h.choose('a', 'Desfijar');
  assert.ok(h.section('recents').querySelector('[data-id=a]'));
  h.choose('a', 'Archivar');
  assert.ok(h.section('archived').querySelector('[data-id=a]'));
  h.choose('a', 'Desarchivar');
  h.choose('b', 'Renombrar');
  h.choose('b', 'Eliminar');
  assert.deepEqual(h.calls.map(c => c[0]), ['rename', 'remove']);
  h.item('b').dispatch('contextmenu', { clientX: 1, clientY: 2 });
  assert.equal(h.menu.root.hidden, false);
});

test('barra lateral: carpetas se crean, pliegan, renombran, reciben arrastre y se eliminan', () => {
  const h = sidebarHarness();
  press(h.sidebar.root, 'Nueva carpeta');
  const folder = () => h.sidebar.root.querySelector('[data-folder=f1]');
  assert.match(folder().textContent, /Mesa/);
  h.item('a').dispatch('dragstart', { dataTransfer: { setData: () => {} } });
  folder().dispatch('dragover');
  folder().dispatch('drop');
  assert.ok(folder().querySelector('[data-id=a]'));
  h.choose('a', 'Quitar de carpeta');
  h.choose('a', 'Mover a Mesa');
  assert.ok(folder().querySelector('[data-id=a]'));
  folder().querySelector('.folder-toggle').click();
  assert.equal(folder().querySelector('[data-id=a]'), null);
  h.reply('Nueva');
  press(folder(), 'Opciones de Mesa');
  press(h.menu.root, 'Renombrar carpeta');
  assert.match(folder().textContent, /Nueva/);
  press(folder(), 'Opciones de Nueva');
  press(h.menu.root, 'Eliminar carpeta');
  assert.equal(folder(), null);
});

test('barra lateral: arrastrar a Fijados fija y a Recientes saca de todo', () => {
  const h = sidebarHarness();
  const drag = (id, target) => { h.item(id).dispatch('dragstart', { dataTransfer: { setData: () => {} } }); target.dispatch('drop'); };
  drag('a', h.section('pinned'));
  assert.deepEqual(h.library.get().pinned, ['a']);
  drag('a', h.section('recents'));
  assert.deepEqual(h.library.get().pinned, []);
  h.section('recents').dispatch('drop');
  assert.deepEqual(h.library.get().pinned, []);
});

function historyHarness() {
  const s = setup();
  const timers = [];
  const history = createChatHistory(s.dom, { type: (node, text, done) => { node.textContent = text; done?.(); }, later: fn => timers.push(fn) });
  mount(s, history.root);
  return { ...s, history, timers };
}
const agentMessage = (extra = {}) => ({ id: 'm2', role: 'agent', agentId: 'a1', name: 'Claude', engine: 'claude', model: 'x', text: '**ok**', at: 0, ...extra });

test('historial: pinta cada tipo de mensaje, resumidos y adjuntos', () => {
  const h = historyHarness();
  h.history.load(roomFixture({ messages: [] }));
  assert.match(h.history.root.textContent, /Tú abres la conversación/);
  h.history.load(roomFixture({ summary: { upTo: 'm1' }, messages: [
    { id: 'm1', role: 'human', name: 'Tú', text: 'hola', at: 0, attachments: [{ id: 'u1', name: 'f.png', type: 'image/png' }, 'u2'] },
    agentMessage(),
    { id: 'm3', role: 'system', kind: 'turn', text: '✖ falló' },
    { id: 'm4', role: 'system', kind: 'approval', text: 'pide permiso' },
    { id: 'm5', role: 'system', kind: 'summary', text: 'res', summary: { text: 'largo' } },
    { id: 'm6', role: 'agent', kind: 'pass', name: 'Codex', text: '[PASO]' },
  ] }));
  const root = h.history.root;
  assert.ok(root.querySelector('.message.human.old img'));
  assert.ok(root.querySelector('.message.claude strong'));
  assert.ok(root.querySelector('.message.claude .butler'));
  assert.ok(root.querySelector('.sys.turn.fail'));
  assert.ok(root.querySelector('.sys.approval'));
  assert.match(root.querySelector('details').textContent, /largo/);
  assert.match(root.textContent, /Codex pasó\./);
});

test('historial: el borrador en vivo se convierte en la respuesta final', () => {
  const h = historyHarness();
  h.history.load(roomFixture());
  h.history.draft({ agentId: 'a1', name: 'Claude', engine: 'claude', activity: 'Leyendo', text: 'par' });
  h.history.draft({ agentId: 'a1', name: 'Claude', engine: 'claude', activity: '', text: 'parcial' });
  assert.equal(h.history.root.querySelectorAll('.draft').length, 1);
  assert.equal(h.history.root.querySelector('.draft .body').textContent, 'parcial');
  h.history.draft(null);
  h.history.add(agentMessage(), true);
  h.timers.forEach(fn => fn());
  assert.equal(h.history.root.querySelector('.draft'), null);
  assert.ok(h.history.root.querySelector('.message.claude strong'));
});

test('historial: un borrador sin respuesta desaparece', () => {
  const h = historyHarness();
  h.history.load(roomFixture({ draft: { agentId: 'a2', name: 'Codex', engine: 'codex', text: '' } }));
  assert.ok(h.history.root.querySelector('.draft'));
  h.history.draft(null);
  h.timers.forEach(fn => fn());
  assert.equal(h.history.root.querySelector('.draft'), null);
});

test('adjuntos: sube, limita tamaño, permite quitar y reporta fallos', async () => {
  const s = setup();
  const notes = [];
  const upload = async (_, file) => { if (file.name === 'mal') throw Error('roto'); return { id: 'u-' + file.name }; };
  const box = createAttachments(s.dom, { upload, encode: async () => 'ZGF0YQ==', preview: () => 'blob:x', status: m => notes.push(m), timeout: () => ({ signal: null, done: () => {} }) });
  await box.add([{ name: 'a.png', type: 'image/png', size: 5 }]);
  assert.deepEqual(box.ids(), []);
  box.setRoom('r1');
  await box.add([{ name: 'a.png', type: 'image/png', size: 5 }, { name: 'big', type: '', size: 11 * 1024 * 1024 }, { name: 'mal', type: '', size: 1 }, { name: '', type: 'image/jpeg', size: 1 }]);
  assert.deepEqual(box.ids(), ['u-a.png', 'u-captura.jpeg']);
  assert.equal(box.busy(), false);
  assert.ok(box.root.querySelector('img'));
  assert.match(notes.join('|'), /más de 10 MB.*roto/);
  press(box.root, 'Quitar a.png');
  assert.deepEqual(box.ids(), ['u-captura.jpeg']);
  box.setRoom('r2');
  assert.deepEqual(box.ids(), []);
});

function composerHarness() {
  const s = setup();
  const calls = [];
  const attachments = { root: s.dom.h('div'), busy: () => attachments.uploading, ids: () => attachments.files, add: async list => calls.push(['add', list.length]), clear: () => { attachments.files = []; }, setRoom: id => calls.push(['setRoom', id]), uploading: false, files: [] };
  const composer = createComposer(s.dom, { attachments, send: async p => calls.push(['send', p]), actions: recorder(calls), typing: v => calls.push(['typing', v]) });
  mount(s, composer.root);
  const prompt = composer.root.querySelector('textarea');
  return { ...s, calls, composer, attachments, prompt, form: composer.root.querySelector('form') };
}

test('compositor: envía texto con modo y adjuntos, y limpia', async () => {
  const h = composerHarness();
  h.composer.setRoom(roomFixture());
  submit(h.form);
  assert.equal(h.document.activeElement, h.prompt);
  h.prompt.value = ' hola ';
  h.composer.root.querySelector('select').value = 'once';
  h.attachments.files = ['u1'];
  h.prompt.dispatch('keydown', { key: 'Enter', ctrlKey: true });
  await settle();
  assert.deepEqual(h.calls.find(c => c[0] === 'send')[1], { text: 'hola', mode: 'once', attachments: ['u1'] });
  assert.equal(h.prompt.value, '');
  h.attachments.files = ['u2'];
  submit(h.form);
  await settle();
  assert.equal(h.calls.filter(c => c[0] === 'send')[1][1].text, '(adjuntos)');
  h.attachments.uploading = true;
  submit(h.form);
  assert.match(h.composer.root.textContent, /Espera a que terminen/);
});

test('compositor: adjunta al elegir, pegar y soltar; detiene y ofrece acciones', () => {
  const h = composerHarness();
  const file = { name: 'a' };
  h.composer.root.querySelector('input').dispatch('change', { target: { files: [file], value: 'x' } });
  h.prompt.dispatch('paste', { clipboardData: { files: [], items: [{ kind: 'file', getAsFile: () => file }] } });
  h.prompt.dispatch('paste', { clipboardData: { files: [], items: [] } });
  h.form.dispatch('dragover', { dataTransfer: { types: ['Files'] } });
  assert.ok(h.form.classList.contains('drag'));
  h.form.dispatch('dragleave', { relatedTarget: null });
  h.form.dispatch('drop', { dataTransfer: { files: [file] } });
  assert.equal(h.calls.filter(c => c[0] === 'add').length, 3);
  h.prompt.value = 'a';
  h.prompt.dispatch('input');
  h.prompt.dispatch('blur');
  assert.deepEqual(h.calls.filter(c => c[0] === 'typing').map(c => c[1]), [true, false]);
  h.composer.setRunning(true);
  press(h.composer.root, 'Detener');
  for (const label of ['Renombrar chat', 'Comprimir historial', 'Ajustes de la sala']) press(h.composer.root, label);
  assert.deepEqual(h.calls.filter(c => ['stop', 'rename', 'compact', 'roomSettings'].includes(c[0])).map(c => c[0]), ['stop', 'rename', 'compact', 'roomSettings']);
  h.composer.status('listo');
  assert.match(h.composer.root.textContent, /listo/);
});

test('panel de agentes: consumo real por motor, límites y personalización', () => {
  const s = setup();
  const asked = [];
  const deck = createAgentDeck(s.dom, { customize: e => asked.push(e), now: () => 100 });
  mount(s, deck.root);
  deck.update(null, null);
  assert.match(deck.root.textContent, /Sin sala abierta/);
  deck.update(roomFixture(), { claude: { primary: { usedPercent: 12 }, secondary: null, measuredAt: 100 }, codex: { primary: null, secondary: null } });
  const [codex, claude] = deck.root.querySelectorAll('.engine');
  assert.match(codex.textContent, /140 tokens.*14 % del presupuesto.*Quedan 600.*Codex no informa/s);
  assert.match(claude.textContent, /260 tokens.*5 h: 12 %.*Semana: sin datos/s);
  assert.equal(codex.querySelector('progress').value, 14);
  codex.querySelector('.customize').click();
  claude.querySelector('.customize').click();
  assert.deepEqual(asked, ['codex', 'claude']);
  deck.setMood('thinking');
  assert.match(deck.root.querySelector('.mood').textContent, /Pensando/);
  assert.equal(deck.canvas.tagName, 'canvas');
});

test('personalización: edita modelo, esfuerzo, rol y orquestación por motor', async () => {
  const s = setup();
  const saved = [];
  const custom = createCustomization(s.dom, { save: async (id, patch) => saved.push([id, patch]) });
  mount(s, custom.root);
  custom.setConfig(configFixture());
  custom.open(roomFixture(), 'codex');
  assert.equal(custom.root.querySelectorAll('form').length, 1);
  const form = custom.root.querySelector('form');
  form.querySelector('[name=model]').value = ' nuevo ';
  form.querySelector('[name=orchestrator]').checked = true;
  submit(form);
  await settle();
  assert.deepEqual(saved, [['a2', { model: 'nuevo', effort: 'high', persona: '', role: 'orchestrator' }]]);
  assert.match(custom.root.textContent, /Guardado/);
  custom.open(roomFixture({ agents: [] }), 'claude');
  assert.match(custom.root.textContent, /No hay agentes de Claude Code/);
});

test('personalización: muestra el error del servidor', async () => {
  const s = setup();
  const custom = createCustomization(s.dom, { save: async () => { throw Error('Modelo inválido.'); } });
  custom.setConfig(configFixture());
  custom.open(roomFixture(), 'claude');
  submit(custom.root.querySelector('form'));
  await settle();
  assert.match(custom.root.textContent, /Modelo inválido/);
});

test('aprobaciones: lista pendientes y envía la decisión con nota', () => {
  const s = setup();
  const decided = [];
  const view = createApprovalsView(s.dom, { decide: (...a) => decided.push(a) });
  view.update(roomFixture());
  assert.match(view.root.textContent, /Nada pendiente/);
  view.update(roomFixture({ log: [approvalFixture(), approvalFixture({ id: 'p2', sensitive: [], reason: '' }), approvalFixture({ id: 'p3', status: 'approved' })] }));
  assert.match(view.root.textContent, /Pendientes \(2\).*Sensible: borrar.*lista sensible/s);
  assert.equal(view.root.querySelectorAll('.request').length, 2);
  view.root.querySelector('input').value = 'con cuidado';
  press(view.root, 'Aprobar');
  press(view.root, 'Rechazar');
  assert.deepEqual(decided, [['p1', true, 'con cuidado'], ['p1', false, 'con cuidado']]);
  assert.equal(view.count(), 2);
});

test('bitácora: decisiones de la más reciente a la más antigua', () => {
  const s = setup();
  const view = createLogView(s.dom);
  view.update(roomFixture());
  assert.match(view.root.textContent, /Sin decisiones todavía/);
  view.update(roomFixture({ log: [approvalFixture({ status: 'approved', decidedBy: 'ti' }), approvalFixture({ status: 'denied', request: 'push', sensitive: [], reason: '' })] }));
  const [first, second] = view.root.querySelectorAll('li');
  assert.match(first.textContent, /✖.*push/s);
  assert.match(second.textContent, /✔.*decidió ti.*sensible/s);
});

test('agentes: pausa, orquestador, quitar, personalizar, añadir y desglose', async () => {
  const s = setup();
  const calls = [];
  let confirmed = false;
  const view = createAgentsView(s.dom, { actions: recorder(calls), confirm: () => confirmed });
  mount(s, view.root);
  view.setConfig(configFixture());
  view.update(roomFixture());
  const [lead, codex] = view.root.querySelectorAll('.agent');
  assert.ok(codex.classList.contains('off'));
  press(lead, 'Pausar'); press(codex, 'Activar'); press(lead, 'Quitar ★'); press(codex, '★'); press(codex, 'Editar'); press(codex, 'Quitar');
  confirmed = true;
  press(codex, 'Quitar');
  assert.deepEqual(calls.map(c => c[0]), ['patch', 'patch', 'patch', 'patch', 'customize', 'remove']);
  assert.deepEqual(calls[3], ['patch', 'a2', { role: 'orchestrator' }]);
  view.speaking('a2');
  assert.ok(view.root.querySelector('[data-id=a2]').classList.contains('speaking'));
  assert.match(view.root.textContent, /Orquestador.*260/s);
  const form = view.root.querySelector('form');
  form.querySelector('[name=name]').value = ' Nuevo ';
  submit(form);
  await settle();
  assert.deepEqual(calls.at(-1)[1], { name: 'Nuevo', engine: 'codex', model: '', effort: '', persona: '', role: 'member' });
  assert.equal(form.querySelector('[name=name]').value, '');
});

test('carpetas adicionales: guarda al momento, valida respuesta y respeta sala en marcha', async () => {
  const s = setup();
  let reply = folders => ({ extraFolders: folders });
  const box = createExtraFolders(s.dom, { save: async folders => reply(folders), later: () => {} });
  const room = roomFixture();
  box.update(room);
  assert.match(box.root.textContent, /Ninguna carpeta adicional/);
  const input = box.root.querySelector('input');
  press(box.root, 'Añadir');
  assert.equal(s.document.activeElement, input);
  input.value = 'C:/otra';
  input.dispatch('keydown', { key: 'Enter' });
  await settle();
  assert.deepEqual(room.extraFolders, ['C:/otra']);
  press(box.root, 'Quitar C:/otra');
  await settle();
  assert.deepEqual(room.extraFolders, []);
  reply = () => ({});
  input.value = 'x';
  press(box.root, 'Añadir');
  await settle();
  assert.match(box.root.textContent, /El servidor no guardó/);
  reply = () => { throw Error('409 en marcha'); };
  input.dispatch('input');
  press(box.root, 'Añadir');
  await settle();
  assert.match(box.root.textContent, /409 en marcha/);
  box.update(roomFixture({ running: true }));
  assert.equal(input.disabled, true);
});

function settingsHarness(extra = {}) {
  const s = setup();
  const calls = [];
  const actions = { save: async patch => calls.push(['save', patch]), network: async on => { calls.push(['network', on]); return on; }, compact: () => calls.push(['compact']), reset: keep => calls.push(['reset', keep]), remove: () => calls.push(['remove']), folders: async () => ({}) };
  const view = createSettingsView(s.dom, { actions, later: () => {} });
  mount(s, view.root);
  const room = roomFixture(extra);
  view.update(room);
  const field = name => view.root.querySelector(`[name=${name}]`);
  return { ...s, calls, view, room, field };
}

test('ajustes de sala: carga, guarda y no manda la carpeta si no cambió', async () => {
  const h = settingsHarness();
  assert.deepEqual([h.field('workspace').value, h.field('maxTurns').value, h.field('tokenBudget').value, h.field('sensitive').value], ['C:/proyectos/mesa', 6, 1000, 'borrar | borra']);
  h.field('allow').value = 'a\n\n b ';
  submit(h.view.root);
  await settle();
  const patch = h.calls[0][1];
  assert.equal('workspace' in patch, false);
  assert.deepEqual([patch.allow, patch.sensitive, patch.maxTurns, patch.tokenBudget], [['a', 'b'], [{ label: 'borrar', pattern: 'borra' }], 6, 1000]);
  h.field('workspace').value = 'D:/x';
  h.field('tokenBudget').value = '';
  submit(h.view.root);
  assert.deepEqual([h.calls[1][1].workspace, 'tokenBudget' in h.calls[1][1]], ['D:/x', false]);
});

test('ajustes de sala: explica herramientas, red, perfil y acciones de historial', async () => {
  const h = settingsHarness({ summary: { at: 0, text: 'abc' }, profile: 'trabajo' });
  assert.match(h.view.root.textContent, /sin red.*Resumen guardado.*3 caracteres|Resumen guardado/s);
  assert.match(h.view.root.textContent, /cuentas propias/);
  h.field('network').checked = true;
  h.field('network').dispatch('change');
  await settle();
  assert.match(h.view.root.textContent, /Codex tiene red/);
  h.field('tools').value = 'read';
  h.field('tools').dispatch('change');
  assert.match(h.view.root.textContent, /No pueden modificar nada/);
  press(h.view.root, 'Comprimir historial'); press(h.view.root, 'Reiniciar historial'); press(h.view.root, 'Borrar sala');
  assert.deepEqual(h.calls.slice(1), [['compact'], ['reset', true], ['remove']]);
  h.view.update(roomFixture({ running: true, tools: 'none' }));
  assert.equal(byText(h.view.root, 'button', 'Reiniciar historial').disabled, true);
  assert.match(h.view.root.textContent, /Solo tiene efecto|solo conversan/);
});

test('ajustes de sala: no pisa el campo que estás editando', () => {
  const h = settingsHarness();
  h.field('workspace').focus();
  h.field('workspace').value = 'a medias';
  h.view.update(roomFixture());
  assert.equal(h.field('workspace').value, 'a medias');
});

test('centro de operaciones: pestañas, contador y salto a aprobaciones nuevas', () => {
  const s = setup();
  const view = () => ({ root: s.dom.h('div'), updates: 0, update() { this.updates++; } });
  const views = { approvals: Object.assign(view(), { pending: 0, count() { return this.pending; } }), agents: view(), room: view(), log: view() };
  const ops = createOperations(s.dom, views);
  mount(s, ops.root);
  const tab = name => ops.root.querySelector(`[data-tab=${name}]`);
  ops.update(roomFixture());
  tab('log').click();
  assert.deepEqual([tab('log').getAttribute('aria-selected'), views.log.root.parentNode.hidden, views.approvals.root.parentNode.hidden], ['true', false, true]);
  tab('log').dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(tab('approvals').getAttribute('aria-selected'), 'true');
  tab('approvals').dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(tab('log').getAttribute('aria-selected'), 'true');
  views.approvals.pending = 2;
  ops.update(roomFixture());
  assert.equal(tab('approvals').getAttribute('aria-selected'), 'true');
  assert.equal(tab('approvals').querySelector('.pill').textContent, '2');
  assert.equal(views.agents.updates, 2);
});

test('proyectos: agrupa por carpeta y abre el chat', () => {
  const s = setup();
  const opened = [];
  const dialog = createProjectsDialog(s.dom, { open: id => opened.push(id) });
  dialog.show([roomFixture(), roomFixture({ id: 'r2', name: 'Otra', workspace: '' })]);
  assert.match(dialog.root.textContent, /C:\/proyectos\/mesa.*General|General/s);
  byText(dialog.root, 'button', 'Otra').click();
  assert.deepEqual([opened, dialog.root.open], [['r2'], false]);
});

test('configuración: efectos, avisos del navegador y modo', () => {
  const s = setup();
  const changes = [];
  let permission = 'default';
  const dialog = createPreferencesDialog(s.dom, { change: v => changes.push(v), permission: () => permission, requestPermission: async () => { permission = 'granted'; } });
  dialog.show({ effects: true }, { real: true });
  assert.match(dialog.root.textContent, /Modo real/);
  const box = dialog.root.querySelector('input');
  box.checked = false;
  box.dispatch('change');
  assert.deepEqual(changes, [{ effects: false }]);
  press(dialog.root, 'Activar avisos del navegador');
  permission = 'denied';
  dialog.show({ effects: false }, { real: false });
  assert.match(dialog.root.textContent, /Demo.*bloqueados|bloqueados/s);
});
