import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { claudeArgs, claudePermissionSettings, discoverGitFolders, READ_GIT, READ_GIT_HOOK, shellEnv, isHardDeniedRule } from '../engines.mjs';
import { Store, controlText, leadingRules } from '../orchestrator.mjs';

const section = (args, start, end) => args.slice(args.indexOf(start) + 1, args.indexOf(end));

test('Git descubre un nivel de repositorios en cada raíz y limita a veinte carpetas', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-git-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const workspace = join(dir, 'principal'), extra = join(dir, 'adicional');
  await mkdir(join(workspace, 'api', '.git'), { recursive: true });
  await mkdir(join(workspace, 'sin-git', 'anidado', '.git'), { recursive: true });
  await mkdir(join(extra, 'work tree'), { recursive: true });
  await writeFile(join(extra, 'work tree', '.git'), 'gitdir: otro');
  assert.deepEqual(discoverGitFolders(workspace, [extra]), [workspace, extra, join(workspace, 'api'), join(extra, 'work tree')]);
  const args = claudeArgs({ tools: 'write', workspace, extraFolders: [extra] }, 'm.json');
  const allowed = section(args, '--allowedTools', '--permission-mode');
  const denied = section(args, '--disallowedTools', '--strict-mcp-config');
  for (const folder of discoverGitFolders(workspace, [extra])) {
    assert.ok(allowed.includes(`Bash(git -C "${folder}" status:*)`));
    assert.ok(denied.includes(`Bash(git -C "${folder}" push:*)`));
    assert.ok(denied.includes(`Bash(git -C "${folder}" reset:*)`));
    assert.ok(denied.includes(`Bash(git -C "${folder}" clean:*)`));
  }
  for (let i = 0; i < 25; i++) await mkdir(join(extra, `repo-${i}`, '.git'), { recursive: true });
  assert.equal(discoverGitFolders(workspace, [extra]).length, 20);
});

test('solo lectura concede cuatro comandos exactos e ignora permisos de escritura', () => {
  const args = claudeArgs({ tools: 'read', workspace: 'C:\\proyecto', allow: ['Bash', 'Bash(git diff:*)', 'Write', 'Edit'] }, 'm.json');
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Grep,Glob,Bash');
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
  const allowed = section(args, '--allowedTools', '--permission-mode');
  assert.deepEqual(allowed.filter(rule => rule.startsWith('Bash(git ') && !rule.includes(' -C ')), READ_GIT);
  assert.ok(!allowed.includes('Bash'));
  assert.ok(!allowed.includes('Edit'));
  assert.ok(!allowed.includes('Write'));
  assert.ok(allowed.filter(rule => rule.startsWith('Bash(')).every(rule => !rule.includes('*')));
  for (const command of ['git diff --output=archivo', 'git log --output archivo', 'git show --textconv', 'git diff --ext-diff', 'git log -L1,2:archivo', 'git status > archivo', 'git status && node algo']) {
    assert.ok(!allowed.includes(`Bash(${command})`), command);
  }
  const env = shellEnv(null, 'read');
  assert.equal(env.GIT_OPTIONAL_LOCKS, '0');
  assert.equal(env.GIT_PAGER, 'cat');
  assert.equal(env.GIT_CONFIG_KEY_0, 'core.fsmonitor');
  assert.equal(env.GIT_CONFIG_VALUE_0, 'false');
});

test('solo lectura conserva aprobaciones web sin ampliar Bash ni habilitar escritura', () => {
  const args = claudeArgs({ tools: 'read', allow: ['WebFetch', 'WebSearch', 'Read(./docs/**)', 'Bash(rm:*)', 'Write', 'Edit', 'NotebookEdit'] }, 'm.json');
  const { settings } = claudePermissionSettings(args, 'permissions.json');
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Grep,Glob,Bash,WebFetch,WebSearch');
  for (const rule of ['WebFetch', 'WebSearch', 'Read(./docs/**)']) {
    assert.ok(settings.permissions.allow.includes(rule));
    assert.ok(!settings.permissions.deny.includes(rule));
  }
  assert.deepEqual(settings.permissions.allow.filter(rule => rule.startsWith('Bash')), READ_GIT);
  assert.ok(settings.permissions.deny.includes('Bash(rm:*)'));
  for (const rule of ['Write', 'Edit', 'NotebookEdit']) assert.ok(!settings.permissions.allow.includes(rule));
  assert.ok(settings.hooks.PreToolUse.some(hook => hook.matcher === 'Bash'));
  const unapproved = claudePermissionSettings(claudeArgs({ tools: 'read' }, 'm.json'), 'permissions.json');
  for (const rule of ['WebFetch', 'WebSearch']) {
    assert.ok(unapproved.settings.permissions.deny.includes(rule));
    assert.ok(!unapproved.settings.permissions.allow.includes(rule));
  }
});

test('aprobación web en solo lectura se consume en el siguiente turno del solicitante', async () => {
  const store = new Store(null, { real: true, defaultWorkspace: process.cwd() }), room = store.createRoom({});
  room.tools = 'read';
  const agent = room.agents.find(a => a.engine === 'claude');
  const entry = store.addLog(room, { request: 'WebFetch para consultar documentación', agentId: agent.id, status: 'pending' });
  store.decide(room, entry, true, 'Persona');
  const calls = [];
  store.callCLI = async (agent, options) => {
    calls.push(claudePermissionSettings(claudeArgs(options, 'm.json'), 'permissions.json').settings.permissions);
    return '[PASO]';
  };
  await store.reply(room, agent, 'turno', new AbortController().signal);
  await store.reply(room, agent, 'turno', new AbortController().signal);
  assert.ok(calls[0].allow.includes('WebFetch'));
  assert.ok(!calls[0].deny.includes('WebFetch'));
  assert.ok(!calls[1].allow.includes('WebFetch'));
  assert.ok(calls[1].deny.includes('WebFetch'));
  assert.ok(!room.allow.includes('WebFetch'));
});

test('los permisos largos viajan en settings sin alterar reglas, rutas ni modo', () => {
  for (const tools of ['none', 'read', 'write']) {
    const original = claudeArgs({ tools, workspace: 'C:\\proyectos\\carpeta con espacios', extraFolders: ['D:\\extra'] }, 'm.json');
    const { args, settings } = claudePermissionSettings(original, 'C:\\temp\\permissions.json');
    assert.deepEqual(JSON.parse(JSON.stringify(settings)).permissions.deny, section(original, '--disallowedTools', '--strict-mcp-config'));
    if (tools !== 'none') {
      assert.deepEqual(settings.permissions.allow, section(original, '--allowedTools', '--permission-mode'));
      assert.equal(args[args.indexOf('--permission-mode') + 1], original[original.indexOf('--permission-mode') + 1]);
    }
    assert.ok(!args.includes('--allowedTools'));
    assert.ok(!args.includes('--disallowedTools'));
    assert.equal(args.at(-2), '--settings');
    assert.ok(args.join(' ').length < 2000);
    assert.ok(args.includes('--strict-mcp-config'));
    assert.equal(!!settings.hooks, tools === 'read');
  }
});

test('el hook de solo lectura bloquea opciones de escritura y shell antes de Bash', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-read-hook-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'read-git-hook.cjs');
  const original = claudeArgs({ tools: 'read', workspace: 'C:\\proyecto con espacios' }, 'm.json');
  const { settings } = claudePermissionSettings(original, join(dir, 'permissions.json'));
  await writeFile(file, READ_GIT_HOOK);
  await writeFile(join(dir, 'permissions.json'), JSON.stringify(settings));
  const run = command => execFileSync(process.execPath, [file], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), stdio: ['pipe', 'pipe', 'pipe'] });
  for (const rule of settings.permissions.allow.filter(rule => rule.startsWith('Bash('))) run(rule.slice(5, -1));
  for (const command of ['git diff --output=archivo', 'git log --output archivo', 'git show --ext-diff', 'git status > archivo', 'git status && node algo', 'git status; touch archivo', 'git status\ntouch archivo', 'git -C "C:\\otro" status', 'node script.js', 'git status $(touch archivo)']) {
    assert.throws(() => run(command), error => error.status === 2, command);
  }
  assert.throws(() => execFileSync(process.execPath, [file], { input: '{}', stdio: ['pipe', 'pipe', 'pipe'] }), error => error.status === 2);
});

test('git status de lectura no refresca índice ni ejecuta fsmonitor configurado', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-git-read-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, env: shellEnv(null, 'read'), stdio: 'pipe' });
  git('init');
  await writeFile(join(dir, 'file.txt'), 'contenido');
  git('add', 'file.txt');
  git('config', 'core.fsmonitor', 'touch monitor-executed');
  const index = await stat(join(dir, '.git', 'index'));
  git('status');
  assert.equal((await stat(join(dir, '.git', 'index'))).mtimeMs, index.mtimeMs);
  await assert.rejects(stat(join(dir, 'monitor-executed')), { code: 'ENOENT' });
  git('-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.invalid', 'commit', '-m', 'fixture');
  await writeFile(join(dir, 'file.txt'), 'contenido cambiado');
  await writeFile(join(dir, '.gitattributes'), 'file.txt diff=custom\n');
  git('config', 'diff.external', 'touch external-executed');
  git('config', 'diff.custom.textconv', 'touch textconv-executed');
  for (const rule of READ_GIT) {
    const command = rule.slice('Bash(git '.length, -1).split(' ');
    git(...command);
  }
  await assert.rejects(stat(join(dir, 'external-executed')), { code: 'ENOENT' });
  await assert.rejects(stat(join(dir, 'textconv-executed')), { code: 'ENOENT' });
});

test('Claude recibe aviso también cuando su aprobación no menciona ninguna regla', async () => {
  const store = new Store(null), room = store.createRoom({});
  const agent = room.agents.find(a => a.engine === 'claude');
  const run = { queue: [], controller: new AbortController(), repeats: 0 };
  await store.requestApproval(room, run, agent, 'borrar el archivo temporal');
  assert.ok(room.messages.some(message => message.text.startsWith('Aprobarla no dará permiso de comandos;')));
});

test('una aprobación sensible solo habilita el siguiente turno del solicitante, incluso si falla', async () => {
  for (const fail of [false, true]) {
    const store = new Store(null, { real: true, defaultWorkspace: process.cwd() }), room = store.createRoom({});
    const agent = room.agents.find(a => a.engine === 'claude'), other = room.agents.find(a => a.id !== agent.id);
    const request = 'Bash(rm:*) para borrar temporal';
    const entry = store.addLog(room, { request, agentId: agent.id, status: 'pending' });
    store.decide(room, entry, true, 'Persona');
    assert.ok(!room.allow.includes('Bash(rm:*)'));
    const calls = [];
    store.callCLI = async (agent, options) => { calls.push(options.allow); if (fail) throw Error('fallo'); return '[PASO]'; };
    const reply = target => store.reply(room, target, 'turno', new AbortController().signal).catch(() => {});
    await reply(other);
    assert.ok(!calls[0].includes('Bash(rm:*)'));
    await reply(agent);
    assert.ok(calls[1].includes('Bash(rm:*)'));
    assert.ok(entry.rulesConsumedAt);
    await reply(agent);
    assert.ok(!calls[2].includes('Bash(rm:*)'));
    const run = { queue: [], controller: new AbortController(), repeats: 0 };
    await store.requestApproval(room, run, agent, request);
    assert.equal(room.log.at(-1).status, 'pending', 'la aprobación consumida no se reutiliza');
  }
});

test('las reglas git -C entre comillas se conservan y también son temporales', () => {
  const request = 'Bash(git -C "C:/proyectos/mi galeria" push:*) para publicar';
  assert.equal(controlText(`[APROBAR: ${request}]`), `[APROBAR: ${request}]`);
  assert.ok(!controlText(`"[APROBAR: ${request}]"`).includes('[APROBAR:'));
  assert.deepEqual(leadingRules(request), ['Bash(git -C "C:/proyectos/mi galeria" push:*)']);
  assert.ok(isHardDeniedRule(leadingRules(request)[0]));
  const store = new Store(null), room = store.createRoom({});
  const entry = { request, agentId: room.agents[1].id };
  store.decide(room, entry, true, 'Persona');
  assert.deepEqual(entry.turnRules, leadingRules(request));
  assert.deepEqual(room.allow, []);
});

test('al recargar se conservan permisos normales y se retiran bloqueos aprobados de forma permanente', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-permissions-load-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new Store(null), room = store.createRoom({});
  room.allow = ['Bash(rm:*)', 'Bash(npm run build:*)', 'Bash(git -C "C:/galeria/api" push:*)'];
  const file = join(dir, 'rooms.json');
  await writeFile(file, JSON.stringify({ rooms: [room] }));
  const loaded = new Store(file);
  await loaded.load();
  assert.deepEqual(loaded.room(room.id).allow, ['Bash(npm run build:*)']);
});
