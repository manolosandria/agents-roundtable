import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { mkdtemp, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { Store } from '../orchestrator.mjs';

async function fixture(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-projects-'));
  const workspace = join(dir, 'workspace');
  const other = join(dir, 'other');
  await mkdir(workspace); await mkdir(other);
  const trial = http.createServer().listen(0, '127.0.0.1');
  await once(trial, 'listening');
  const port = trial.address().port;
  await new Promise(resolve => trial.close(resolve));
  const dataFile = join(dir, 'store.json');
  const app = await createApp({ port, dataFile, defaultWorkspace: other, ...options });
  app.listen(port, '127.0.0.1'); await once(app, 'listening');
  t.after(async () => {
    await app.store.flush();
    await new Promise(resolve => { app.close(resolve); app.closeAllConnections(); });
  });
  const origin = 'http://127.0.0.1:' + port;
  const call = async (method, path, body) => {
    const response = await fetch(origin + path, { method, headers: { origin, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  return { dir, workspace, other, dataFile, store: app.store, call };
}

test('API de proyectos: catálogo global, edición parcial y salas con copia independiente', async t => {
  const { call, workspace, other, store, dataFile } = await fixture(t);
  assert.deepEqual(await call('GET', '/api/projects'), { status: 200, body: [] });
  const created = await call('POST', '/api/projects', { name: '  Proyecto A  ', workspace: ' ' + workspace + ' ' });
  assert.equal(created.status, 200);
  const project = created.body;
  assert.equal(typeof project.id, 'string');
  assert.deepEqual(project, { id: project.id, name: 'Proyecto A', workspace });
  const result = await call('POST', '/api/rooms', { name: 'Sala del proyecto', projectId: project.id, team: 'auto', orchestrator: 'codex' });
  assert.equal(result.status, 200);
  const room = result.body;
  assert.equal(room.workspace, workspace);
  assert.equal(room.agents.length, 1);
  assert.equal(room.agents[0].engine, 'codex');
  assert.equal((await call('PATCH', '/api/projects/' + project.id, { name: 'Proyecto B' })).body.workspace, workspace);
  const edited = await call('PATCH', '/api/projects/' + project.id, { workspace: other });
  assert.deepEqual(edited, { status: 200, body: { id: project.id, name: 'Proyecto B', workspace: other } });
  assert.equal((await call('GET', '/api/rooms/' + room.id)).body.workspace, workspace);
  assert.equal((await call('POST', '/api/rooms', { projectId: project.id, preset: false })).body.workspace, other);
  assert.deepEqual((await call('GET', '/api/projects')).body, [edited.body]);
  for (const projectId of [undefined, '', '   ']) {
    const legacy = await call('POST', '/api/rooms', { projectId });
    assert.equal(legacy.status, 200);
    assert.equal(legacy.body.workspace, '');
    assert.equal(store.effective(store.room(legacy.body.id)).workspace, other);
  }
  await store.flush();
  const persisted = JSON.parse(await readFile(dataFile, 'utf8'));
  assert.deepEqual(persisted.projects, [edited.body]);
  assert.equal(persisted.rooms.find(r => r.id === room.id).workspace, workspace);
  const loaded = new Store(dataFile); await loaded.load();
  assert.deepEqual([...loaded.projects.values()], [edited.body]);
  assert.equal(loaded.room(room.id).workspace, workspace);
});

test('API rechaza proyectos inválidos y mantiene intactos catálogo y salas ante errores', async t => {
  const { call, workspace, dir, store, dataFile } = await fixture(t);
  const file = join(dir, 'regular.txt'); await writeFile(file, 'archivo temporal');
  const invalid = [
    {}, { name: '', workspace }, { name: '   ', workspace }, { name: null, workspace }, { name: 1, workspace },
    { name: 'A' }, { name: 'A', workspace: null }, { name: 'A', workspace: '' },
    { name: 'A', workspace: 'relative' }, { name: 'A', workspace: join(dir, 'missing') },
    { name: 'A', workspace: file }, { name: 'A', workspace: workspace + '&bad' },
    { name: 'A', workspace: workspace + '\n' + 'bad' }, { name: 'A', workspace: '/' + 'a'.repeat(401) },
  ];
  for (const body of invalid) assert.equal((await call('POST', '/api/projects', body)).status, 400, JSON.stringify(body));
  assert.equal(store.projects.size, 0);
  const project = (await call('POST', '/api/projects', { name: 'A', workspace })).body;
  for (const body of [{ name: ' ' }, { workspace: file }, { name: 'Cambio', workspace: 'relative' }, { name: null }, { workspace: null }]) {
    assert.equal((await call('PATCH', '/api/projects/' + project.id, body)).status, 400);
    assert.deepEqual((await call('GET', '/api/projects')).body, [project]);
  }
  assert.equal((await call('PATCH', '/api/projects/missing', { name: 'B', workspace })).status, 404);
  assert.equal((await call('DELETE', '/api/projects/' + project.id)).status, 404);
  let emitted = 0;
  store.emit = () => { emitted++; };
  for (const projectId of ['missing', 1, null, {}, []]) {
    assert.equal((await call('POST', '/api/rooms', { projectId })).status, projectId === 'missing' ? 404 : 400);
    assert.equal(store.rooms.size, 0);
  }
  await rename(workspace, join(dir, 'moved-workspace'));
  assert.equal((await call('POST', '/api/rooms', { projectId: project.id })).status, 400);
  assert.equal(store.rooms.size, 0);
  assert.equal(emitted, 0);
  await store.flush();
  assert.deepEqual(JSON.parse(await readFile(dataFile, 'utf8')).rooms, []);
});

test('Store carga datos antiguos sin catálogo y conserva las salas al volver a guardar', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-projects-legacy-'));
  const file = join(dir, 'legacy.json');
  const original = new Store(null).createRoom({ name: 'Antigua', preset: false });
  await writeFile(file, JSON.stringify({ rooms: [original] }));
  const store = new Store(file); await store.load();
  assert.equal(store.projects.size, 0);
  assert.deepEqual(store.room(original.id), original);
  const project = await store.createProject({ name: 'Nuevo', workspace: dir });
  await store.flush();
  const loaded = new Store(file); await loaded.load();
  assert.deepEqual(loaded.room(original.id), original);
  assert.deepEqual([...loaded.projects.values()], [project]);
});
