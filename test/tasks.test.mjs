import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, buildPrompt, taskPrompt, parseTasks, tasksOverlap } from '../orchestrator.mjs';
import { claudeArgs, claudePermissionSettings, folderGitRules } from '../engines.mjs';

const command = (name, files, task = 'Revisar') => `[ENCARGAR nombre=${name} archivos="${files}" tarea="${task}"]`;
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const makeRun = () => ({ controller: new AbortController(), turns: 0, spoke: new Set(), queue: [], repeats: 0 });

test('ENCARGAR valida destinatarios, sintaxis y rutas; solo el orquestador fuera de citas', () => {
  const store = new Store(null), r = store.createRoom({}), [orch, member] = r.agents;
  const cmd = command('Codex', 'src/,test/a.mjs');
  assert.equal(parseTasks(r, orch, cmd).length, 1);
  for (const text of ['```\n' + cmd + '\n```', '~~~\n' + cmd + '\n~~~', '`' + cmd + '`', 'Ejemplo: ' + cmd]) assert.deepEqual(parseTasks(r, orch, text), []);
  assert.deepEqual(parseTasks(r, member, cmd), []);
  assert.deepEqual(parseTasks(r, { id: 'fake', role: 'orchestrator' }, cmd), []);
  for (const text of [command('Orquestador', 'a'), command('Ausente', 'a'), command('Codex', 'a', ''), command('Codex', 'a', 'x'.repeat(2001)),
    ...['../a', 'a/../b', '/etc', 'C:\\temp', 'a,,b', './a', 'src./a', 'src /a', Array(11).fill('a').join(',')].map(f => command('Codex', f)),
    cmd.replace('tarea=', 'otro='), cmd.replace(' tarea=', ' nombre=Claude tarea=')]) assert.throws(() => parseTasks(r, orch, text));
  r.agents[1].active = false;
  assert.throws(() => parseTasks(r, orch, cmd));
});

test('taskPrompt comparte prefijo estable y resumen pero no historial ni adjuntos', () => {
  const store = new Store(null), r = store.createRoom({}), agent = r.agents[1];
  r.summary = { text: 'Resumen autorizado' };
  store.push(r, { role: 'human', text: 'SECRETO_DEL_HISTORIAL', attachments: [{ id: 'x', name: 'ADJUNTO' }] });
  const task = parseTasks(r, r.agents[0], command('Codex', 'engines.mjs'))[0];
  const prompt = taskPrompt(r, agent, task), normal = buildPrompt(r, agent);
  assert.ok(prompt.startsWith(normal.split('\n\nHistorial (')[0]));
  assert.match(prompt, /Resumen autorizado/);
  assert.doesNotMatch(prompt, /SECRETO_DEL_HISTORIAL|ADJUNTO|Historial \(/);
  assert.match(prompt, /No hagas commits ni modifiques el índice/);
  assert.match(prompt, /máximo de 8 líneas/);
});

test('encargos disjuntos se solapan; rutas comunes, padres y un mismo agente se serializan', async () => {
  for (const [filesA, filesB, parallel] of [['a.mjs', 'b.mjs', true], ['test/', 'test/a.mjs', false], ['A.mjs', 'a.mjs', false], ['src//a', 'src/a', false], ['', 'b', false]]) {
    const store = new Store(null, { real: true }), r = store.createRoom({}), run = makeRun();
    const tasks = parseTasks(r, r.agents[0], command('Codex', filesA) + '\n' + command('Claude', filesB));
    const first = deferred(), both = deferred(), gate = deferred(); let running = 0, peak = 0, calls = 0;
    store.callCLI = async () => {
      calls++; running++; peak = Math.max(peak, running); first.resolve(); if (calls === 2) both.resolve();
      await gate.promise; running--;
      return { text: 'Hecho', usage: { input: 10, cached: 2, output: 3 } };
    };
    const work = store.runTasks(r, run, tasks);
    await first.promise;
    if (parallel) await both.promise;
    else { await new Promise(resolve => setImmediate(resolve)); assert.equal(calls, 1); }
    gate.resolve(); await work;
    assert.equal(peak, parallel ? 2 : 1);
    assert.equal(run.turns, 2);
    assert.equal(r.messages.filter(m => m.kind === 'task').length, 2);
    assert.equal(r.usage.total.input, 20);
    assert.equal(r.usage.total.output, 6);
    assert.ok(tasksOverlap(tasks[0], { ...tasks[1], agent: tasks[0].agent }));
  }
});

test('grupos reservan la cola global y nunca superan tres encargos simultáneos', async () => {
  const store = new Store(null, { real: true }), r = store.createRoom({}), run = makeRun();
  store.addAgent(r.id, { name: 'Extra', engine: 'codex' });
  store.addAgent(r.id, { name: 'Otro', engine: 'codex' });
  const tasks = parseTasks(r, r.agents[0], r.agents.slice(1).map((a, i) => command(a.name, `file${i}`)).join('\n'));
  const gate = deferred(), started = deferred(); let calls = 0, running = 0, peak = 0, released = false;
  store.callCLI = async () => { calls++; running++; peak = Math.max(peak, running); if (calls === 3) started.resolve(); await gate.promise; running--; return 'Hecho'; };
  const work = store.runTasks(r, run, tasks);
  const waiting = store.cliQueue.then(() => { released = true; });
  await started.promise;
  assert.equal(calls, 3); assert.equal(released, false);
  gate.resolve(); await work; await waiting;
  assert.equal(calls, 4); assert.equal(peak, 3);
});

test('dos agentes Claude con rutas distintas se ejecutan en serie por compartir perfil', async () => {
  const store = new Store(null, { real: true }), r = store.createRoom({}), run = makeRun();
  store.addAgent(r.id, { name: 'Extra', engine: 'claude' });
  const tasks = parseTasks(r, r.agents[0], command('Claude', 'a') + '\n' + command('Extra', 'b'));
  const started = deferred(), gate = deferred(); let calls = 0, running = 0, peak = 0;
  store.callCLI = async () => {
    calls++; running++; peak = Math.max(peak, running); started.resolve();
    await gate.promise; running--; return 'Hecho';
  };
  const work = store.runTasks(r, run, tasks);
  await started.promise;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  gate.resolve(); await work;
  assert.equal(calls, 2); assert.equal(peak, 1);
});

test('encargos excluyen Git de escritura y aprobaciones amplias, incluidas variantes -C', async () => {
  const store = new Store(null, { real: true }), r = store.createRoom({});
  r.workspace = process.cwd();
  const mutation = ['add', 'commit', 'stash', 'switch', 'merge', 'worktree', 'branch', 'tag', 'rm --cached', 'push', 'reset', 'clean', 'config --get']
    .map(subcommand => `Bash(git ${subcommand}:*)`);
  r.allow = ['Read', 'Bash', 'Bash(git:*)', 'Bash(node:*)', ...mutation, ...folderGitRules(mutation, [r.workspace])];
  const original = [...r.allow];
  r.log.push({ agentId: r.agents[2].id, status: 'approved', turnRules: ['Bash(git push:*)'] });
  store.callCLI = async (_, options) => {
    assert.equal(options.task, true);
    assert.deepEqual(options.allow, ['Read']);
    return 'Hecho';
  };
  await store.reply(r, r.agents[2], 'Encargo', new AbortController().signal, { task: true });
  assert.deepEqual(r.allow, original);
  assert.equal(r.log[0].rulesConsumedAt, undefined, 'el permiso temporal queda para el siguiente turno normal');
  // Comprueba también el adaptador directamente: no basta con filtrar reply().
  const args = claudeArgs({ tools: 'write', workspace: r.workspace, allow: original, task: true }, 'm.json');
  const { settings } = claudePermissionSettings(args, 'permissions.json');
  const { allow, deny } = settings.permissions;
  for (const rule of [...mutation, ...folderGitRules(mutation, [r.workspace])]) {
    assert.ok(!allow.includes(rule), rule);
    assert.ok(deny.includes(rule), rule);
  }
  for (const rule of ['Bash', 'Bash(git:*)', 'Bash(node:*)', 'Bash(git diff:*)']) assert.ok(!allow.includes(rule), rule);
  for (const rule of ['Read', 'Bash(node --test:*)', 'Bash(git status)', 'Bash(git diff --no-ext-diff --no-textconv)', 'Bash(git rev-parse --show-toplevel)']) assert.ok(allow.includes(rule), rule);
  assert.match(args[args.indexOf('--tools') + 1], /Edit,Write/);
});

test('aprobación junto a ENCARGAR se procesa antes de las de resultados sin perder el regreso', async () => {
  const store = new Store(null, { real: true }), r = store.createRoom({}), run = makeRun();
  Object.assign(run, { mode: 'discuss', queue: [r.agents[0].id], passes: 0 });
  const approvals = []; let finished = false;
  const longTask = 'x'.repeat(2000);
  store.callCLI = async agent => {
    if (agent.role === 'orchestrator') return command('Codex', 'a', longTask) + '\n[APROBAR: Permiso del orquestador]';
    finished = true; return '[APROBAR: Permiso del encargo]';
  };
  store.requestApproval = async (_, __, agent, request) => {
    assert.ok(finished); approvals.push([agent.name, request]); return 'wait';
  };
  await store.loop(r, run);
  assert.deepEqual(approvals, [['Orquestador', 'Permiso del orquestador'], ['Codex', 'Permiso del encargo']]);
  assert.equal(run.queue[0], r.agents[0].id);
  const header = r.messages.find(m => m.kind === 'task').text.split('\n')[0];
  assert.equal(header, 'Encargo: ' + longTask.slice(0, 120) + '…');
  assert.match(buildPrompt(r, r.agents[0]), /no admiten comillas dobles internas/);
});

test('detener aborta todos los encargos activos y no inicia los pendientes', async () => {
  const store = new Store(null, { real: true }), r = store.createRoom({}), run = makeRun();
  store.runs.set(r.id, run);
  const tasks = parseTasks(r, r.agents[0], command('Codex', 'a') + '\n' + command('Claude', 'b') + '\n' + command('Codex', 'c'));
  const started = deferred(); let calls = 0, aborted = 0;
  store.callCLI = async (_, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => { aborted++; reject(Error('Cancelado')); }, { once: true });
    if (++calls === 2) started.resolve();
  });
  const work = store.runTasks(r, run, tasks);
  await started.promise; store.stop(r.id); await work;
  assert.equal(aborted, 2); assert.equal(calls, 2);
  assert.equal(r.messages.length, 0);
  await store.cliQueue;
});

test('los resultados vuelven al orquestador sin ejecutar menciones ni directivas de miembros', async () => {
  const store = new Store(null, { real: true }), r = store.createRoom({}), run = makeRun();
  Object.assign(run, { mode: 'discuss', queue: [r.agents[0].id], passes: 0 });
  const order = []; let orchCalls = 0;
  store.callCLI = async agent => {
    order.push(agent.name);
    if (agent.role === 'orchestrator') return ++orchCalls === 1 ? command('Codex', 'a') + '\n' + command('Claude', 'b') : '[CONSENSO]';
    return '@Claude @Persona [CONSENSO]\n' + command('Claude', 'c');
  };
  await store.loop(r, run);
  assert.deepEqual(order, ['Orquestador', 'Codex', 'Claude', 'Orquestador']);
  assert.equal(run.turns, 4);
});

test('encargos conservan permisos y las aprobaciones se procesan en orden tras terminar todos', async () => {
  const store = new Store(null, { real: true }), r = store.createRoom({}), run = makeRun();
  r.workspace = process.cwd(); r.tools = 'read'; r.network = false; r.allow = ['Read'];
  Object.assign(run, { mode: 'discuss', queue: [r.agents[0].id], passes: 0 });
  const approvals = []; let finished = 0;
  store.callCLI = async (agent, options) => {
    if (agent.role === 'orchestrator') return command('Codex', 'a') + '\n' + command('Claude', 'b');
    assert.equal(options.tools, 'read'); assert.equal(options.network, false);
    assert.deepEqual(options.allow, ['Read']); assert.equal(options.workspace, process.cwd());
    assert.equal(options.images, undefined);
    finished++; return '[APROBAR: Borrar ' + agent.name + ']';
  };
  const original = store.requestApproval.bind(store);
  store.requestApproval = async (...args) => { assert.equal(finished, 2); approvals.push(args[2].name); return original(...args); };
  await store.loop(r, run);
  assert.deepEqual(approvals, ['Codex', 'Claude']);
  assert.equal(r.log.filter(e => e.status === 'pending' && e.task).length, 2);
  assert.equal(run.queue[0], r.agents[0].id);
  let queue;
  store.kick = (_, __, q) => { queue = q; };
  store.decideByPerson(r.id, r.log[0].id, { approve: false });
  assert.equal(queue[0], r.agents[0].id);
});
