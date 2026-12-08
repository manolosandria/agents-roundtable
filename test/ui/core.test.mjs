import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from '../../public/core/chatLibrary.js';
import * as metrics from '../../public/core/agentMetrics.js';
import { agentMood, turnFailed, auraLevel, MOOD_LABELS } from '../../public/core/agentMood.js';
import { parseMarkdown, parseInline } from '../../public/core/markdown.js';
import { formatTokens, formatClock, formatAgo, formatWhen, formatDay } from '../../public/core/format.js';
import { loadPreferences, savePreferences } from '../../public/core/preferences.js';
import { groupByWorkspace } from '../../public/core/projects.js';
import { fakeStorage } from './fake-dom.mjs';
import { roomFixture, summaryFixture, usageFixture } from './fixtures.mjs';

const rooms = [summaryFixture('a', 1), summaryFixture('b', 3), summaryFixture('c', 2)];
const ids = list => list.map(r => r.id);

test('biblioteca: recientes ordena por fecha y fijar saca el chat de recientes', () => {
  let state = lib.emptyLibrary();
  assert.deepEqual(ids(lib.groupChats(state, rooms).recents), ['b', 'c', 'a']);
  state = lib.togglePin(state, 'a');
  assert.deepEqual(ids(lib.groupChats(state, rooms).pinned), ['a']);
  assert.deepEqual(ids(lib.groupChats(state, rooms).recents), ['b', 'c']);
  state = lib.togglePin(state, 'a');
  assert.deepEqual(ids(lib.groupChats(state, rooms).pinned), []);
});

test('biblioteca: carpetas agrupan, se renombran, se pliegan y al borrarlas no se pierde el chat', () => {
  let state = lib.createFolder(lib.emptyLibrary(), '  Mesa  ', () => 'f1');
  assert.equal(state.folders[0].name, 'Mesa');
  assert.equal(lib.createFolder(state, '   ', () => 'f2').folders.length, 1);
  state = lib.moveChat(state, 'b', 'f1');
  assert.deepEqual(ids(lib.groupChats(state, rooms).folders[0].chats), ['b']);
  assert.deepEqual(ids(lib.groupChats(state, rooms).recents), ['c', 'a']);
  state = lib.renameFolder(state, 'f1', 'Otra');
  assert.equal(lib.renameFolder(state, 'f1', ' ').folders[0].name, 'Otra');
  assert.equal(lib.toggleFolder(state, 'f1').folders[0].open, false);
  assert.deepEqual(lib.moveChat(state, 'b', null).placement, {});
  assert.deepEqual(lib.moveChat(state, 'c', 'no-existe').placement, { b: 'f1' });
  state = lib.deleteFolder(state, 'f1');
  assert.equal(state.folders.length, 0);
  assert.deepEqual(ids(lib.groupChats(state, rooms).recents), ['b', 'c', 'a']);
});

test('biblioteca: mover un chat fijado lo desfija; archivar lo aparta y olvidar limpia', () => {
  let state = lib.togglePin(lib.createFolder(lib.emptyLibrary(), 'F', () => 'f1'), 'a');
  state = lib.moveChat(state, 'a', 'f1');
  assert.deepEqual(state.pinned, []);
  state = lib.toggleArchive(state, 'a');
  assert.deepEqual(ids(lib.groupChats(state, rooms).archived), ['a']);
  assert.deepEqual(ids(lib.groupChats(state, rooms).folders[0].chats), []);
  assert.deepEqual(ids(lib.groupChats(lib.toggleArchive(state, 'a'), rooms).archived), []);
  const clean = lib.forgetChat(lib.togglePin(state, 'a'), 'a');
  assert.deepEqual([clean.pinned, clean.archived, clean.placement], [[], [], {}]);
});

test('biblioteca: persiste, tolera basura guardada y notifica cambios', () => {
  const storage = fakeStorage();
  const store = lib.createLibraryStore(storage);
  const seen = [];
  store.subscribe(state => seen.push(state.pinned));
  store.apply(lib.togglePin, 'a');
  assert.deepEqual(seen, [['a']]);
  assert.deepEqual(lib.createLibraryStore(storage).get().pinned, ['a']);
  assert.deepEqual(lib.loadLibrary(fakeStorage({ 'mesa-library': '{rota' })), lib.emptyLibrary());
  assert.deepEqual(lib.loadLibrary(fakeStorage({ 'mesa-library': '{"pinned":"x"}' })), lib.emptyLibrary());
});

test('métricas: cada motor suma solo sus agentes y el restante es el de la sala', () => {
  const room = roomFixture();
  assert.deepEqual(metrics.engineMeter(room, 'claude'), { used: 260, turns: 2, costUsd: 0.4, budget: 1000, percent: 26, remaining: 600 });
  assert.deepEqual(metrics.engineMeter(room, 'codex'), { used: 140, turns: 1, costUsd: 0, budget: 1000, percent: 14, remaining: 600 });
  assert.equal(metrics.engineMeter(null, 'codex'), null);
  assert.equal(metrics.engineMeter(roomFixture({ usage: { ...usageFixture(), budget: 0 } }), 'codex').budget, 1_000_000);
  assert.equal(metrics.positive(-1) + metrics.positive(NaN) + metrics.positive(2), 2);
});

test('métricas: resumen de sala con sesión, caché, coste y niveles', () => {
  const summary = metrics.roomUsageSummary(usageFixture());
  assert.equal(summary.percent, 40);
  assert.equal(summary.level, '');
  assert.equal(summary.text, 'sesión 120 ($0.10) · sala 400 de 1 k · quedan 600 · caché 50 · $0.50');
  assert.match(summary.title, /Entrada 300 · caché 50 · salida 100/);
  const at = used => metrics.roomUsageSummary({ budget: 100, total: { input: used, output: 0 } }).level;
  assert.deepEqual([at(74), at(75), at(90)], ['', 'amber', 'red']);
  assert.equal(metrics.roomUsageSummary(null), null);
});

test('métricas: desglose por agente ordenado, con resúmenes y aviso de consumo anómalo', () => {
  const rows = metrics.usageRows(roomFixture());
  assert.deepEqual(rows.map(r => [r.name, r.tokens, r.warn]), [['Orquestador', 260, false], ['Codex', 140, true], ['Resúmenes', 10, false]]);
  assert.match(rows[1].title, /consumo anómalo/);
  assert.deepEqual(metrics.usageRows(roomFixture({ usage: null })), []);
});

test('límites: no inventa porcentajes y caduca ventanas reiniciadas', () => {
  const now = 1_000_000;
  const view = w => metrics.limitWindow(w, now, now);
  assert.deepEqual(view(null), { level: '', percent: null, text: 'sin datos' });
  assert.equal(view({ resetsAt: now - 1 }).text, 'ventana reiniciada, sin medir');
  assert.equal(view({ status: 'rejected' }).level, 'red');
  assert.equal(view({ status: 'allowed_warning' }).level, 'amber');
  assert.equal(view({}).text, 'sin %');
  assert.deepEqual(view({ usedPercent: 91 }), { level: 'red', percent: 91, text: '91 %' });
  assert.equal(view({ usedPercent: 80 }).level, 'amber');
  assert.equal(metrics.limitWindow({ usedPercent: 10, measuredAt: 0 }, now, now).text, '≥ 10 %');
});

test('límites: líneas por motor solo cuando hay medición', () => {
  const limits = { claude: { primary: { usedPercent: 5 }, secondary: null, measuredAt: 100 }, codex: { primary: null, secondary: null } };
  const lines = metrics.limitLines(limits, 'claude', 100);
  assert.deepEqual(lines.map(l => l.label), ['5 h', 'Semana']);
  assert.equal(metrics.limitLines(limits, 'codex', 100), null);
  assert.equal(metrics.limitLines(null, 'claude', 100), null);
});

test('mascota: prioridad de estados', () => {
  const mood = snapshot => agentMood({ now: 10, ...snapshot });
  assert.equal(mood({}), 'idle');
  assert.equal(mood({ typing: true }), 'listening');
  assert.equal(mood({ doneUntil: 20 }), 'done');
  assert.equal(mood({ doneUntil: 10 }), 'idle');
  assert.equal(mood({ failed: true, doneUntil: 20 }), 'error');
  assert.equal(mood({ typing: true, failed: true, doneUntil: 20 }), 'listening');
  assert.equal(mood({ running: true, failed: true }), 'executing');
  assert.equal(mood({ running: true, draft: { activity: 'Pensando', text: '' } }), 'thinking');
  assert.equal(mood({ running: true, draft: { activity: 'Pensando', text: 'a' } }), 'executing');
  assert.equal(mood({ running: true, pending: 1 }), 'waiting');
  assert.deepEqual(Object.keys(MOOD_LABELS).sort(), ['done', 'error', 'executing', 'idle', 'listening', 'thinking', 'waiting']);
  assert.ok(auraLevel('executing') > auraLevel('thinking') && auraLevel('thinking') > auraLevel('idle'));
  assert.equal(auraLevel('desconocido'), auraLevel('idle'));
});

test('mascota: un fallo cuenta solo desde el último mensaje tuyo', () => {
  const fail = { role: 'system', kind: 'turn', text: '✖ falló' };
  assert.equal(turnFailed([{ role: 'human' }, fail]), true);
  assert.equal(turnFailed([fail, { role: 'human' }]), false);
  assert.equal(turnFailed([fail, { role: 'system', kind: 'turn', text: '✔ listo' }]), false);
  assert.equal(turnFailed([]), false);
});

test('markdown: bloques de código, títulos, listas, citas, tablas y párrafos', () => {
  const blocks = parseMarkdown('# Uno\n\ntexto\nsigue\n\n- a\n- b\n\n1. x\n\n> cita\n\n```js\n<script>\n```\n| a | b |\n|---|---|\n| 1 | 2 |');
  assert.deepEqual(blocks.map(b => b.type), ['heading', 'paragraph', 'list', 'list', 'quote', 'code', 'table']);
  assert.equal(blocks[0].level, 1);
  assert.equal(blocks[1].inline[0].text, 'texto\nsigue');
  assert.deepEqual([blocks[2].ordered, blocks[2].items.length, blocks[3].ordered], [false, 2, true]);
  assert.deepEqual([blocks[5].lang, blocks[5].text], ['js', '<script>']);
  assert.deepEqual([blocks[6].head.length, blocks[6].rows[0][1][0].text], [2, '2']);
  assert.equal(parseMarkdown('```\nsin cierre').at(0).text, 'sin cierre');
  assert.deepEqual(parseMarkdown(''), []);
});

test('markdown: en línea solo enlaza http y deja el HTML como texto', () => {
  const nodes = parseInline('a `c` **n** *i* [x](https://e.mx) [m](javascript:alert) <b>');
  assert.deepEqual(nodes.map(n => n.type), ['text', 'code', 'text', 'strong', 'text', 'em', 'text', 'link', 'text']);
  assert.equal(nodes[7].href, 'https://e.mx');
  assert.equal(nodes[8].text, ' [m](javascript:alert) <b>');
});

test('formato: tokens, hora, antigüedad y reinicio', () => {
  assert.deepEqual([formatTokens(600), formatTokens(42600), formatTokens(1_500_000)], ['600', '42.6 k', '1.5 M']);
  assert.match(formatClock(0), /\d{2}:\d{2}/);
  assert.deepEqual([formatAgo(1e3), formatAgo(120e3), formatAgo(7200e3), formatAgo(3 * 86400e3)], ['ahora', 'hace 2 min', 'hace 2 h', 'hace 3 d']);
  assert.equal(formatWhen(10, 0), formatClock(10));
  assert.ok(formatWhen(3 * 86400e3, 0).length > formatClock(3 * 86400e3).length);
  assert.match(formatDay(0, 0), /^Hoy/);
  assert.doesNotMatch(formatDay(0, 3 * 86400e3), /^Hoy/);
});

test('preferencias: valores por defecto, persistencia y basura', () => {
  const storage = fakeStorage();
  assert.deepEqual(loadPreferences(storage), { effects: true, collapsed: false });
  savePreferences(storage, { effects: false, collapsed: true });
  assert.deepEqual(loadPreferences(storage), { effects: false, collapsed: true });
  assert.equal(loadPreferences(fakeStorage({ 'mesa-preferences': 'x' })).effects, true);
});

test('proyectos: agrupa salas por carpeta de trabajo', () => {
  const groups = groupByWorkspace([{ id: 1, workspace: 'b' }, { id: 2, workspace: '' }, { id: 3, workspace: 'b' }]);
  assert.deepEqual(groups.map(g => [g.folder, g.rooms.length]), [['b', 2], ['Mesa de agentes (carpeta de la app)', 1]]);
});
