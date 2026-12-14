import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { mkdtemp, mkdir, rm, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join, dirname, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server.mjs';
import { parseReply, progressFrom, codexArgs, claudeArgs, SAFE_BASH, DATA_DENY } from '../engines.mjs';
import { Store, buildPrompt, approvalPrompt, history, mentions, controlText, sensitiveMatches, DEFAULT_SENSITIVE, similarity, leadingRules, safeName } from '../orchestrator.mjs';

const wait = (store, id) => new Promise(res => { const t = setInterval(() => { if (!store.runs.has(id)) { clearInterval(t); res(); } }, 20); });

test('crear sala conserva el trío por defecto y auto deja solo al orquestador', () => {
  const store = new Store(null);
  const defaults = store.createRoom({});
  assert.deepEqual(defaults.agents.map(a => [a.name, a.engine, a.role, a.model, a.effort]), [
    ['Orquestador', 'claude', 'orchestrator', '', ''],
    ['Codex', 'codex', 'member', '', ''],
    ['Claude', 'claude', 'member', '', ''],
  ]);
  const auto = store.createRoom({ team: 'auto' });
  assert.equal(auto.agents.length, 1);
  assert.deepEqual({ ...auto.agents[0], id: '' }, { ...defaults.agents[0], id: '' });
  assert.equal(store.createRoom({ team: 'preset' }).agents.length, 3);
  for (const team of ['auto', 'preset']) {
    assert.equal(store.createRoom({ preset: false, team, orchestrator: 'codex' }).agents.length, 0);
  }
});

test('crear sala permite orquestador Codex con sus valores por defecto y motor aleatorio válido', () => {
  const store = new Store(null, { codex: { model: 'gpt-6.1-sol', effort: 'medium' } });
  for (const team of ['auto', 'preset']) {
    const r = store.createRoom({ orchestrator: 'codex', team });
    const a = r.agents[0];
    assert.equal(a.engine, 'codex');
    assert.equal(a.name, 'Orquestador');
    assert.equal(a.role, 'orchestrator');
    assert.equal(a.model, 'gpt-6.1-sol');
    assert.equal(a.effort, 'medium');
    assert.equal(a.active, true);
    assert.equal(r.agents.length, team === 'auto' ? 1 : 3);
  }
  for (let i = 0; i < 20; i++) {
    assert.ok(['claude', 'codex'].includes(store.createRoom({ orchestrator: 'random' }).agents[0].engine));
  }
});

test('HTTP crear sala propaga opciones y rechaza motores, equipos y tipos inválidos', async t => {
  const { call, store } = await serve(t);
  const response = await call('POST', '/api/rooms', { name: 'Automática', orchestrator: 'codex', team: 'auto' });
  assert.equal(response.status, 200);
  const room = await response.json();
  assert.equal(room.name, 'Automática');
  assert.equal(room.agents.length, 1);
  assert.equal(room.agents[0].engine, 'codex');
  const count = store.rooms.size;
  for (const orchestrator of ['otro', 'toString', '', null, 1, {}, ['claude']]) {
    const res = await call('POST', '/api/rooms', { orchestrator });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'Motor de orquestador invalido.' });
  }
  for (const body of [{ name: 1 }, { name: null }, { team: 'otro' }, { team: null }, { team: [] }, { preset: 'false' }]) {
    assert.equal((await call('POST', '/api/rooms', body)).status, 400);
  }
  assert.equal(store.rooms.size, count);
});

test('prompt del orquestador incluye reparto y revisión por otro motor', () => {
  const store = new Store(null);
  const instruction = 'Arma el equipo segun la tarea: elige el implementador por el tipo de trabajo (Codex: servidor, pruebas, scripts; Claude: interfaz, textos, revision) y usa siempre como revisor un motor distinto al del implementador; si solo hay un motor disponible, usa al menos otro modelo.';
  for (const orchestrator of ['claude', 'codex']) {
    const room = store.createRoom({ orchestrator });
    assert.ok(buildPrompt(room, room.agents[0]).includes(instruction));
    assert.ok(!buildPrompt(room, room.agents[1]).includes(instruction));
  }
});

test('history integra el resumen y solo mensajes posteriores a upTo, incluso tras reset', () => {
  const store = new Store(null), r = store.createRoom({});
  const old = store.push(r, { role: 'human', text: 'mensaje antiguo' });
  r.summary = { text: 'Objetivo acordado', upTo: old.id, at: Date.now() };
  store.push(r, { role: 'human', text: 'mensaje reciente' });
  assert.match(history(r), /Resumen de lo anterior:\nObjetivo acordado/);
  assert.ok(!history(r).includes('mensaje antiguo'));
  assert.match(history(r), /mensaje reciente/);
  r.messages.shift(); // El marcador ya no existe después de reiniciar o cargar un archivo antiguo.
  assert.match(history(r), /mensaje reciente/);
});

test('compact combina resumen anterior, conserva ocho mensajes y usa Sonnet low sin herramientas', async () => {
  const store = new Store(null, { real: true }), r = store.createRoom({});
  const first = store.push(r, { role: 'human', text: 'ya resumido' });
  r.summary = { text: 'Decisión anterior', upTo: first.id, at: 1 };
  for (let i = 0; i < 12; i++) store.push(r, { role: 'human', text: 'nuevo ' + i });
  const before = structuredClone(r.messages);
  store.callCLI = async (agent, options) => {
    assert.deepEqual(agent, { id: '_summary', name: 'Compresión', engine: 'claude', model: 'claude-sonnet-5-5', effort: 'low' });
    assert.equal(options.tools, 'none');
    assert.equal(options.workspace, '');
    assert.equal(options.attachmentsDir, undefined);
    assert.match(options.prompt, /Decisión anterior/);
    assert.ok(!options.prompt.includes('nuevo 4'));
    assert.ok(!options.prompt.includes('ya resumido'));
    return 'Decisión anterior. Nueva tarea pendiente.';
  };
  const result = await store.compact(r.id);
  assert.equal(result.compacted, 4);
  assert.equal(r.summary.upTo, before[4].id);
  assert.deepEqual(r.messages.slice(0, before.length), before);
  assert.equal(r.messages.at(-1).kind, 'summary');
  assert.deepEqual(r.messages.at(-1).summary, r.summary);
  assert.ok(!history(r).includes('nuevo 3'));
  assert.match(history(r), /nuevo 4/);
  assert.match(history(r), /### Sistema\nHistorial comprimido \(4 mensajes\)/);
});

test('history filtra avisos internos y conserva aprobaciones y mantenimiento sin cifras de tokens', () => {
  const store = new Store(null), r = store.createRoom({});
  store.push(r, { role: 'system', text: 'AVISO_INTERNO' });
  store.push(r, { role: 'system', kind: 'approval', text: 'APROBACION_VISIBLE' });
  store.push(r, { role: 'system', kind: 'summary', text: '🗜 Historial comprimido (12 mensajes) · tokens 99999' });
  store.push(r, { role: 'system', kind: 'session', text: 'Sesión cerrada: entrada 54321, caché 67890, salida 12345.' });
  store.push(r, { role: 'agent', kind: 'pass', text: '[PASO]' });
  const rendered = history(r);
  assert.match(rendered, /### Sistema\nAPROBACION_VISIBLE/);
  assert.match(rendered, /### Sistema\nHistorial comprimido \(12 mensajes\)/);
  assert.match(rendered, /### Sistema\nHistorial reiniciado por la Persona; los pendientes de comprimir o reiniciar ya están hechos/);
  assert.doesNotMatch(rendered, /AVISO_INTERNO|99999|54321|67890|12345|\[PASO\]/);
});

test('si compact falla o devuelve un resumen excesivo conserva resumen y mensajes', async () => {
  for (const outcome of [Error('fallo simulado'), 'x'.repeat(6001)]) {
    const store = new Store(null, { real: true }), r = store.createRoom({});
    for (let i = 0; i < 12; i++) store.push(r, { role: 'human', text: 'mensaje ' + i });
    const before = structuredClone(r.messages);
    store.callCLI = async () => { if (outcome instanceof Error) throw outcome; return outcome; };
    assert.equal((await store.compact(r.id)).failed, true);
    assert.equal(r.summary, null);
    assert.deepEqual(r.messages.slice(0, before.length), before);
    assert.match(r.messages.at(-1).text, /Se conserva el historial completo/);
    assert.match(history(r), /mensaje 0/);
  }
});

test('compresión automática antes del agente al pasar 30000 caracteres', async () => {
  const store = new Store(null, { real: true }), r = store.createRoom({});
  for (let i = 0; i < 12; i++) store.push(r, { role: 'human', text: 'texto '.repeat(600) });
  let calls = 0;
  store.callCLI = async () => { calls++; return 'Objetivo y tareas'; };
  store.reply = async (room, agent, prompt) => {
    assert.match(prompt, /Resumen de lo anterior:\nObjetivo y tareas/);
    return '[CONSENSO]';
  };
  store.post(r.id, { text: 'continúa' });
  await wait(store, r.id);
  assert.equal(calls, 1);
  assert.ok(r.summary);
});

test('prompts conservan un prefijo exacto entre turnos; tokens y aprobación quedan al final', () => {
  const store = new Store(null), r = store.createRoom({});
  const orch = r.agents[0], requester = r.agents[1];
  store.push(r, { role: 'human', text: 'Principio estable' });
  const first = buildPrompt(r, orch);
  const approval = approvalPrompt(r, orch, requester, 'Primera solicitud');
  const prefix = prompt => prompt.slice(0, prompt.indexOf('\n\nEstado del turno:'));
  const firstHistory = history(r);
  store.push(r, { role: 'agent', name: requester.name, engine: requester.engine, text: 'Nuevo resultado' });
  store.recordUsage(r, orch, { input: 160000, cached: 0, output: 100 });
  const second = buildPrompt(r, orch);
  const nextApproval = approvalPrompt(r, orch, requester, 'Segunda solicitud');
  assert.ok(second.startsWith(prefix(first)));
  assert.ok(nextApproval.startsWith(prefix(approval)));
  assert.ok(history(r).startsWith(firstHistory));
  for (const prompt of [second, nextApproval]) {
    assert.ok(prompt.indexOf('⚠') > prompt.indexOf('Estado del turno:'));
    assert.ok(prompt.indexOf('Nuevo resultado') < prompt.indexOf('Estado del turno:'));
  }
  assert.ok(nextApproval.includes('Codex pide aprobación para: «Segunda solicitud».'));
  assert.match(nextApproval, /Segunda solicitud»\.\n\nResponde en una sola línea: APROBADO, RECHAZADO o ESCALAR, seguido de una razón breve\.$/);
  assert.ok(second.endsWith('Ahora te toca a ti, Orquestador.'));
  assert.ok(!buildPrompt(r, requester).includes('Estado del turno:'));
});

test('history conserva el principio; aprobaciones usan solo los últimos 12000 caracteres', () => {
  const store = new Store(null), r = store.createRoom({});
  store.push(r, { role: 'human', text: 'PRIMERO ' + 'x'.repeat(25000) });
  store.push(r, { role: 'human', text: 'ÚLTIMO ' + 'y'.repeat(25000) });
  assert.ok(history(r).length > 48000);
  assert.ok(history(r).includes('PRIMERO'));
  assert.ok(history(r).includes('ÚLTIMO'));
  const approval = approvalPrompt(r, r.agents[0], r.agents[1], 'Revisar');
  assert.ok(!approval.includes('PRIMERO'));
  assert.ok(approval.includes(history(r).slice(-12000)));
  assert.ok(approval.length < 14000);
});

test('al exceder el límite comprime aun tras fallo previo y reduce los ocho mensajes retenidos', async () => {
  const store = new Store(null, { real: true }), r = store.createRoom({});
  for (let i = 0; i < 8; i++) store.push(r, { role: 'human', text: `mensaje ${i} ` + 'x'.repeat(7000) });
  let calls = 0;
  store.callCLI = async () => { calls++; return 'Resumen íntegro de las decisiones'; };
  await store.prepareHistory(r, { controller: new AbortController(), compactFailed: true });
  assert.equal(calls, 1);
  assert.ok(history(r).length <= 48000);
  assert.match(history(r), /Resumen íntegro/);
  assert.match(history(r), /mensaje 7/);
  assert.equal(r.messages.filter(m => m.role === 'human').length, 8, 'no borra los mensajes originales');
});

test('una compresión fallida sobre el límite detiene el envío sin recortar mensajes', async () => {
  const store = new Store(null, { real: true }), r = store.createRoom({});
  for (let i = 0; i < 12; i++) store.push(r, { role: 'human', text: `mensaje ${i} ` + 'x'.repeat(5000) });
  store.callCLI = async () => { throw Error('fallo simulado'); };
  await assert.rejects(store.prepareHistory(r, { controller: new AbortController() }), /supera 48000/);
  assert.match(history(r), /mensaje 0/);
  assert.match(history(r), /mensaje 11/);
  assert.equal(r.summary, null);
});

test('el límite de historial detiene la sala tras un intento sin consumir turnos de agentes', async () => {
  const store = new Store(null, { real: true }), r = store.createRoom({});
  for (let i = 0; i < 12; i++) store.push(r, { role: 'human', text: `mensaje ${i} ` + 'x'.repeat(5000) });
  let compressions = 0, replies = 0;
  store.callCLI = async () => { compressions++; throw Error('fallo simulado'); };
  store.reply = async () => { replies++; return '[PASO]'; };
  store.post(r.id, { text: 'continúa' });
  await wait(store, r.id);
  assert.equal(compressions, 1);
  assert.equal(replies, 0);
  assert.equal(r.messages.filter(m => m.kind === 'turn').length, 1);
  assert.ok(!r.messages.some(m => /no respondió|tope de .* turnos/.test(m.text)));
  assert.match(r.messages.at(-1).text, /El historial supera 48000/);
  assert.match(history(r), /mensaje 0/);
});

test('aprobaciones comprimen antes de invocar al orquestador', async () => {
  const store = new Store(null, { real: true }), r = store.createRoom({});
  for (let i = 0; i < 12; i++) store.push(r, { role: 'human', text: `mensaje ${i} ` + 'x'.repeat(5000) });
  store.callCLI = async () => 'Resumen para decidir';
  let called = false;
  store.reply = async (room, agent, prompt) => {
    called = true;
    assert.ok(prompt.includes(history(room).slice(-12000)));
    assert.ok(history(room).length <= 48000);
    assert.ok(prompt.includes('Codex pide aprobación para: «Revisar código».'));
    assert.match(prompt, /Responde en una sola línea: APROBADO, RECHAZADO o ESCALAR, seguido de una razón breve\.$/);
    return 'RECHAZADO — falta detalle';
  };
  const result = await store.requestApproval(r, { controller: new AbortController(), queue: [], turns: 0 }, r.agents[1], 'Revisar código');
  assert.equal(result, 'continue');
  assert.ok(called);
});

test('reset archiva mensajes y resumen antes de vaciar; permite conservar o quitar resumen', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-archive-'));
  const { store, call } = await serve(t, { archiveDir: dir });
  const r = store.createRoom({});
  store.push(r, { role: 'human', text: 'guardar íntegro' });
  r.summary = { text: 'Resumen previo', upTo: r.messages[0].id, at: 1 };
  const before = structuredClone(r.messages);
  assert.equal((await call('POST', `/api/rooms/${r.id}/reset`, {})).status, 200);
  const files = await readdir(dir);
  assert.equal(files.length, 1);
  const archived = JSON.parse(await readFile(join(dir, files[0]), 'utf8'));
  assert.deepEqual(archived.messages, before);
  assert.equal(archived.summary.text, 'Resumen previo');
  assert.equal(r.messages.length, 1);
  assert.equal(r.messages[0].kind, 'session');
  assert.equal(r.summary.text, 'Resumen previo');
  assert.equal(r.summary.upTo, before[0].id); // El marcador archivado ya no está en messages.
  assert.match(history(r), /### Sistema\nHistorial reiniciado por la Persona; los pendientes de comprimir o reiniciar ya están hechos/);
  assert.match(buildPrompt(r, r.agents[1]), /Historial reiniciado por la Persona/);
  assert.doesNotMatch(history(r), /Sesión cerrada:|entrada|caché|salida/);
  assert.equal((await call('POST', `/api/rooms/${r.id}/reset`, { keepSummary: false })).status, 200);
  assert.equal(r.summary, null);
  assert.match(history(r), /Historial reiniciado por la Persona/);
  assert.equal((await readdir(dir)).length, 2);
});

test('reset no vacía mensajes cuando falla escribir el archivo', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-archive-fail-'));
  const blocked = join(dir, 'archivo');
  await writeFile(blocked, 'no es una carpeta');
  const { store, call } = await serve(t, { archiveDir: blocked });
  const r = store.createRoom({});
  store.push(r, { role: 'human', text: 'no perder' });
  const before = structuredClone(r.messages);
  assert.equal((await call('POST', `/api/rooms/${r.id}/reset`, {})).status, 500);
  assert.deepEqual(r.messages, before);
});

test('compact y reset devuelven 409 durante turnos y operaciones concurrentes', async t => {
  const { store, call } = await serve(t);
  const r = store.createRoom({});
  store.runs.set(r.id, {});
  for (const action of ['compact', 'reset']) assert.equal((await call('POST', `/api/rooms/${r.id}/${action}`, {})).status, 409);
  store.runs.delete(r.id);
  for (let i = 0; i < 10; i++) store.push(r, { role: 'human', text: 'dato' });
  store.real = true;
  let release;
  store.callCLI = () => new Promise(resolve => { release = resolve; });
  const pending = store.compact(r.id);
  assert.equal(store.view(r).running, true);
  for (const action of ['compact', 'reset']) assert.equal((await call('POST', `/api/rooms/${r.id}/${action}`, {})).status, 409);
  assert.equal((await call('POST', `/api/rooms/${r.id}/messages`, { text: 'concurrente' })).status, 409);
  release('Resumen válido');
  await pending;
  assert.equal(store.view(r).running, false);
});

test('acuse visible antes de responder y aviso de respuesta vacía o error', async () => {
  const store = new Store(null), r = store.createRoom({});
  for (const outcome of ['', Error('timeout')]) {
    store.reply = async () => {
      assert.match(r.messages.at(-1).text, /▶ Codex recibió el turno/);
      if (outcome instanceof Error) throw outcome;
      return outcome;
    };
    store.post(r.id, { text: '@Codex trabaja', mode: 'once' });
    await wait(store, r.id);
    assert.match(r.messages.at(-1).text, /✖ Codex no respondió \((respuesta vacía|timeout)\)/);
  }
});

test('reglas iniciales múltiples y bloqueos que solo ceden con aprobación explícita', async () => {
  assert.deepEqual(leadingRules('Bash(git add:*) para preparar'), ['Bash(git add:*)']);
  const request = 'Bash(git add:*), Bash(git commit:*) y Bash(npm run build:*) para compilar';
  assert.deepEqual(leadingRules(request), ['Bash(git add:*)', 'Bash(git commit:*)', 'Bash(npm run build:*)']);
  assert.deepEqual(leadingRules('Bash(git add:*) Bash(node:*)'), ['Bash(git add:*)', 'Bash(node:*)']);
  assert.deepEqual(leadingRules('compilar el proyecto'), []);
  assert.deepEqual(leadingRules('Bash(git add:* & calc)'), []);
  const store = new Store(null), r = store.createRoom({});
  const entry = store.addLog(r, { request, status: 'pending', agentId: r.agents[1].id });
  store.decide(r, entry, true, 'Persona');
  assert.deepEqual(entry.grantedRules, leadingRules(request));
  const args = claudeArgs({ tools: 'write', allow: r.allow }, 'f.json');
  assert.ok(args.slice(args.indexOf('--disallowedTools')).includes('Bash(git push:*)'));
  store.decide(r, { request: 'Bash(git push:*)' }, false, 'Persona');
  assert.ok(!r.allow.includes('Bash(git push:*)'));
  const temporary = { request: 'Bash(git push:*)', agentId: r.agents[1].id };
  store.decide(r, temporary, true, 'Persona');
  assert.ok(!r.allow.includes('Bash(git push:*)'));
  assert.deepEqual(temporary.turnRules, ['Bash(git push:*)']);
  const granted = claudeArgs({ tools: 'write', allow: temporary.turnRules }, 'f.json');
  assert.ok(!granted.slice(granted.indexOf('--disallowedTools')).includes('Bash(git push:*)'));
});

test('aprobación de ejemplo y menciones citadas no controlan la mesa', async () => {
  const store = new Store(null), r = store.createRoom({});
  store.reply = async () => 'Ejemplo: `[APROBAR: ...]`, "@Persona", `@Persona`, «@Persona». [CONSENSO]';
  store.post(r.id, { text: 'trabaja' }); await wait(store, r.id);
  assert.equal(r.log.length, 0);
  assert.ok(!r.messages.some(m => /te hizo una pregunta/.test(m.text)));
  assert.match(r.messages.at(-1).text, /marcó consenso/);
  const run = { controller: new AbortController(), queue: [] };
  await store.requestApproval(r, run, r.agents[0], '...');
  assert.equal(r.log.length, 0);
  await store.requestApproval(r, run, r.agents[0], 'para compilar Bash(inválido & calc)');
  assert.ok(r.messages.some(m => /Aprobarla no dará permiso de comandos/.test(m.text)));
});

test('INVOCAR solo acepta directivas del orquestador y valida catálogo', () => {
  const store = new Store(null), r = store.createRoom({}), run = { queue: [] };
  const orch = r.agents[0], member = r.agents[1];
  const cmd = '[INVOCAR nombre=Front rol="Solo public/" cli=claude modelo=claude-sonnet-5-5 esfuerzo=medium]';
  store.agentCommands(r, run, member, cmd);
  store.agentCommands(r, run, { id: 'human', role: 'orchestrator' }, cmd);
  store.agentCommands(r, run, orch, 'Ejemplo: ' + cmd);
  store.agentCommands(r, run, orch, '```\n' + cmd + '\n```');
  assert.equal(r.agents.length, 3);
  store.agentCommands(r, run, orch, cmd.replace('claude-sonnet-5-5', 'modelo-inventado'));
  assert.equal(r.agents.length, 3);
  assert.match(r.messages.at(-1).text, /fuera del catálogo/);
  store.agentCommands(r, run, orch, cmd);
  const front = r.agents.find(a => a.name === 'Front');
  assert.equal(front.persona, 'Solo public/');
  assert.ok(run.queue.includes(front.id));
  store.agentCommands(r, run, orch, '[RETIRAR nombre=Front]');
  assert.equal(front.active, false);
  store.agentCommands(r, run, orch, cmd);
  assert.equal(front.active, true);
  assert.equal(r.agents.length, 4, 'reactiva sin duplicar registros');
});

test('Opus, high y cuarto miembro esperan aprobación humana; denegar no crea agentes', async () => {
  for (const variant of ['opus', 'high', 'extra']) {
    const store = new Store(null), r = store.createRoom({}), run = { queue: [] };
    if (variant === 'extra') store.addAgent(r.id, { name: 'Tercero', engine: 'codex' });
    const before = r.agents.length;
    const cmd = '[INVOCAR nombre=Nuevo rol="Revisar" cli=claude modelo=' + (variant === 'opus' ? 'claude-opus-5-5' : 'claude-sonnet-5-5') + ' esfuerzo=' + (variant === 'high' ? 'high' : 'medium') + ']';
    assert.equal(store.agentCommands(r, run, r.agents[0], cmd), true);
    assert.equal(r.agents.length, before);
    const entry = r.log.at(-1);
    assert.equal(entry.status, 'pending');
    store.decide(r, entry, variant !== 'high', 'Persona');
    assert.equal(r.agents.length, before + (variant !== 'high' ? 1 : 0));
  }
});

test('aprobar una invocación que ya no es válida la rechaza con motivo y aviso', async t => {
  const { store, call } = await serve(t);
  const r = store.createRoom({}), before = r.agents.length;
  store.agentCommands(r, { queue: [] }, r.agents[0], '[INVOCAR nombre=Nuevo rol="Revisar" cli=claude modelo=claude-sonnet-5-5 esfuerzo=high]');
  const entry = r.log.at(-1);
  assert.equal(entry.status, 'pending');
  entry.action.spec.modelo = 'modelo-retirado';
  store.kick = () => {}; // Solo se verifica la decisión, sin lanzar otro debate.
  const response = await call('POST', `/api/rooms/${r.id}/approvals/${entry.id}`, { approve: true, note: 'Adelante' });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, 'denied');
  assert.equal(entry.status, 'denied');
  assert.equal(entry.reason, 'Modelo, motor o esfuerzo fuera del catálogo.');
  assert.equal(entry.decidedBy, 'Persona');
  assert.ok(entry.decidedAt);
  assert.equal(entry.invokedAgentId, undefined);
  assert.deepEqual(entry.grantedRules, []);
  assert.equal(r.agents.length, before);
  assert.ok(r.messages.some(m => m.kind === 'approval' && m.approvalId === entry.id && m.text === 'Invocación rechazada: ' + entry.reason));
  assert.match(r.messages.at(-1).text, /^Rechazado:/);
  assert.equal((await call('POST', `/api/rooms/${r.id}/approvals/${entry.id}`, { approve: true })).status, 409);
});

test('controlText elimina roles entre comillas con apóstrofos y conserva controles externos', () => {
  const command = `[INVOCAR nombre=Front rol="it's @Persona [APROBAR: ejemplo]" cli=claude modelo=claude-sonnet-5-5 esfuerzo=medium]`;
  const controls = controlText(command + '\n@Codex [APROBAR: Bash(node:*)]');
  assert.ok(!controls.includes('Persona'));
  assert.ok(!controls.includes('ejemplo'));
  assert.ok(!controls.includes("it's"));
  assert.match(controls, /@Codex \[APROBAR: Bash\(node:\*\)\]/);
  const store = new Store(null), r = store.createRoom({});
  store.agentCommands(r, { queue: [] }, r.agents[0], command);
  assert.equal(r.agents.find(a => a.name === 'Front').persona, "it's @Persona [APROBAR: ejemplo]");
});

test('red apagada por defecto, API booleana y aprobación humana explícita', async t => {
  const { store, call } = await serve(t);
  const r = store.createRoom({});
  assert.equal(r.network, false);
  const path = '/api/rooms/' + r.id;
  assert.equal((await call('PATCH', path, { network: 'true' })).status, 400);
  assert.equal((await (await call('PATCH', path, { network: true })).json()).network, true);
  assert.match(buildPrompt({ ...r, workspace: 'C:\\proyecto' }, r.agents[0]), /con red habilitada/);
  await call('PATCH', path, { network: false });
  store.decide(r, { request: 'Salir a internet' }, false, 'Persona');
  assert.equal(r.network, false);
  store.decide(r, { request: 'Salir a internet' }, true, 'Orquestador');
  assert.equal(r.network, false);
  store.decide(r, { request: 'Salir a internet' }, true, 'Persona');
  assert.equal(r.network, true);
  const flag = 'sandbox_workspace_write.network_access=true';
  assert.ok(codexArgs({ tools: 'write', network: true }).includes(flag));
  for (const tools of ['none', 'read', 'write']) assert.ok(!codexArgs({ tools }).includes(flag));
  assert.ok(!codexArgs({ tools: 'read', network: true }).includes(flag));
});

test('renombrar sala rechaza nombres vacios, recorta a 60 y conserva el cambio en la API', async t => {
  const { store, call } = await serve(t);
  const r = store.createRoom({ name: 'Original' });
  const path = '/api/rooms/' + r.id;
  for (const name of ['', '   ']) {
    assert.equal((await call('PATCH', path, { name })).status, 400);
    assert.equal(store.room(r.id).name, 'Original');
  }
  for (const [name, expected] of [['  Nuevo nombre  ', 'Nuevo nombre'], ['x'.repeat(61), 'x'.repeat(60)]]) {
    const response = await call('PATCH', path, { name });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).name, expected);
    assert.equal((await (await call('GET', path)).json()).name, expected);
    const rooms = await (await call('GET', '/api/rooms')).json();
    assert.equal(rooms.find(room => room.id === r.id).name, expected);
  }
});

async function serve(t, options = {}) {
  const trial = http.createServer().listen(0, '127.0.0.1'); await once(trial, 'listening');
  const { port } = trial.address(); await new Promise(r => trial.close(r));
  const app = (await createApp({ port, notify: () => {}, ...options })).listen(port, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => new Promise(r => { app.close(r); app.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + port;
  const call = (method, path, body, headers = {}) => fetch(origin + path, { method, headers: { origin, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { origin, call, store: app.store };
}

test('selector de orquestador conserva identidad y rol, reinicia modelo y bloquea cambios durante turnos', async () => {
  const store = new Store(null, { codex: { model: 'gpt-6.1-sol', effort: 'medium' } }), r = store.createRoom({});
  const orch = r.agents.find(a => a.role === 'orchestrator'), id = orch.id;
  await store.updateRoom(r.id, { orchestratorEngine: 'codex' });
  assert.equal(orch.id, id);
  assert.equal(orch.role, 'orchestrator');
  assert.equal(orch.engine, 'codex');
  assert.equal(orch.model, 'gpt-6.1-sol');
  assert.equal(r.agents.filter(a => a.role === 'orchestrator').length, 1);
  store.runs.set(r.id, {});
  await assert.rejects(store.updateRoom(r.id, { orchestratorEngine: 'claude' }), { status: 409 });
  store.runs.clear();
  await store.updateRoom(r.id, { orchestratorEngine: 'claude' });
  assert.equal(orch.model, '');
  await assert.rejects(store.updateRoom(r.id, { orchestratorEngine: 'otro' }), { status: 400 });
});

test('API de consumo monitorea salas sin exponer sus mensajes ni generar llamadas', async t => {
  const { store, call } = await serve(t);
  const r = store.createRoom({ name: 'General' }), other = store.createRoom({ name: 'Trabajo' });
  store.push(other, { role: 'human', text: 'texto privado que no viaja en métricas' });
  store.recordUsage(r, r.agents[0], { input: 10, cached: 20, output: 5, costUsd: 0.01 });
  store.recordUsage(r, r.agents[0], { input: 30, cached: 40, output: 2 });
  store.runs.set(other.id, {});
  const response = await call('GET', '/api/usage'), data = await response.json();
  assert.equal(response.status, 200);
  const main = data.rooms.find(x => x.id === r.id), work = data.rooms.find(x => x.id === other.id);
  assert.equal(main.averageInput, 20); // (10 + 30) / 2, sin caché.
  assert.equal(main.recentAverageInput, 20);
  assert.equal(main.calls, 2);
  assert.equal(main.last.input, 30);
  assert.equal(main.session.output, 7);
  assert.equal(main.costUsd, 0.01);
  assert.equal(main.session.costUsd, 0.01);
  assert.equal(work.running, true);
  assert.equal(work.averageInput, null);
  assert.equal(work.recentAverageInput, null);
  assert.equal(work.costUsd, null);
  assert.equal(work.session.costUsd, null);
  assert.equal(work.last, null);
  assert.ok(!JSON.stringify(data).includes('texto privado'));
  store.runs.clear();
});

test('API de consumo separa el coste de sesión del acumulado, incluido cero', async t => {
  const archiveDir = await mkdtemp(join(tmpdir(), 'mesa-session-cost-'));
  t.after(() => rm(archiveDir, { recursive: true, force: true }));
  const { store, call } = await serve(t, { archiveDir }), r = store.createRoom({});
  store.recordUsage(r, r.agents[0], { input: 1, costUsd: 0.25 });
  await store.reset(r.id);
  let data = (await (await call('GET', '/api/usage')).json()).rooms[0];
  assert.equal(data.costUsd, 0.25);
  assert.equal(data.session.costUsd, null);
  store.recordUsage(r, r.agents[0], { input: 2, costUsd: 0 });
  data = (await (await call('GET', '/api/usage')).json()).rooms[0];
  assert.equal(data.session.costUsd, 0);
  assert.equal(data.costUsd, 0.25);
});

test('rechazar una aprobación no crea reglas denied ni cambia las reglas manuales', async () => {
  for (const by of ['Persona', 'Orquestador']) {
    const store = new Store(null), r = store.createRoom({}), agent = r.agents[1];
    await store.updateRules(r.id, { rules: [{ rule: 'Bash(npm test:*)', decision: 'denied', agentId: agent.id }] });
    const before = structuredClone(store.rules(r));
    for (const request of ['Bash(npm run build:*)', 'Bash(npm test:*)']) {
      const entry = store.addLog(r, { request, agentId: agent.id, status: 'pending' });
      store.decide(r, entry, false, by);
      assert.equal(entry.status, 'denied');
      assert.deepEqual(entry.grantedRules, []);
      assert.deepEqual(store.rules(r), before);
      assert.deepEqual(r.allow, []);
    }
  }
});

test('rechazo repetido se reutiliza solo en la misma ronda, también tras decidir la Persona', async () => {
  const store = new Store(null), r = store.createRoom({}), agent = r.agents[1];
  const run = { controller: new AbortController(), queue: [], turns: 0, repeats: 0 };
  const request = 'Bash(npm install:*)';
  assert.equal(await store.requestApproval(r, run, agent, request), 'wait');
  const entry = r.log.at(-1);
  let continuedRound;
  store.kick = (_, mode, queue, roundId) => { continuedRound = roundId; };
  store.decideByPerson(r.id, entry.id, { approve: false });
  assert.equal(continuedRound, run.roundId);
  assert.equal(await store.requestApproval(r, { ...run, roundId: continuedRound }, agent, request), 'continue');
  assert.equal(r.log.at(-1).reason, 'Repetida');
  const next = { controller: new AbortController(), queue: [], turns: 0 };
  assert.equal(await store.requestApproval(r, next, agent, request), 'wait');
  assert.notEqual(next.roundId, run.roundId);
  assert.equal(r.log.at(-1).status, 'pending');
});

test('aprobación guardada y repetida no vale para otro agente', async () => {
  const store = new Store(null, { real: true }), r = store.createRoom({});
  store.defaultWorkspace = process.cwd();
  const [orch, first, second] = r.agents;
  const request = 'Bash(npm run build:*)';
  const run = { controller: new AbortController(), queue: [], turns: 0, repeats: 0 };
  store.reply = async () => 'ESCALAR Decide la Persona';
  assert.equal(await store.requestApproval(r, run, first, request), 'wait');
  store.decide(r, r.log.at(-1), true, 'Persona');
  assert.equal(await store.requestApproval(r, run, first, request), 'continue');
  assert.equal(r.log.at(-1).reason, 'Repetida');
  assert.equal(await store.requestApproval(r, run, second, request), 'wait');
  assert.equal(r.log.at(-1).status, 'pending');
  const calls = [];
  store.callCLI = async (a, options) => { calls.push(options); return '[PASO]'; };
  delete store.reply;
  for (const agent of [first, second, orch]) await store.reply(r, agent, 'turno', new AbortController().signal);
  assert.ok(calls[0].allow.includes(request));
  assert.ok(!calls[1].allow.includes(request));
  assert.ok(!calls[2].allow.includes(request));
});

test('PATCH allow conserva auditoría, ámbito y rechazos manuales; solo atribuye reglas nuevas', async t => {
  const { store, call } = await serve(t), r = store.createRoom({});
  const rule = 'Bash(npm test:*)', added = 'Bash(node --check:*)';
  const scoped = { rule, decision: 'approved', agentId: r.agents[1].id, role: 'member', decidedBy: 'Orquestador', decidedAt: 123 };
  const denied = { rule: 'Bash(npm install:*)', decision: 'denied', agentId: r.agents[2].id, role: null, decidedBy: 'Persona', decidedAt: 456 };
  r.allow = [rule, 'Bash(node --test:*)'];
  r.ruleMetadata = [scoped, denied];
  const path = `/api/rooms/${r.id}`;
  assert.equal((await call('PATCH', path, { allow: [...r.allow, added] })).status, 200);
  assert.deepEqual(r.ruleMetadata.find(x => x.rule === rule), { ...scoped, source: null });
  assert.deepEqual(r.ruleMetadata.find(x => x.rule === denied.rule), { ...denied, source: null });
  assert.equal(r.ruleMetadata.find(x => x.rule === 'Bash(node --test:*)').decidedBy, null);
  const fresh = r.ruleMetadata.find(x => x.rule === added);
  assert.equal(fresh.decidedBy, 'Persona');
  assert.equal(typeof fresh.decidedAt, 'number');
  assert.equal(fresh.agentId, null);
  assert.equal(fresh.role, null);
  assert.equal(fresh.source, 'tabla');
  const before = structuredClone(r.ruleMetadata);
  await call('PATCH', path, { allow: [...r.allow] });
  assert.deepEqual(r.ruleMetadata, before);
  await call('PATCH', path, { allow: [added] });
  assert.deepEqual(r.ruleMetadata, [{ ...denied, source: null }, fresh]);
});

test('GET rules expone origen desconocido sin modificar reglas antiguas; decide registra peticion', async t => {
  const { store, call } = await serve(t), r = store.createRoom({});
  const legacy = { rule: 'Bash(npm install:*)', decision: 'denied', agentId: null, role: null, decidedBy: 'Persona', decidedAt: 1 };
  r.ruleMetadata = [legacy];
  r.allow = ['Bash(node --test:*)'];
  const before = structuredClone(r);
  const data = await (await call('GET', `/api/rooms/${r.id}/rules`)).json();
  assert.ok(data.rules.every(x => x.source === null));
  assert.deepEqual(r, before);
  store.decide(r, { request: 'Bash(npm test:*)', agentId: r.agents[1].id }, true, 'Persona');
  const approved = (await (await call('GET', `/api/rooms/${r.id}/rules`)).json()).rules.find(x => x.rule === 'Bash(npm test:*)');
  assert.equal(approved.source, 'peticion');
  assert.equal(approved.agentId, r.agents[1].id);
});

test('PATCH rules crea reglas de tabla para todos y conserva ámbito omitido y origen existentes', async t => {
  const { store, call } = await serve(t), r = store.createRoom({});
  const path = `/api/rooms/${r.id}/rules`, rule = 'Bash(npm test:*)';
  store.decide(r, { request: rule, agentId: r.agents[1].id }, true, 'Orquestador');
  const scoped = structuredClone(r.ruleMetadata[0]);
  const fresh = { rule: 'Bash(node --check:*)', decision: 'approved', source: 'peticion' };
  let response = await call('PATCH', path, { rules: [{ rule, decision: 'approved' }, fresh] });
  assert.equal(response.status, 200);
  let data = await response.json();
  assert.deepEqual(data.rules[0], scoped);
  assert.equal(data.rules[1].agentId, null);
  assert.equal(data.rules[1].role, null);
  assert.equal(data.rules[1].source, 'tabla', 'el cliente no puede inventar el origen');
  response = await call('PATCH', path, { rules: [{ rule, decision: 'approved', agentId: null }] });
  data = await response.json();
  assert.equal(data.rules[0].agentId, null);
  assert.equal(data.rules[0].source, 'tabla');
  assert.equal(data.rules[0].decidedBy, 'Persona');
});

test('DELETE denied-legacy quita solo rechazos sin origen, persiste y no toca otras salas', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-legacy-rules-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'rooms.json');
  const { store, call } = await serve(t, { dataFile: file }), r = store.createRoom({}), other = store.createRoom({});
  const legacy = { rule: 'Bash(npm install:*)', decision: 'denied' };
  const approved = { rule: 'Bash(npm test:*)', decision: 'approved' };
  r.ruleMetadata = [legacy, { ...legacy, source: null }, { ...legacy, source: '' }, approved];
  r.allow = [approved.rule];
  other.ruleMetadata = [structuredClone(legacy)];
  const path = `/api/rooms/${r.id}/rules/denied-legacy`;
  const response = await call('DELETE', path);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { removed: 3 });
  assert.deepEqual(r.ruleMetadata, [approved]);
  assert.deepEqual(r.allow, [approved.rule]);
  assert.deepEqual(other.ruleMetadata, [legacy]);
  await store.flush();
  const loaded = new Store(file); await loaded.load();
  assert.deepEqual(loaded.room(r.id).ruleMetadata, [approved]);
  assert.deepEqual(await (await call('DELETE', path)).json(), { removed: 0 });
  assert.equal((await call('DELETE', '/api/rooms/missing/rules/denied-legacy')).status, 404);
});

test('DELETE denied-legacy conserva rechazos de tabla y bloquea cambios durante turnos o mantenimiento', async t => {
  const { store, call } = await serve(t), r = store.createRoom({});
  const path = `/api/rooms/${r.id}/rules`;
  await call('PATCH', path, { rules: [{ rule: 'Bash(npm install:*)', decision: 'denied' }] });
  const manual = structuredClone(r.ruleMetadata);
  assert.equal(manual[0].source, 'tabla');
  r.ruleMetadata.push({ rule: 'Bash(git commit:*)', decision: 'denied' });
  const before = structuredClone(r.ruleMetadata);
  for (const busy of [store.runs, store.maintenance]) {
    if (busy instanceof Map) busy.set(r.id, {}); else busy.add(r.id);
    assert.equal((await call('DELETE', path + '/denied-legacy')).status, 409);
    assert.deepEqual(r.ruleMetadata, before);
    busy.delete(r.id);
  }
  assert.deepEqual(await (await call('DELETE', path + '/denied-legacy')).json(), { removed: 1 });
  assert.deepEqual(r.ruleMetadata, manual);
});

test('API de reglas valida antes de guardar, conserva auditoría y aplica ámbito y rechazos a Claude', async t => {
  const { store, call } = await serve(t, { real: false });
  store.real = true;
  store.defaultWorkspace = process.cwd();
  const r = store.createRoom({}), agent = r.agents[2], orch = r.agents[0];
  const path = `/api/rooms/${r.id}/rules`;
  const rules = [
    { rule: 'Bash(npm run build:*)', decision: 'approved', agentId: agent.id },
    { rule: 'Bash(git commit:*)', decision: 'denied', role: 'member' },
  ];
  const response = await call('PATCH', path, { rules });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.rules[0].decidedBy, 'Persona');
  assert.equal(typeof data.rules[0].decidedAt, 'number');
  assert.deepEqual((await (await call('GET', path)).json()).rules, data.rules);
  const before = structuredClone(store.view(r));
  for (const invalid of [[...rules, { rule: 'Bash(git push:*)', decision: 'approved' }], [{ ...rules[0], role: 'admin' }], [{ ...rules[0], agentId: 'missing' }], [rules[0], rules[0]]]) {
    assert.equal((await call('PATCH', path, { rules: invalid })).status, 400);
    assert.deepEqual(store.view(r), before);
  }
  const calls = [];
  store.callCLI = async (a, options) => { calls.push(options); return '[PASO]'; };
  await store.reply(r, agent, 'turno', new AbortController().signal);
  await store.reply(r, orch, 'turno', new AbortController().signal);
  assert.ok(calls[0].allow.includes(rules[0].rule));
  assert.ok(!calls[1].allow.includes(rules[0].rule));
  assert.deepEqual(calls[0].deny, [rules[1].rule]);
  assert.deepEqual(calls[1].deny, []);
  assert.ok(buildPrompt(store.effective(r), agent).includes('Reglas rechazadas para ti'));
  assert.ok(!buildPrompt(store.effective(r), orch).split('\n').find(line => line.startsWith('Entorno:')).includes(rules[0].rule));
  const args = claudeArgs({ ...calls[0] }, 'm.json');
  assert.ok(args.slice(args.indexOf('--disallowedTools')).includes(rules[1].rule));
  store.runs.set(r.id, {});
  assert.equal((await call('PATCH', path, { rules: [] })).status, 409);
  store.runs.clear();
});

test('reglas con auditoría y presupuesto opcional sobreviven a recargar; reglas antiguas no inventan autor', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-rule-metadata-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'rooms.json'), store = new Store(file), r = store.createRoom({});
  r.allow = ['Bash(npm test:*)'];
  assert.equal(store.rules(r).rules[0].decidedBy, null);
  await store.updateRules(r.id, { rules: [
    { rule: 'Bash(npm test:*)', decision: 'approved', role: 'orchestrator' },
    { rule: 'Bash(git commit:*)', decision: 'denied', role: 'member' },
  ] });
  await store.updateRoom(r.id, { tokenBudget: null });
  const old = store.createRoom({ name: 'Existente' });
  old.usage.budget = 1000000;
  store.touch(old);
  await store.flush();
  const loaded = new Store(file); await loaded.load();
  assert.deepEqual(loaded.rules(loaded.room(r.id)), store.rules(r));
  assert.equal(loaded.room(r.id).usage.budget, null);
  assert.equal(loaded.room(old.id).usage.budget, 1000000);
});

test('API historial filtra mensajes, encargos, invocaciones, aprobaciones y llamadas; pagina sin modificar sala', async t => {
  const { store, call } = await serve(t), r = store.createRoom({}), a = r.agents[0];
  store.push(r, { role: 'human', text: 'Hola' });
  store.push(r, { role: 'agent', kind: 'task', name: a.name, agentId: a.id, text: 'Revisar interfaz' });
  store.push(r, { role: 'system', kind: 'invocation', name: a.name, agentId: a.id, text: 'Invocado' });
  store.addLog(r, { agentId: a.id, agentName: a.name, request: 'Compilar interfaz', status: 'denied', decidedBy: 'Persona' });
  store.recordUsage(r, a, { input: 1, output: 2 });
  const before = structuredClone(store.view(r)), path = `/api/rooms/${r.id}/history`;
  let data = await (await call('GET', path + '?agent=' + a.id + '&q=INTERFAZ')).json();
  assert.equal(data.total, 2);
  assert.deepEqual(data.events.map(x => x.type).sort(), ['approval', 'task']);
  for (const type of ['message', 'approval', 'task', 'invocation', 'call']) {
    data = await (await call('GET', path + '?type=' + type)).json();
    assert.equal(data.total, 1);
    assert.equal(data.events[0].type, type);
  }
  data = await (await call('GET', path + '?limit=2&offset=2')).json();
  assert.equal(data.total, 5);
  assert.equal(data.events.length, 2);
  for (const query of ['?type=invalid', '?limit=301', '?offset=-1', '?limit=NaN']) assert.equal((await call('GET', path + query)).status, 400);
  assert.equal((await call('GET', '/api/rooms/missing/history')).status, 404);
  assert.deepEqual(store.view(r), before);
});

test('carpetas adicionales: valida rutas, evita duplicados y persiste los cambios', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-folders-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const primary = join(dir, 'principal'), extra = join(dir, 'libreria con espacios');
  await mkdir(primary); await mkdir(extra);
  const file = join(dir, 'archivo.txt'); await writeFile(file, 'texto');
  const dataFile = join(dir, 'rooms.json');
  const { store, call } = await serve(t, { dataFile, defaultWorkspace: primary });
  const room = store.createRoom({}), path = `/api/rooms/${room.id}`;
  assert.deepEqual(room.extraFolders, []);
  const response = await call('PATCH', path, { extraFolders: [extra] });
  assert.equal(response.status, 200);
  const expected = [await realpath(extra)];
  assert.deepEqual((await response.json()).extraFolders, expected);
  assert.deepEqual((await (await call('GET', path)).json()).extraFolders, expected);
  for (const extraFolders of [null, 'ruta', [null], ['relativa'], [join(dir, 'inexistente')], [file], [primary], [extra, join(extra, '.')], Array(6).fill(extra), [extra + '&calc']]) {
    assert.equal((await call('PATCH', path, { extraFolders })).status, 400, JSON.stringify(extraFolders));
    assert.deepEqual(room.extraFolders, expected, 'un error conserva las carpetas anteriores');
  }
  assert.equal((await call('PATCH', path, { workspace: extra })).status, 400, 'tampoco permite cambiar la principal para duplicar una adicional');
  assert.equal(room.workspace, '');
  await store.flush();
  const restored = new Store(dataFile); await restored.load();
  assert.deepEqual(restored.room(room.id).extraFolders, expected);
  assert.equal((await call('PATCH', path, { extraFolders: [] })).status, 200);
  assert.deepEqual(room.extraFolders, []);
  await store.flush();
});

test('carpetas adicionales: bloquea cambios durante turnos y mantenimiento', async () => {
  const store = new Store(null), room = store.createRoom({});
  store.runs.set(room.id, {});
  await assert.rejects(store.updateRoom(room.id, { extraFolders: [] }), { status: 409 });
  store.runs.delete(room.id); store.maintenance.add(room.id);
  await assert.rejects(store.updateRoom(room.id, { extraFolders: [] }), { status: 409 });
});

test('carpetas adicionales: guardar la misma principal permite cambiar ajustes durante un turno', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-same-folder-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const primary = join(dir, 'principal'), extra = join(dir, 'lib');
  await mkdir(primary); await mkdir(extra);
  const { store, call } = await serve(t);
  const room = store.createRoom({}), path = `/api/rooms/${room.id}`;
  await store.updateRoom(room.id, { workspace: primary, extraFolders: [extra] });
  for (const busy of [store.runs, store.maintenance]) {
    if (busy instanceof Map) busy.set(room.id, {}); else busy.add(room.id);
    const response = await call('PATCH', path, { workspace: ' ' + primary + ' ', maxTurns: 9 });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).maxTurns, 9);
    assert.equal((await call('PATCH', path, { workspace: dir })).status, 409);
    busy.delete(room.id);
  }
});

test('carpetas adicionales: rechaza raíces, el perfil del usuario y sus superiores', async t => {
  const { store, call } = await serve(t);
  const room = store.createRoom({}), path = `/api/rooms/${room.id}`;
  for (const folder of new Set([parse(homedir()).root, homedir(), dirname(homedir())])) {
    assert.equal((await call('PATCH', path, { extraFolders: [folder] })).status, 400, folder);
    assert.deepEqual(room.extraFolders, []);
  }
});

test('carpetas adicionales llegan a los argumentos de ambos motores según las herramientas', () => {
  const workspace = join(tmpdir(), 'principal'), extraFolders = [join(tmpdir(), 'lib uno'), join(tmpdir(), 'lib-dos')];
  const dirs = args => args.filter((_, i) => args[i - 1] === '--add-dir');
  for (const tools of ['read', 'write']) {
    assert.deepEqual(dirs(codexArgs({ workspace, extraFolders, tools })), extraFolders);
    assert.deepEqual(dirs(claudeArgs({ workspace, extraFolders, tools }, 'm.json')), [workspace, ...extraFolders]);
  }
  assert.deepEqual(dirs(codexArgs({ workspace, extraFolders, tools: 'none' })), []);
  assert.deepEqual(dirs(claudeArgs({ workspace, extraFolders, tools: 'none' }, 'm.json')), []);
});

test('carpetas adicionales llegan al prompt y a la invocación del turno', async () => {
  const store = new Store(null, { real: true, defaultWorkspace: 'C:\\principal' }), room = store.createRoom({});
  room.extraFolders = ['C:\\libreria'];
  const agent = room.agents[1], effective = store.effective(room);
  const prompt = buildPrompt(effective, agent);
  assert.ok(prompt.includes(JSON.stringify(room.extraFolders)));
  assert.match(prompt, /rutas también forman parte del proyecto/);
  assert.match(buildPrompt({ ...effective, tools: 'read' }, agent), /solo lectura/);
  assert.ok(!buildPrompt({ ...effective, tools: 'none' }, agent).includes('Carpetas adicionales autorizadas'));
  store.callCLI = async (_, options) => {
    assert.deepEqual(options.extraFolders, room.extraFolders);
    return 'Hecho';
  };
  await store.reply(room, agent, prompt, new AbortController().signal);
});

test('demo: sala nueva con orquestador, debate multi-turno que termina solo', async t => {
  const { call, store, origin } = await serve(t);
  assert.equal((await fetch(origin + '/')).status, 200);
  const room = await (await call('POST', '/api/rooms', { name: 'Prueba' })).json();
  assert.deepEqual(room.agents.map(a => a.name), ['Orquestador', 'Codex', 'Claude']);
  assert.equal((await call('POST', `/api/rooms/${room.id}/messages`, { text: 'Elijan un enfoque' })).status, 200);
  await wait(store, room.id);
  const r = store.room(room.id);
  const speakers = r.messages.filter(m => m.role === 'agent').map(m => m.name);
  assert.equal(speakers[0], 'Orquestador');
  assert.ok(speakers.includes('Codex') && speakers.includes('Claude'), speakers.join());
  assert.match(r.messages.at(-1).text, /^Fin:/);
  assert.ok(r.messages.filter(m => m.role === 'agent').length <= r.maxTurns);
});

test('tope de turnos y una vuelta', async t => {
  const { call, store } = await serve(t);
  const room = await (await call('POST', '/api/rooms', {})).json();
  await call('PATCH', '/api/rooms/' + room.id, { maxTurns: 2 });
  await call('POST', `/api/rooms/${room.id}/messages`, { text: 'hola' });
  await wait(store, room.id);
  assert.match(store.room(room.id).messages.at(-1).text, /tope de 2/);
  const before = store.room(room.id).messages.length;
  await call('POST', `/api/rooms/${room.id}/messages`, { text: '@Codex y @Claude opinen', mode: 'once' });
  await wait(store, room.id);
  const after = store.room(room.id).messages.slice(before + 1).filter(m => m.role === 'agent').map(m => m.name);
  assert.deepEqual(after, ['Codex', 'Claude']);
});

test('aprobaciones: lo sensible espera a la persona, lo gris lo decide el orquestador', async t => {
  const { call, store } = await serve(t);
  const room = await (await call('POST', '/api/rooms', {})).json();
  await call('POST', `/api/rooms/${room.id}/messages`, { text: '@Codex borra lo viejo' });
  await wait(store, room.id);
  let r = store.room(room.id);
  const pending = r.log.find(l => l.status === 'pending');
  assert.ok(pending, 'debe quedar pendiente');
  assert.deepEqual(pending.sensitive, ['Borrar archivos']);
  const res = await call('POST', `/api/rooms/${room.id}/approvals/${pending.id}`, { approve: false, note: 'no' });
  assert.equal(res.status, 200);
  assert.equal(r.log.find(l => l.id === pending.id).decidedBy, 'Persona');
  await wait(store, room.id);
  assert.equal((await call('POST', `/api/rooms/${room.id}/approvals/${pending.id}`, { approve: true })).status, 409);

  await call('POST', `/api/rooms/${room.id}/messages`, { text: '@Claude necesitas permiso para compilar' });
  await wait(store, room.id);
  r = store.room(room.id);
  const gray = r.log.find(l => l.request === 'Bash(npm run build:*)');
  assert.equal(gray.status, 'approved'); assert.equal(gray.decidedBy, 'Orquestador');
  assert.ok(r.allow.includes('Bash(npm run build:*)'));
});

test('sin orquestador, una pregunta a @Persona detiene y notifica', async t => {
  const notes = [];
  const store = new Store(null, { notify: (a, b) => notes.push(a + b) });
  const r = store.createRoom({ preset: false });
  store.addAgent(r.id, { name: 'Uno', engine: 'claude' });
  store.reply = async () => 'No sé cuál prefieres, @Persona ¿A o B?';
  store.post(r.id, { text: 'decidan' });
  await wait(store, r.id);
  assert.match(r.messages.at(-1).text, /te hizo una pregunta/);
  assert.equal(notes.length, 1);
});

test('mencionar a @Persona y repartir a otros agentes no detiene la mesa', async t => {
  const notes = [];
  const store = new Store(null, { notify: (a, b) => notes.push(a + b) });
  const r = store.createRoom({ preset: false });
  store.addAgent(r.id, { name: 'Jefe', engine: 'claude', role: 'orchestrator' });
  store.addAgent(r.id, { name: 'Obrero', engine: 'codex' });
  const said = [];
  store.reply = async (room, agent) => { said.push(agent.name); return agent.name === 'Jefe' && said.length === 1 ? '@Persona listo. @Obrero, empieza.' : '[CONSENSO]'; };
  store.post(r.id, { text: 'trabajen' });
  await wait(store, r.id);
  assert.deepEqual(said.slice(0, 2), ['Jefe', 'Obrero']);
  assert.ok(!r.messages.some(m => /te hizo una pregunta/.test(m.text || '')));
  assert.equal(notes.length >= 1, true);
});

test('todos los agentes mencionados en un reparto reciben turno aunque el primero marque consenso', async t => {
  const store = new Store(null);
  const r = store.createRoom({ preset: false });
  store.addAgent(r.id, { name: 'Jefe', engine: 'claude', role: 'orchestrator' });
  for (const name of ['Uno', 'Dos', 'Tres']) store.addAgent(r.id, { name, engine: 'claude' });
  const said = [];
  store.reply = async (room, agent) => { said.push(agent.name); return said.length === 1 ? '@Uno haz A. @Dos haz B. @Tres revisa.' : ['', 'Cambié el servidor y pasan las pruebas. [CONSENSO]', 'Ajusté la interfaz de pestañas.', 'Revisé los diffs sin hallazgos graves. [CONSENSO]'][said.length - 1] || '[PASO]'; };
  store.post(r.id, { text: 'trabajen' });
  await wait(store, r.id);
  assert.deepEqual(said.slice(0, 4), ['Jefe', 'Uno', 'Dos', 'Tres']);
});

test('detección de eco y [PASO] de todos', async t => {
  const store = new Store(null);
  const r = store.createRoom({ preset: false });
  store.addAgent(r.id, { name: 'A', engine: 'codex' }); store.addAgent(r.id, { name: 'B', engine: 'claude' });
  store.reply = async () => 'Propongo usar una cola con reintentos y medir la latencia';
  store.post(r.id, { text: 'x' }); await wait(store, r.id);
  assert.match(r.messages.at(-1).text, /repitiendo/);
  store.reply = async () => '[PASO]';
  store.post(r.id, { text: 'y' }); await wait(store, r.id);
  assert.match(r.messages.at(-1).text, /nadie tiene más/);
});

test('validación HTTP y de entradas', async t => {
  const { origin, call } = await serve(t);
  const wrongHost = await new Promise((resolve, reject) => http.get(origin + '/', { headers: { Host: 'bad.example' } }, r => { r.resume(); resolve(r.statusCode); }).on('error', reject));
  assert.equal(wrongHost, 403);
  assert.equal((await call('POST', '/api/rooms', {}, { origin: 'https://example.com' })).status, 403);
  assert.equal((await call('POST', '/api/rooms', {}, { 'content-type': 'text/plain' })).status, 415);
  const room = await (await call('POST', '/api/rooms', {})).json();
  const bad = [
    ['POST', `/api/rooms/${room.id}/agents`, { name: 'x y', engine: 'codex' }],
    ['POST', `/api/rooms/${room.id}/agents`, { name: 'Persona', engine: 'codex' }],
    ['POST', `/api/rooms/${room.id}/agents`, { name: 'Ok', engine: 'shell' }],
    ['POST', `/api/rooms/${room.id}/agents`, { name: 'Ok', engine: 'codex', model: 'gpt & calc' }],
    ['PATCH', `/api/rooms/${room.id}`, { workspace: 'relativa' }],
    ['PATCH', `/api/rooms/${room.id}`, { workspace: 'C:\a&calc' }],
    ['PATCH', `/api/rooms/${room.id}`, { maxTurns: 99 }],
    ['PATCH', `/api/rooms/${room.id}`, { allow: ['Bash(rm -rf / & calc)'] }],
    ['PATCH', `/api/rooms/${room.id}`, { profile: '../x' }],
    ['POST', `/api/rooms/${room.id}/messages`, { text: '' }],
  ];
  for (const [m, p, b] of bad) assert.equal((await call(m, p, b)).status >= 400, true, JSON.stringify(b));
  assert.equal((await call('POST', `/api/rooms/${room.id}/agents`, { name: 'Codex', engine: 'codex' })).status, 409);
  assert.equal((await fetch(origin + '/missing')).status, 404);
});

test('argumentos de CLI: Codex recibe su modelo; Claude respeta niveles y bloqueos', () => {
  const c = codexArgs({ model: 'gpt-6.1-sol', effort: 'medium', tools: 'none' });
  assert.ok(c.includes('-m') && c.includes('gpt-6.1-sol') && c.includes('model_reasoning_effort=medium') && c.includes('features.shell_tool=false'));
  assert.equal(codexArgs({ tools: 'write' })[codexArgs({ tools: 'write' }).indexOf('--sandbox') + 1], 'workspace-write');
  assert.ok(!codexArgs({ tools: 'read' }).includes('features.shell_tool=false'));
  const none = claudeArgs({ tools: 'none' }, 'f.json');
  assert.equal(none[none.indexOf('--tools') + 1], '');
  const w = claudeArgs({ tools: 'write', allow: ['Bash(npm install:*)', 'mal & regla'] }, 'f.json');
  assert.ok(w.includes(SAFE_BASH[0]) && w.includes('Bash(npm install:*)') && !w.includes('mal & regla'));
  assert.ok(w.includes('Bash(git push:*)'), 'push sigue bloqueado');
  for (const r of ['Bash(git add:*)', 'Bash(git commit:*)', 'Bash(git branch:*)', 'Bash(node --test:*)', 'Bash(node --check:*)', 'Bash(npm test:*)']) assert.ok(w.includes(r), 'permitido: ' + r);
  for (const r of ['Bash(node:*)', 'Bash(npm run:*)']) assert.ok(!w.includes(r), 'requiere aprobación: ' + r);
  const denied = w.slice(w.indexOf('--disallowedTools') + 1, w.indexOf('--strict-mcp-config'));
  for (const r of ['Bash(git branch -D:*)', 'Bash(git branch --delete:*)', 'Bash(git stash drop:*)', 'Bash(git stash clear:*)', 'Bash(git worktree remove:*)', 'Bash(git tag -d:*)', 'Bash(git switch --discard-changes:*)']) assert.ok(denied.includes(r), 'destructivo: ' + r);
  for (const d of ['Bash(git reset:*)', 'Bash(git clean:*)', 'Bash(git push:*)', 'Bash(npm install:*)']) assert.ok(!SAFE_BASH.includes(d), 'no es seguro: ' + d);
  assert.equal(w.filter(x => x === 'Bash(npm install:*)').length, 1, 'la regla aprobada no se bloquea');
  const cw = codexArgs({ tools: 'write', workspace: 'C:\proy' });
  assert.equal(cw[cw.indexOf('-C') + 1], 'C:\proy'); assert.ok(cw.indexOf('-C') > cw.indexOf('exec'));
  assert.ok(!cw.some(x => /bypass|danger/.test(x)), 'sin modos que salten permisos');
  const kw = claudeArgs({ tools: 'write', workspace: 'C:\proy' }, 'f.json');
  assert.equal(kw[kw.indexOf('--add-dir') + 1], 'C:\proy'); assert.equal(kw[kw.indexOf('--permission-mode') + 1], 'acceptEdits');
  assert.ok(!kw.some(x => /bypass|dangerously/i.test(x)));
  assert.ok(!claudeArgs({ tools: 'none', workspace: 'C:\proy' }, 'f.json').includes('--add-dir'));
});

test('Claude permite Git con -C en carpetas adicionales y conserva sus bloqueos', () => {
  const extraFolders = ['C:\\proyectos\\mi galería', 'D:\\biblioteca'];
  const args = claudeArgs({ tools: 'write', extraFolders }, 'f.json');
  const allowed = args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--permission-mode'));
  const denied = args.slice(args.indexOf('--disallowedTools') + 1, args.indexOf('--strict-mcp-config'));
  for (const folder of extraFolders.flatMap(path => [path, path.replaceAll('\\', '/')])) {
    for (const rule of SAFE_BASH.filter(rule => rule.startsWith('Bash(git '))) {
      assert.ok(allowed.includes(rule.replace('Bash(git ', `Bash(git -C "${folder}" `)), rule);
    }
    for (const command of ['push', 'reset', 'clean', 'checkout', 'branch -D', 'branch --delete', 'stash drop', 'stash clear', 'worktree remove', 'tag -d', 'switch --discard-changes']) {
      const rule = `Bash(git -C "${folder}" ${command}:*)`;
      assert.ok(denied.includes(rule), rule);
      assert.ok(!allowed.includes(rule), rule);
    }
  }
  const restricted = claudeArgs({ tools: 'none', extraFolders }, 'f.json');
  assert.ok(!restricted.some(arg => arg.startsWith('Bash(')));
});

test('Claude protege datos sensibles de la app sin bloquear adjuntos ni data de otro proyecto', () => {
  const workspace = join(tmpdir(), 'mesa proyecto');
  const appData = fileURLToPath(new URL('../data', import.meta.url));
  const absolute = '//' + appData.replaceAll('\\', '/').replace(/^\/+/, '');
  const normalized = absolute.replace(/^\/\/([A-Za-z]):\//, (_, drive) => '//' + drive.toLowerCase() + '/');
  const expected = [...new Set([normalized, absolute])].flatMap(base => [
    ...['profiles/**', 'archive/**', '*.json'].flatMap(path => ['Read', 'Edit', 'Write'].map(tool => `${tool}(${base}/${path})`)),
    ...['Edit', 'Write'].map(tool => `${tool}(${base}/uploads/**)`),
  ]);
  assert.deepEqual(DATA_DENY, expected);
  const attachmentsDir = join(appData, 'uploads', 'sala');
  const extraFolders = [dirname(dirname(appData))]; // Una carpeta superior que contiene toda la app.
  for (const tools of ['read', 'write']) {
    const args = claudeArgs({ tools, workspace, extraFolders, attachmentsDir, allow: [...expected] }, 'f.json');
    const denied = args.slice(args.indexOf('--disallowedTools') + 1, args.indexOf('--strict-mcp-config'));
    for (const rule of expected) assert.ok(denied.includes(rule), `${tools}: aprobación no elimina ${rule}`);
    assert.deepEqual(denied.filter(rule => /^(Read|Edit|Write)\(/.test(rule)), expected, 'solo se bloquean rutas sensibles de la app');
    assert.deepEqual(denied.filter(rule => rule.startsWith('Read(')), expected.filter(rule => rule.startsWith('Read(')), 'ningún bloqueo de lectura cubre uploads ni el otro proyecto');
    assert.deepEqual(args.filter((value, i) => args[i - 1] === '--add-dir'), [workspace, ...extraFolders, attachmentsDir]);
    assert.ok(!denied.filter(rule => !rule.startsWith('Bash(')).some(rule => rule.includes('./data/') || rule.includes(workspace.replaceAll('\\', '/'))));
    assert.ok(denied.includes('mcp__*'));
  }
});

test('Claude genera bloqueos absolutos sin dos puntos y conserva la alternativa Windows', () => {
  const normalizedRules = DATA_DENY.filter(rule => !rule.includes(':'));
  assert.equal(normalizedRules.length, 11);
  assert.ok(normalizedRules.every(rule => /^(Read|Edit|Write)\(\/\/[^:]+\)$/.test(rule)));
  if (process.platform === 'win32') {
    const drive = fileURLToPath(new URL('../data', import.meta.url))[0].toLowerCase();
    assert.ok(normalizedRules.some(rule => rule.startsWith(`Read(//${drive}/`) && rule.endsWith('/data/profiles/**)')));
    for (const rule of normalizedRules) {
      const alternate = rule.replace(`//${drive}/`, `//${drive.toUpperCase()}:/`);
      assert.ok(DATA_DENY.includes(alternate), alternate);
    }
  }
});

test('sala sin carpeta usa la raíz del proyecto', () => {
  const store = new Store(null, { defaultWorkspace: 'C:\proy' });
  const r = store.createRoom({});
  assert.equal(r.tools, 'write'); assert.equal(r.workspace, '', 'no se guarda ruta absoluta en la sala');
  assert.equal(store.effective(r).workspace, 'C:\proy');
  assert.match(buildPrompt(store.effective(r), r.agents[0]), /Carpeta del proyecto: C:\proy/);
  r.workspace = 'D:\otra'; assert.equal(store.effective(r).workspace, 'D:\otra');
});

test('prompt con identidad, entorno y reglas', () => {
  const store = new Store(null, { codex: { model: 'gpt-6.1-sol', effort: 'medium' } });
  const r = store.createRoom({});
  const codex = r.agents.find(a => a.engine === 'codex');
  const p = buildPrompt(r, codex);
  assert.match(p, /modelo gpt-6\.1-sol/); assert.match(p, /ORQUESTADOR/); assert.match(p, /\[APROBAR:/); assert.match(p, /carpeta temporal/);
  assert.match(p, /Codex \(Codex, modelo gpt-6\.1-sol, esfuerzo medium\)/);
  assert.match(p, /Claude \(Claude, modelo por defecto, esfuerzo por defecto\)/);
  assert.deepEqual(mentions('hola @codex y @CLAUDE', r.agents).map(a => a.name), ['Codex', 'Claude']);
  assert.deepEqual(sensitiveMatches(DEFAULT_SENSITIVE, 'hacer git push a main'), ['git push / publicar']);
  assert.deepEqual(sensitiveMatches(DEFAULT_SENSITIVE, 'Bash(npm run build:*)'), []);
  assert.ok(similarity('uno dos tres cuatro', 'uno dos tres cuatro') === 1);
});

test('parseo de respuestas finales', () => {
  assert.equal(parseReply('codex', '{"type":"item.completed","item":{"type":"reasoning","text":"no"}}\n{"type":"item.completed","item":{"type":"agent_message","text":" final "}}\n{"type":"turn.completed"}'), 'final');
  assert.throws(() => parseReply('codex', '{"type":"turn.failed"}'));
  assert.equal(parseReply('claude', '{"subtype":"success","result":" final ","is_error":false}'), 'final');
  assert.throws(() => parseReply('claude', '{"subtype":"error","result":"no","is_error":true}'));
  // stream-json: vale el evento "result", aunque haya líneas posteriores o texto que contenga "result"
  const stream = ['{"type":"system","subtype":"init"}', '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"\\"result\\""}}}',
    '{"type":"result","subtype":"success","result":" hecho ","is_error":false}', '{"type":"otro"}'].join('\n');
  assert.equal(parseReply('claude', stream), 'hecho');
});

test('progreso en vivo: texto acumulado y actividad legible', () => {
  const s = {};
  assert.equal(progressFrom('claude', { type: 'stream_event', event: { type: 'message_start' } }, s), null);
  progressFrom('claude', { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hola ' } } }, s);
  assert.deepEqual(progressFrom('claude', { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'mesa' } } }, s), { text: 'Hola mesa' });
  assert.deepEqual(progressFrom('claude', { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'C:\\x\\engines.mjs' } }] } }, s), { activity: 'Leyendo engines.mjs' });
  progressFrom('claude', { type: 'stream_event', event: { type: 'message_start' } }, s);
  assert.equal(s.text, '');
  assert.deepEqual(progressFrom('codex', { type: 'item.started', item: { type: 'command_execution', command: 'npm test' } }, {}), { activity: 'Ejecutando npm test' });
  assert.deepEqual(progressFrom('codex', { type: 'item.completed', item: { type: 'reasoning', text: '**Revisando rutas**\nDetalle' } }, {}), { activity: 'Revisando rutas' });
  assert.equal(progressFrom('codex', { type: 'item.completed', item: { type: 'agent_message', text: 'listo' } }, {}).text, 'listo');
  assert.equal(progressFrom('codex', { type: 'turn.completed' }, {}), null);
  assert.ok(claudeArgs({ tools: 'none' }, 'm.json').includes('stream-json'));
});

test('cada turno emite borradores en vivo y los cierra; view() expone el borrador activo', async () => {
  const store = new Store(null), r = store.createRoom({});
  const drafts = []; let seen = null;
  store.subscribe(r.id, ev => {
    if (ev.type !== 'draft') return;
    drafts.push(ev.draft);
    if (ev.draft && !seen) seen = store.view(r).draft;
  });
  store.post(r.id, { text: 'hola', mode: 'once' });
  await wait(store, r.id);
  assert.ok(drafts.some(d => d?.text), 'hubo texto parcial');
  assert.ok(drafts.some(d => d?.activity === 'Pensando'));
  assert.equal(drafts.at(-1), null, 'el último evento cierra el borrador');
  assert.equal(seen?.agentId, drafts[0].agentId);
  assert.equal(store.view(r).draft, null);
  const last = r.messages.findLast(m => m.role === 'agent');
  assert.ok(drafts.filter(Boolean).every(d => last.text.startsWith(d.text) || r.messages.some(m => m.text.startsWith(d.text))));
});

test('adjuntos: subir, servir, adjuntar al mensaje y aislar por sala', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-up-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { call, store, origin } = await serve(t, { uploadsDir: dir });
  const a = await (await call('POST', '/api/rooms', { name: 'A' })).json();
  const b = await (await call('POST', '/api/rooms', { name: 'B' })).json();
  const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
  const res = await call('POST', `/api/rooms/${a.id}/attachments`, { name: '..\\..\\evil<>.png', type: 'image/png', data: png });
  assert.equal(res.status, 200);
  const up = await res.json();
  assert.equal(up.name, 'evil__.png');
  const path = store.upload(a.id, up.id).path;
  assert.ok(path.startsWith(join(dir, a.id)), path);
  const got = await fetch(origin + `/api/rooms/${a.id}/attachments/${up.id}`);
  assert.equal(got.headers.get('content-type'), 'image/png');
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await fetch(origin + `/api/rooms/${b.id}/attachments/${up.id}`)).status, 404);
  assert.equal((await call('POST', `/api/rooms/${b.id}/messages`, { text: 'x', mode: 'note', attachments: [up.id] })).status, 400);
  const msg = await (await call('POST', `/api/rooms/${a.id}/messages`, { text: 'mira', mode: 'note', attachments: [up.id] })).json();
  assert.deepEqual(msg.attachments.map(x => x.name), ['evil__.png']);
  store.room(a.id).uploads.find(u => u.id === up.id).path = 'ruta guardada manipulada';
  const prompt = buildPrompt(store.room(a.id), store.room(a.id).agents[0], id => store.upload(a.id, id));
  assert.ok(prompt.includes('evil__.png → ' + path));
  assert.ok(!prompt.includes('ruta guardada manipulada'));
  const long = await store.addUpload(a.id, { name: 'n'.repeat(100), data: png });
  assert.ok(store.upload(a.id, long.id).path.endsWith('n'.repeat(100)));
  const txt = await (await call('POST', `/api/rooms/${a.id}/attachments`, { name: 'n.html', type: 'text/html', data: Buffer.from('<b>').toString('base64') })).json();
  const dl = await fetch(origin + `/api/rooms/${a.id}/attachments/${txt.id}`);
  assert.equal(dl.headers.get('content-type'), 'application/octet-stream');
  assert.match(dl.headers.get('content-disposition'), /^attachment/);
  const big = Buffer.alloc(10 * 1024 * 1024 + 1).toString('base64');
  assert.equal((await call('POST', `/api/rooms/${a.id}/attachments`, { name: 'big.bin', data: big })).status, 413);
  assert.equal(safeName('CON.txt'), 'archivo_CON.txt');
});

test('adjuntos: metadatos con traversal en rooms.json devuelven 404 y no llegan al prompt', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-up-invalid-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const initial = new Store(null), r = initial.createRoom({});
  const files = ['..\\..\\x', '../../x', 'sub/x', 'sub\\x', 'C:\\x', '', null];
  r.uploads = files.map((file, i) => ({ id: 'invalid-' + i, file, name: 'adjunto', path: 'ruta no confiable', type: 'image/png' }));
  initial.push(r, { role: 'human', text: 'mira', attachments: r.uploads.map(u => ({ id: u.id, name: u.name })) });
  const dataFile = join(dir, 'rooms.json');
  await writeFile(dataFile, JSON.stringify({ rooms: [r] }));
  const { store, origin } = await serve(t, { dataFile, uploadsDir: join(dir, 'uploads') });
  for (const u of r.uploads) {
    assert.throws(() => store.upload(r.id, u.id), { status: 404 });
    assert.equal((await fetch(origin + `/api/rooms/${r.id}/attachments/${u.id}`)).status, 404);
  }
  assert.throws(() => store.cliAttachments(store.room(r.id)), { status: 404 });
  const prompt = buildPrompt(store.room(r.id), r.agents[0], id => store.upload(r.id, id));
  assert.ok(!prompt.includes('ruta no confiable'));
  assert.equal(prompt.split('(no disponible)').length - 1, files.length);
});

test('adjuntos llegan a los CLI: -i para Codex y --add-dir solo de adjuntos para Claude', () => {
  const c = codexArgs({ tools: 'none', images: ['C:\\x\\a.png', 'C:\\x\\b.png'] });
  assert.deepEqual(c.filter((v, i) => c[i - 1] === '-i'), ['C:\\x\\a.png', 'C:\\x\\b.png']);
  assert.ok(!codexArgs({ tools: 'none' }).includes('-i'));
  const n = claudeArgs({ tools: 'none', attachmentsDir: 'C:\\up\\sala' }, 'f.json');
  assert.deepEqual(n.filter((v, i) => n[i - 1] === '--add-dir'), ['C:\\up\\sala']);
  assert.ok(!claudeArgs({ tools: 'none' }, 'f.json').includes('--add-dir'));
});
