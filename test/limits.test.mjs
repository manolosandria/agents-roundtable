import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { limitsFrom, cliEventShape, unknownClaudeWindowShape, parseReply } from '../engines.mjs';
import { LimitsStore, blankLimits } from '../limits.mjs';
import { createApp } from '../server.mjs';

const rawCodex = { primary: { used_percent: 26, window_minutes: 300, resets_at: 1796037786 },
  secondary: { used_percent: 14, window_minutes: 10080, resets_at: 1796232065 } };

test('Codex: límites de stdout, ventanas y segundos convertidos a milisegundos', () => {
  const direct = limitsFrom('codex', { type: 'rate_limits', rate_limits: rawCodex }, 123);
  assert.deepEqual(direct, {
    primary: { usedPercent: 26, windowMinutes: 300, resetsAt: 1796037786000 },
    secondary: { usedPercent: 14, windowMinutes: 10080, resetsAt: 1796232065000 },
    measuredAt: 123, source: 'stdout',
  });
  assert.deepEqual(limitsFrom('codex', { type: 'event_msg', payload: { type: 'token_count', rate_limits: rawCodex } }, 123), direct);
  assert.equal(limitsFrom('codex', { rate_limits: { ...rawCodex, limit_id: 'another-product' } }), null);
});

test('fechas en milisegundos se conservan en ambos motores', () => {
  const ms = 1796037786000;
  assert.equal(limitsFrom('codex', { rate_limits: { primary: { resets_at: ms } } }).primary.resetsAt, ms);
  assert.equal(limitsFrom('claude', { type: 'rate_limit_event', rate_limit_info: {
    rateLimitType: 'five_hour', resetsAt: ms,
  } }).primary.resetsAt, ms);
});

test('Codex conserva la otra ventana cuando recibe actualizaciones parciales', () => {
  const store = new LimitsStore();
  store.update('codex', limitsFrom('codex', { rate_limits: rawCodex }, 123));
  const secondary = structuredClone(store.value.codex.secondary);
  store.update('codex', limitsFrom('codex', { rate_limits: { primary: { used_percent: 30 } } }, 456));
  assert.deepEqual(store.value.codex.secondary, secondary);
  assert.equal(store.value.codex.primary.usedPercent, 30);
  const primary = structuredClone(store.value.codex.primary);
  store.update('codex', limitsFrom('codex', { rate_limits: { secondary: { used_percent: 20 } } }, 789));
  assert.deepEqual(store.value.codex.primary, primary);
  assert.equal(store.value.codex.secondary.usedPercent, 20);
});

test('Claude: estado sin porcentaje, porcentaje explícito y utilización fraccionaria', () => {
  assert.deepEqual(limitsFrom('claude', { type: 'rate_limit_event', rate_limit_info: {
    status: 'allowed', rateLimitType: 'five_hour', resetsAt: 1796037786,
  } }, 123), { primary: { usedPercent: null, windowMinutes: 300, resetsAt: 1796037786000,
    status: 'allowed', measuredAt: 123 }, status: 'allowed', measuredAt: 123 });
  for (const [info, expected] of [[{ utilization: 0.25 }, 25], [{ usedPercent: 0 }, 0], [{ used_percent: 70 }, 70]]) {
    assert.equal(limitsFrom('claude', { type: 'rate_limit_event', rate_limit_info: { ...info, rateLimitType: 'five_hour' } }).primary.usedPercent, expected);
  }
});

test('eventos inesperados no rompen el turno ni convierten datos ausentes en cero', () => {
  for (const value of [null, [], 'bad', {}, 1, { primary: [] }]) {
    assert.equal(limitsFrom('codex', { rate_limits: value }), null);
    assert.equal(limitsFrom('claude', { type: 'rate_limit_event', rate_limit_info: value }), null);
  }
  for (const engine of ['codex', 'claude']) {
    for (const ev of [null, [], 'bad', {}, { type: 'other' }]) assert.equal(limitsFrom(engine, ev), null);
  }
  assert.equal(limitsFrom('codex', { item: { rate_limits: rawCodex } }), null, 'no inspecciona mensajes');
  assert.equal(limitsFrom('claude', { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', utilization: 2 } }).primary.usedPercent, null);
  const bad = { type: 'rate_limit_event', rate_limit_info: { status: {}, resetsAt: 'bad', usedPercent: -1 } };
  assert.equal(limitsFrom('claude', bad), null);
  const reply = JSON.stringify({ type: 'result', subtype: 'success', result: 'listo' });
  assert.equal(parseReply('claude', JSON.stringify(bad) + '\n' + reply), 'listo');
  assert.deepEqual(limitsFrom('codex', { rate_limits: { primary: { used_percent: 0 } } }, 1), {
    primary: { usedPercent: 0, windowMinutes: null, resetsAt: null }, secondary: null, measuredAt: 1, source: 'stdout',
  });
});

test('persistencia global separada; captura de 200 líneas sin texto ni valores de eventos', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-limits-'));
  const file = join(dir, 'limits.json'), debug = join(dir, 'limits-debug.jsonl'), events = [];
  const store = new LimitsStore(file, debug, ev => events.push(ev));
  await store.load();
  assert.deepEqual(store.value, blankLimits());
  const codex = limitsFrom('codex', { rate_limits: rawCodex }, 123);
  store.update('codex', codex);
  store.update('claude', limitsFrom('claude', { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour' } }, 456));
  for (let i = 0; i < 205; i++) store.debug(cliEventShape({ type: 'item.completed', item: { text: 'NO GUARDAR' }, secret: 'NO GUARDAR' }));
  await store.flush();
  assert.equal(events.length, 2);
  assert.equal(events[0].limits.claude.status, null, 'cada publicación es una instantánea');
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), store.value);
  const lines = (await readFile(debug, 'utf8')).trim().split('\n');
  assert.equal(lines.length, 1, 'el streaming repetido solo consume una entrada');
  assert.deepEqual(JSON.parse(lines[0]), { type: 'item.completed', keys: ['item', 'secret', 'type'] });
  assert.ok(!lines.join('').includes('NO GUARDAR'));
  const restored = new LimitsStore(file, debug);
  await restored.load();
  assert.deepEqual(restored.value, store.value);
  restored.debug(cliEventShape({ secret: 'NO GUARDAR', item: {}, type: 'item.completed' }));
  await restored.flush();
  assert.equal((await readFile(debug, 'utf8')).trim().split('\n').length, 1, 'deduplica tras reiniciar y sin depender del orden de claves');
  restored.debug(cliEventShape({ type: 'turn.completed', usage: {} }));
  await restored.flush();
  assert.equal(JSON.parse((await readFile(debug, 'utf8')).trim().split('\n')[1]).type, 'turn.completed');
  for (let i = 0; i < 205; i++) restored.debug({ type: 'shape_' + i, keys: ['type'] });
  await restored.flush();
  const capped = new LimitsStore(file, debug);
  await capped.load();
  capped.debug(cliEventShape({ type: 'extra' }));
  await capped.flush();
  assert.equal((await readFile(debug, 'utf8')).trim().split('\n').length, 200, 'el tope persiste tras reiniciar');
});

test('Claude conserva ambas ventanas, sus fechas y la captura de tipos desconocidos', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-windows-'));
  const file = join(dir, 'limits.json'), debug = join(dir, 'limits-debug.jsonl');
  const store = new LimitsStore(file, debug);
  const event = (rateLimitType, resetsAt) => ({ type: 'rate_limit_event', rate_limit_info: {
    rateLimitType, resetsAt, status: 'allowed', utilization: 0.25, secret: 'NO GUARDAR',
  } });
  const primary = limitsFrom('claude', event('five_hour', 1796037786), 123).primary;
  store.update('claude', { primary, status: 'allowed', measuredAt: 123 });
  store.update('claude', limitsFrom('claude', event('seven_day', 1796232065), 456));
  assert.deepEqual(store.value.claude.primary, primary);
  assert.deepEqual(store.value.claude.secondary, { usedPercent: 25, windowMinutes: 10080,
    resetsAt: 1796232065000, status: 'allowed', measuredAt: 456 });
  const before = structuredClone(store.value);
  const unknown = event('seven_day_sonnet', 1796232065);
  store.update('claude', limitsFrom('claude', unknown));
  store.debug(unknownClaudeWindowShape(unknown));
  assert.deepEqual(store.value, before);
  assert.equal(unknownClaudeWindowShape(event('five_hour', 1)), null);
  assert.equal(unknownClaudeWindowShape({ type: 'result' }), null);
  await store.flush();
  assert.deepEqual(JSON.parse(await readFile(debug, 'utf8')), { type: 'seven_day_sonnet' });
  const restored = new LimitsStore(file);
  await restored.load();
  assert.deepEqual(restored.value, store.value);
  const old = { ...blankLimits(), claude: { window: 'five_hour', usedPercent: 10,
    resetsAt: 1796037786000, status: 'allowed', measuredAt: 100 } };
  await writeFile(file, JSON.stringify(old));
  const migrated = new LimitsStore(file);
  await migrated.load();
  assert.equal(migrated.value.claude.primary.usedPercent, 10);
  assert.equal(migrated.value.claude.primary.windowMinutes, 300);
  assert.equal(migrated.value.claude.secondary, null);
});

test('GET /api/limits y SSE global comparten límites sin escribirlos en las salas', async t => {
  const reservation = await createApp({ port: 0 });
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const app = await createApp({ port });
  app.listen(port, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => { app.closeAllConnections(); return new Promise(resolve => app.close(resolve)); });
  const url = 'http://127.0.0.1:' + port;
  assert.deepEqual(await (await fetch(url + '/api/limits')).json(), blankLimits());
  const controller = new AbortController();
  const response = await fetch(url + '/api/rooms/*/events', { signal: controller.signal });
  const reader = response.body.getReader();
  await reader.read(); // retry inicial; la suscripción ya está instalada.
  const room = app.store.createRoom({});
  app.store.onLimits('codex', limitsFrom('codex', { rate_limits: rawCodex }, 123));
  let received = '';
  while (!received.includes('"type":"limits"')) received += new TextDecoder().decode((await reader.read()).value);
  controller.abort();
  const event = received.split('\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6))).find(e => e.type === 'limits');
  assert.ok(!('roomId' in event), 'límites globales');
  assert.deepEqual(event.limits, await (await fetch(url + '/api/limits')).json());
  assert.ok(!('limits' in room));
});
