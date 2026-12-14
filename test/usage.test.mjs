import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { parseReply, usageFrom, normalizeUsage } from '../engines.mjs';
import { Store, buildPrompt, approvalPrompt, usageReport } from '../orchestrator.mjs';

test('salidas simuladas de Codex y Claude normalizan caché y coste sin duplicarlos', () => {
  const codex = [
    { type: 'item.completed', item: { type: 'agent_message', text: 'listo' } },
    { type: 'turn.completed', usage: { input_tokens: 1000, cached_input_tokens: 700, output_tokens: 50 } },
  ];
  const claude = [{ type: 'result', subtype: 'success', result: 'listo', usage: {
    input_tokens: 100, cache_creation_input_tokens: 200, cache_read_input_tokens: 700, output_tokens: 50,
  }, total_cost_usd: 0.0123 }];
  for (const [engine, events] of [['codex', codex], ['claude', claude]]) {
    const stdout = events.map(e => JSON.stringify(e)).join('\n');
    assert.equal(parseReply(engine, stdout), 'listo');
    const usage = usageFrom(engine, JSON.parse(stdout.split('\n').at(-1)));
    assert.equal(usage.input, 300);
    assert.equal(usage.cached, 700);
    assert.equal(usage.output, 50);
    assert.equal(usage.costUsd, engine === 'claude' ? 0.0123 : undefined);
  }
});

test('usage ausente o mal formado no rompe las respuestas y no introduce NaN', () => {
  for (const usage of [undefined, null, 'bad', [], {}, { input_tokens: '100', output_tokens: -1 }]) {
    for (const engine of ['claude', 'codex']) {
      assert.equal(usageFrom(engine, { type: engine === 'claude' ? 'result' : 'turn.completed', usage }), null);
    }
  }
  assert.equal(usageFrom('codex', null), null);
  assert.equal(usageFrom('codex', { type: 'item.completed', usage: { input_tokens: 1 } }), null);
  assert.deepEqual(usageFrom('claude', { type: 'result', usage: { input_tokens: NaN, output_tokens: 3 }, total_cost_usd: -2 }), { input: 0, cached: 0, output: 3 });
  assert.equal(normalizeUsage({ input: Infinity, output: '3' }), null);
});

test('medición se publica en SSE, estado inicial, totales y desglose; fallos también cuentan', async () => {
  const store = new Store(null, { real: true });
  const r = store.createRoom({});
  const a = r.agents[1];
  const events = [];
  store.subscribe(r.id, e => { if (e.type === 'usage') events.push(structuredClone(e)); });
  store.callCLI = async () => ({ text: 'ok', usage: { input: 100, cached: 40, output: 20 } });
  assert.equal(await store.reply(r, a, 'hola', new AbortController().signal), 'ok');
  assert.deepEqual(store.view(r).usage.total, { input: 100, cached: 40, output: 20 });
  assert.equal(events.length, 1);
  assert.equal(events[0].usage.byAgent[a.id].turns, 1);
  store.callCLI = async () => { throw Object.assign(new Error('falló'), { usage: { input: 5, cached: 1, output: 2 } }); };
  await assert.rejects(store.reply(r, a, 'hola', new AbortController().signal), /falló/);
  assert.deepEqual(r.usage.total, { input: 105, cached: 41, output: 22 });
  assert.equal(r.usage.byAgent[a.id].turns, 2);
  store.callCLI = async () => ({ text: 'sin medición', usage: { input: 'bad' } });
  assert.equal(await store.reply(r, a, '', new AbortController().signal), 'sin medición');
  assert.equal(events.length, 2);
  assert.equal(r.usage.byAgent[a.id].turns, 2);
});

test('alertas comparan contra mediana previa y detectan entrada más salida mayor a 150000 sin caché', () => {
  const store = new Store(null), r = store.createRoom({});
  const a = r.agents[1], orch = r.agents[0];
  for (const input of [100, 100, 100]) store.recordUsage(r, a, { input, cached: 0, output: 0 });
  store.recordUsage(r, a, { input: 300, cached: 0, output: 0 });
  assert.equal(r.usage.byAgent[a.id].last.warning, false);
  store.recordUsage(r, a, { input: 301, cached: 0, output: 0 });
  assert.equal(r.usage.byAgent[a.id].last.warning, true);
  assert.match(buildPrompt(r, orch), /⚠Codex: últ 301\/0\/0, total 901\/0\/0/);
  assert.ok(!buildPrompt(r, a).includes('Tokens (entrada'));
  assert.match(approvalPrompt(r, orch, a, 'compilar'), /⚠Codex/);
  store.recordUsage(r, a, { input: 1, cached: 150000, output: 0 });
  assert.equal(r.usage.byAgent[a.id].last.warning, false);
  store.recordUsage(r, orch, { input: 100000, cached: 900000, output: 50000 });
  assert.equal(r.usage.byAgent[orch.id].last.warning, false);
  store.recordUsage(r, orch, { input: 100000, cached: 0, output: 50001 });
  assert.equal(r.usage.byAgent[orch.id].last.warning, true);
  assert.deepEqual(r.usage.byAgent[orch.id].samples, [150000, 150001]);
  for (let i = 0; i < 50; i++) store.recordUsage(r, a, { input: 1, cached: 0, output: 0 });
  assert.equal(r.usage.byAgent[a.id].samples.length, 31);
});

test('mediana excluye caché y descarta muestras del criterio antiguo', () => {
  const store = new Store(null), r = store.createRoom({}), a = r.agents[1];
  store.recordUsage(r, a, { input: 50, cached: 200000, output: 50 });
  assert.equal(r.usage.byAgent[a.id].last.warning, false);
  store.recordUsage(r, a, { input: 100, cached: 0, output: 201 });
  assert.equal(r.usage.byAgent[a.id].last.warning, true);
  assert.deepEqual(r.usage.byAgent[a.id].samples, [100, 301]);
  delete r.usage.byAgent[a.id].sampleMetric;
  r.usage.byAgent[a.id].samples = [1, 200000];
  store.recordUsage(r, a, { input: 1000, cached: 900000, output: 500 });
  assert.equal(r.usage.byAgent[a.id].last.warning, false);
  assert.deepEqual(r.usage.byAgent[a.id].samples, [1500]);
});

test('interfaz calcula presupuesto con sesión sin caché y vuelve a cero tras reset', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const draw = app.match(/^function drawUsage\(\) \{[\s\S]*?^\}/m)?.[0];
  assert.ok(draw);
  const nodes = new Map();
  const el = id => {
    if (!nodes.has(id)) nodes.set(id, { style: {}, classList: { toggle() {} }, matches: () => false, replaceChildren() {}, append() {} });
    return nodes.get(id);
  };
  const dir = await mkdtemp(join(tmpdir(), 'mesa-budget-ui-'));
  const store = new Store(null, { archiveDir: dir }), r = store.createRoom({});
  await store.updateRoom(r.id, { tokenBudget: 1000 });
  store.recordUsage(r, r.agents[1], { input: 9000, output: 1000 });
  await store.reset(r.id);
  store.recordUsage(r, r.agents[1], { input: 200, cached: 900000, output: 50 });
  const context = { room: r, el, num: n => Number(n) || 0, tok: String, fmtN: String, exactFmt: { format: String }, tipLi: () => ({ dataset: {} }), numBtn() {}, redrawTipList() {}, usageCycle: null, h() {}, drawStats() {}, drawCycle() {}, drawUsageTip() {} };
  runInNewContext(draw + '\ndrawUsage();', context);
  assert.equal(el('usage-pct').textContent, '25 %');
  assert.equal(el('usage-arc').style.width, '25.0%');
  assert.equal(el('usage-sum').textContent, 'sesión 250 de 1000 · sala 10250');
  await store.reset(r.id);
  runInNewContext('drawUsage();', context);
  assert.equal(el('usage-pct').textContent, '0 %');
  assert.equal(el('usage-sum').textContent, 'sesión 0 de 1000 · sala 10250');
  delete r.usage.session;
  runInNewContext('drawUsage();', context);
  assert.equal(el('usage-pct').textContent, '0 %');
  r.usage.budget = null;
  runInNewContext('drawUsage();', context);
  assert.equal(el('u-budget').hidden, true);
  assert.equal(el('usage-sum').textContent, 'sesión 0 · sala 10250');
});

test('presupuesto es configurable y los contadores de salas son independientes', async () => {
  const store = new Store(null), r = store.createRoom({}), other = store.createRoom({});
  assert.equal(r.usage.budget, null);
  await store.updateRoom(r.id, { tokenBudget: 500 });
  assert.equal(store.view(r).usage.budget, 500);
  assert.equal(other.usage.budget, null);
  await store.updateRoom(r.id, { tokenBudget: null });
  assert.equal(r.usage.budget, null);
  for (const tokenBudget of ['5', 0, -1, 1.5, Infinity]) {
    await assert.rejects(store.updateRoom(r.id, { tokenBudget }), { status: 400 });
  }
});

test('compresión cuenta por separado y los tokens persisten al recargar', async () => {
  // Se usan archivos nuevos; no se borra ni modifica ningún dato de la app.
  const dir = await mkdtemp(join(tmpdir(), 'mesa-usage-'));
  const file = join(dir, 'rooms.json');
  const store = new Store(file, { real: true }), r = store.createRoom({});
  for (let i = 0; i < 10; i++) store.push(r, { role: 'human', text: 'dato ' + i });
  store.callCLI = async () => ({ text: 'Resumen', usage: { input: 50, cached: 3, output: 10, costUsd: 0.01 } });
  await store.compact(r.id);
  assert.equal(r.usage.byAgent._summary.turns, 1);
  assert.equal(r.usage.calls[0].kind, 'summary');
  assert.equal(r.usage.session.input, 50);
  assert.equal(r.usage.session.costUsd, 0.01);
  assert.equal(r.usage.total.costUsd, 0.01);
  await store.flush();
  const loaded = new Store(file); await loaded.load();
  assert.deepEqual(loaded.view(loaded.room(r.id)).usage, r.usage);
  const data = JSON.parse(await readFile(file, 'utf8'));
  delete data.rooms[0].usage;
  await writeFile(file, JSON.stringify(data));
  const legacy = new Store(file); await legacy.load();
  assert.deepEqual(legacy.room(r.id).usage.total, { input: 0, cached: 0, output: 0 });
});

test('sesión acumula uso y reset la cierra sin perder totales ni llamadas', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-session-'));
  const store = new Store(null, { archiveDir: dir }), r = store.createRoom({});
  const a = r.agents[1];
  store.recordUsage(r, a, { input: 100, cached: 30, output: 5, costUsd: 0.02 });
  store.recordUsage(r, a, { input: 40, cached: 10, output: 2 });
  const closed = structuredClone(r.usage.session);
  assert.deepEqual(closed, { input: 140, cached: 40, output: 7, costUsd: 0.02, since: closed.since });
  await store.reset(r.id);
  assert.deepEqual(r.usage.total, { input: 140, cached: 40, output: 7, costUsd: 0.02 });
  assert.deepEqual(r.usage.session, { input: 0, cached: 0, output: 0, since: r.usage.session.since });
  assert.ok(r.usage.session.since >= closed.since);
  assert.equal(r.usage.calls.length, 2);
  assert.equal(r.messages.length, 1);
  assert.equal(r.messages[0].role, 'system');
  assert.deepEqual(r.messages[0].session, closed);
  assert.match(r.messages[0].text, /entrada 140, caché 40, salida 7, coste USD 0.02/);
  store.recordUsage(r, a, { input: 1, cached: 2, output: 3 });
  assert.equal(r.usage.session.input, 1);
  assert.equal(r.usage.total.input, 141);
});

test('migración añade sesión vacía y llamadas sin atribuir totales antiguos', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-legacy-session-'));
  const file = join(dir, 'rooms.json');
  const store = new Store(null), r = store.createRoom({});
  store.recordUsage(r, r.agents[1], { input: 90, cached: 20, output: 4 });
  delete r.usage.session; delete r.usage.calls;
  await writeFile(file, JSON.stringify({ rooms: [r] }));
  const before = Date.now(), loaded = new Store(file);
  await loaded.load();
  const usage = loaded.room(r.id).usage;
  assert.deepEqual(usage.total, r.usage.total);
  assert.deepEqual(usage.byAgent, r.usage.byAgent);
  assert.deepEqual(usage.calls, []);
  assert.deepEqual(usage.session, { input: 0, cached: 0, output: 0, since: usage.session.since });
  assert.ok(usage.session.since >= before && usage.session.since <= Date.now());
});

test('reply clasifica turnos, encargos y fallos; informe promedia entrada por agente y tipo', async () => {
  const store = new Store(null, { real: true }), r = store.createRoom({});
  const a = r.agents[1], b = r.agents[2], signal = new AbortController().signal;
  store.callCLI = async () => ({ text: 'ok', usage: { input: 100, cached: 900, output: 5 } });
  await store.reply(r, a, '', signal);
  store.callCLI = async () => ({ text: 'ok', usage: { input: 200, cached: 0, output: 10 } });
  await store.reply(r, a, '', signal);
  await store.reply(r, a, '', signal, { task: true });
  store.callCLI = async () => { throw Object.assign(Error('fallo'), { usage: { input: 50, output: 2 } }); };
  await assert.rejects(store.reply(r, b, '', signal, { task: true }), /fallo/);
  assert.deepEqual(r.usage.calls.map(c => [c.agent, c.kind]), [[a.id, 'turn'], [a.id, 'turn'], [a.id, 'task'], [b.id, 'task']]);
  assert.deepEqual(r.usage.calls[0], { agent: a.id, kind: 'turn', input: 100, cached: 900, output: 5, at: r.usage.calls[0].at });
  assert.ok(Number.isFinite(r.usage.calls[0].at));
  const report = usageReport(r);
  assert.match(report, /Codex\/turn: 150 \(2\)/);
  assert.match(report, /Codex\/task: 200 \(1\)/);
  assert.match(report, /Claude\/task: 50 \(1\)/);
});

test('llamadas retiene solo las últimas 200 y calcula medias sobre esa ventana', () => {
  const store = new Store(null), r = store.createRoom({}), a = r.agents[1];
  for (let input = 0; input < 205; input++) store.recordUsage(r, a, { input, output: 0 });
  assert.equal(r.usage.calls.length, 200);
  assert.equal(r.usage.calls[0].input, 5);
  assert.equal(r.usage.calls.at(-1).input, 204);
  assert.match(usageReport(r), /Codex\/turn: 105 \(200\)/);
  assert.equal(r.usage.session.input, 20910);
});
