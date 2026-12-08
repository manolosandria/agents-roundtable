import test from 'node:test';
import assert from 'node:assert/strict';
import { createMesa } from '../../public/main.js';
import { createBrowserEnv } from '../../public/browser.js';
import { createRoomActions } from '../../public/roomActions.js';
import { fakeDocument, fakeStorage, settle } from './fake-dom.mjs';
import { roomFixture, summaryFixture, configFixture, approvalFixture } from './fixtures.mjs';

function harness({ rooms = [summaryFixture('r1', 1)], fail = null } = {}) {
  const document = fakeDocument();
  const calls = [], notes = [], effects = [];
  const server = { rooms: [...rooms] };
  const reply = (name, ...args) => {
    if (name === fail) throw Error('sin servidor');
    const table = { config: configFixture, limits: () => ({ claude: {}, codex: {} }), list: () => [...server.rooms],
      get: () => roomFixture({ id: args[0] }), create: () => roomFixture({ id: 'nueva' }), patch: () => ({ ...roomFixture(args[1]), messages: undefined }),
      compact: () => ({ compacted: true }), remove: () => { server.rooms = server.rooms.filter(r => r.id !== args[0]); return {}; } };
    return table[name]?.() ?? {};
  };
  const api = new Proxy({}, { get: (_, name) => async (...args) => { calls.push([name, ...args]); return reply(name, ...args); } });
  const source = { close() {} };
  const env = { document, api, events: () => source, storage: fakeStorage(), confirm: () => true, ask: () => 'Renombrada', makeId: () => 'id',
    notify: (...a) => notes.push(a), permission: () => 'default', requestPermission: async () => {}, now: () => 1000, later: () => 0,
    frame: fn => fn(), instant: () => true, encode: async () => '', preview: () => '', timeout: () => ({ signal: null, done: () => {} }),
    effects: { enable: v => effects.push(['enable', v]), redraw: () => effects.push(['redraw']), mount: parts => effects.push(['mount', Object.keys(parts)]) } };
  const mesa = createMesa(env);
  const root = document.body;
  const emit = ev => source.onmessage({ data: JSON.stringify(ev) });
  const called = name => calls.filter(c => c[0] === name);
  const press = label => root.querySelectorAll('button').find(b => b.textContent === label || b.getAttribute('aria-label') === label).click();
  return { document, root, env, mesa, calls, called, notes, effects, emit, press, server };
}

test('arranque: monta las cuatro zonas, abre la última sala y activa efectos', async () => {
  const h = harness();
  await h.mesa.start();
  for (const sel of ['.sidebar', '.chat', '.deck', '.operations']) assert.ok(h.root.querySelector(sel), sel);
  assert.deepEqual(h.called('get')[0], ['get', 'r1']);
  assert.equal(h.env.storage.getItem('mesa-room'), 'r1');
  assert.equal(h.root.querySelector('h1').textContent, 'General');
  assert.deepEqual(h.effects[0], ['mount', ['chatCanvas', 'sidebarCanvas', 'auraCanvas', 'mascotCanvas', 'mood']]);
});

test('arranque: un fallo se muestra en la interfaz', async () => {
  const h = harness({ fail: 'config' });
  await h.mesa.start();
  assert.match(h.root.textContent, /sin servidor/);
});

test('eventos: mensajes, estado, sala, borrador, consumo, límites y avisos', async () => {
  const h = harness();
  await h.mesa.start();
  h.emit({ type: 'status', roomId: 'r1', running: true, status: 'Debatiendo' });
  assert.equal(h.mesa.mood(), 'executing');
  h.emit({ type: 'draft', roomId: 'r1', draft: { agentId: 'a1', name: 'C', engine: 'claude', text: '', activity: 'Pensando' } });
  assert.equal(h.mesa.mood(), 'thinking');
  h.emit({ type: 'message', roomId: 'r1', message: { id: 'm', role: 'human', name: 'Tú', text: 'hola', at: 0 } });
  h.emit({ type: 'status', roomId: 'r1', running: false, status: null });
  assert.equal(h.mesa.mood(), 'done');
  h.emit({ type: 'message', roomId: 'r1', message: { id: 'f', role: 'system', kind: 'turn', text: '✖ falló', at: 0 } });
  assert.equal(h.mesa.mood(), 'error');
  h.emit({ type: 'room', roomId: 'r1', room: roomFixture({ name: 'Nuevo nombre', log: [approvalFixture()], messages: [] }) });
  assert.equal(h.mesa.mood(), 'waiting');
  assert.match(h.root.textContent, /Nuevo nombre.*hola|hola.*Nuevo nombre/s);
  h.emit({ type: 'usage', roomId: 'r1', usage: { budget: 10, total: { input: 1, output: 1 }, byAgent: {} } });
  h.emit({ type: 'limits', limits: { claude: { primary: { usedPercent: 33 }, measuredAt: 1000 }, codex: {} } });
  assert.match(h.root.textContent, /5 h: 33 %/);
  h.emit({ type: 'notify', roomId: 'otra', title: 't', body: 'b' });
  assert.deepEqual(h.notes, [['t', 'b']]);
  const before = h.called('list').length;
  h.emit({ type: 'status', roomId: 'otra', running: false });
  await settle();
  assert.equal(h.called('list').length, before + 1);
});

test('acciones: enviar, decidir, crear chat, renombrar y borrar', async () => {
  const h = harness();
  await h.mesa.start();
  const prompt = h.root.querySelector('textarea.prompt');
  prompt.value = 'hola';
  prompt.dispatch('input');
  assert.equal(h.mesa.mood(), 'listening');
  h.root.querySelector('form.composer-box').dispatch('submit');
  await settle();
  assert.deepEqual(h.called('post')[0].slice(1), ['r1', { text: 'hola', mode: 'discuss' }]);
  h.emit({ type: 'room', roomId: 'r1', room: roomFixture({ log: [approvalFixture()] }) });
  h.press('Aprobar');
  await settle();
  assert.deepEqual(h.called('decide')[0].slice(1), ['r1', 'p1', true, '']);
  h.press('Renombrar chat');
  await settle();
  assert.deepEqual(h.called('patch')[0].slice(1), ['r1', { name: 'Renombrada' }]);
  h.press('Comprimir historial');
  await settle();
  assert.match(h.root.textContent, /Historial comprimido/);
  h.press('Nuevo chat');
  await settle();
  assert.deepEqual(h.called('get').at(-1), ['get', 'nueva']);
});

test('acciones: borrar la sala abierta pasa a otra y limpia la organización', async () => {
  const h = harness({ rooms: [summaryFixture('r1', 2), summaryFixture('r2', 1)] });
  await h.mesa.start();
  h.press('Borrar sala');
  await settle();
  await settle();
  assert.deepEqual(h.called('remove')[0].slice(1), ['r1']);
  assert.deepEqual(h.called('get').at(-1), ['get', 'r2']);
});

test('navegación: configuración apaga efectos, barra plegable, proyectos y ajustes', async () => {
  const h = harness();
  await h.mesa.start();
  h.press('Configuración');
  const box = h.root.querySelector('dialog input');
  box.checked = false;
  box.dispatch('change');
  assert.deepEqual(h.effects.at(-1), ['enable', false]);
  h.press('Plegar barra lateral');
  assert.ok(h.root.querySelector('.app').classList.contains('collapsed'));
  h.press('Proyectos');
  await settle();
  assert.match(h.root.textContent, /C:\/proyectos\/mesa/);
  h.press('Ajustes de la sala');
  assert.equal(h.root.querySelector('[data-tab=room]').getAttribute('aria-selected'), 'true');
  h.press('Inicio');
  assert.equal(h.root.querySelector('[data-tab=approvals]').getAttribute('aria-selected'), 'true');
});

test('sin salas: no abre ninguna y los errores de acciones se muestran', async () => {
  const h = harness({ rooms: [], fail: 'create' });
  await h.mesa.start();
  assert.equal(h.called('get').length, 0);
  h.press('Nuevo chat');
  await settle();
  assert.match(h.root.textContent, /sin servidor/);
});

function fakeWindow({ permission = 'granted', reduced = false } = {}) {
  const log = [];
  const document = fakeDocument();
  const media = { matches: reduced, addEventListener() {} };
  class Reader { readAsDataURL(file) { this.result = 'data:x;base64,QUJD'; if (file.bad) this.onerror(); else this.onload(); } }
  class Notice { constructor(title) { log.push(['notice', title]); } }
  Object.assign(Notice, { permission, requestPermission: async () => 'granted' });
  const window = { document, localStorage: fakeStorage(), devicePixelRatio: 2, matchMedia: () => media, FileReader: Reader, Notification: Notice, AbortController,
    fetch: async path => ({ ok: true, json: async () => ({ path }) }),
    EventSource: class { constructor(url) { this.url = url; } },
    URL: { createObjectURL: () => 'blob:1' }, crypto: { randomUUID: () => 'uuid' },
    confirm: () => true, prompt: (_, initial) => initial,
    setTimeout: (fn, ms) => (log.push(['timeout', ms]), fn), setInterval: (_, ms) => log.push(['interval', ms]), clearTimeout: () => log.push(['clear']),
    requestAnimationFrame: () => 7, cancelAnimationFrame: id => log.push(['cancel', id]) };
  return { window, document, log, media };
}

test('navegador: adapta red, diálogos, relojes y archivos', async () => {
  const { window, log } = fakeWindow();
  const env = createBrowserEnv(window);
  assert.deepEqual(await env.api.config(), { path: '/api/config' });
  assert.equal(env.events('/e').url, '/e');
  assert.deepEqual([env.confirm('?'), env.ask('?', 'x'), env.makeId(), env.preview({}), env.frame(() => {})], [true, 'x', 'uuid', 'blob:1', 7]);
  assert.ok(env.now() > 0);
  env.later(() => {}, 5); env.every(() => {}, 6);
  const limit = env.timeout(9);
  limit.done();
  assert.equal(limit.signal.aborted, false);
  assert.deepEqual(log.map(entry => entry[0]), ['timeout', 'interval', 'timeout', 'clear']);
  assert.equal(await env.encode({ name: 'a' }), 'QUJD');
  await assert.rejects(env.encode({ name: 'a', bad: true }), /No se pudo leer a/);
  assert.equal(typeof env.effects.mount, 'function');
});

test('navegador: avisa solo con permiso y la pestaña oculta; sin soporte lo dice', async () => {
  const { window, document, log, media } = fakeWindow();
  const env = createBrowserEnv(window);
  assert.equal(env.instant(), false);
  env.notify('visible');
  document.hidden = true;
  env.notify('oculta');
  assert.deepEqual(log, [['notice', 'oculta']]);
  assert.equal(env.instant(), true);
  assert.equal(await env.requestPermission(), 'granted');
  media.matches = true;
  delete window.Notification;
  assert.equal(createBrowserEnv(window).permission(), 'unsupported');
});

function actionsHarness({ room = roomFixture(), confirmed = true, answer = 'Otro', failing = false } = {}) {
  const calls = [], notes = [];
  const api = new Proxy({}, { get: (_, name) => async (...args) => {
    calls.push([name, ...args]);
    if (failing) throw Error('caído');
    return name === 'patch' ? { network: !!args[1].network } : { failed: false };
  } });
  const session = { room: () => room, status: text => notes.push(text), open: async () => {}, refresh: async id => calls.push(['refresh', id]), dropped: async () => {} };
  const actions = createRoomActions({ api, session, library: { apply: () => {} }, ask: () => answer, confirm: () => confirmed });
  return { actions, calls, notes };
}

test('acciones de sala: red informa el resultado y conserva el valor si falla', async () => {
  const ok = actionsHarness();
  assert.equal(await ok.actions.network(true), true);
  assert.equal(await ok.actions.network(false), false);
  assert.deepEqual(ok.notes, ['Red activada.', 'Red desactivada.']);
  const down = actionsHarness({ failing: true, room: roomFixture({ network: true }) });
  assert.equal(await down.actions.network(false), true);
  assert.deepEqual(down.notes, ['caído']);
});

test('acciones de sala: reiniciar pide confirmación; renombrar respeta sala en marcha y nombre igual', async () => {
  const yes = actionsHarness();
  await yes.actions.reset(false);
  assert.deepEqual(yes.calls, [['reset', 'r1', false], ['refresh', 'r1']]);
  const no = actionsHarness({ confirmed: false, answer: ' General ' });
  await no.actions.reset(true);
  await no.actions.remove(roomFixture());
  await no.actions.rename(roomFixture());
  await no.actions.rename(roomFixture({ running: true }));
  assert.deepEqual(no.calls, []);
  assert.deepEqual(no.notes, ['No se puede renombrar una sala en marcha.']);
});

test('renombrar un chat que no está abierto solo refresca la lista', async () => {
  const h = harness({ rooms: [summaryFixture('r1', 2), summaryFixture('r2', 1)] });
  await h.mesa.start();
  const gets = h.called('get').length;
  h.press('Opciones de Chat r2');
  h.press('Renombrar');
  await settle();
  assert.deepEqual(h.called('patch')[0].slice(1), ['r2', { name: 'Renombrada' }]);
  assert.equal(h.called('get').length, gets);
});

test('borrar la última sala deja la pantalla sin salas', async () => {
  const h = harness();
  await h.mesa.start();
  h.press('Borrar sala');
  await settle();
  await settle();
  assert.equal(h.root.querySelector('h1').textContent, 'Sin salas');
  assert.ok(h.root.querySelector('.app').classList.contains('no-room'));
});
