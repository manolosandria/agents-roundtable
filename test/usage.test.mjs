import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseReply, usageFrom, normalizeUsage } from '../engines.mjs';
import { Store, buildPrompt, approvalPrompt } from '../orchestrator.mjs';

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

test('alertas comparan contra mediana previa y detectan entrada mayor a 150000', () => {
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
  assert.equal(r.usage.byAgent[a.id].last.warning, true);
  for (let i = 0; i < 50; i++) store.recordUsage(r, a, { input: 1, cached: 0, output: 0 });
  assert.equal(r.usage.byAgent[a.id].samples.length, 31);
});

test('presupuesto es configurable y los contadores de salas son independientes', async () => {
  const store = new Store(null), r = store.createRoom({}), other = store.createRoom({});
  assert.equal(r.usage.budget, 1_000_000);
  await store.updateRoom(r.id, { tokenBudget: 500 });
  assert.equal(store.view(r).usage.budget, 500);
  assert.equal(other.usage.budget, 1_000_000);
  for (const tokenBudget of [null, '5', 0, -1, 1.5, Infinity]) {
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
