import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, open, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, MAX_UPLOAD, MAX_VIDEO_UPLOAD, buildPrompt, parseTasks } from '../orchestrator.mjs';

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'mesa-attachments-'));
  const workspace = join(dir, 'work'), extra = join(dir, 'extra');
  await mkdir(workspace); await mkdir(extra);
  const store = new Store(null, { real: true, defaultWorkspace: workspace, uploadsDir: join(dir, 'uploads') });
  const room = store.createRoom({}); room.extraFolders = [extra];
  const agent = room.agents[1];
  const attach = text => store.pushAgent(room, agent, { role: 'agent', name: agent.name, text });
  return { dir, workspace, extra, store, room, agent, attach };
}

test('ADJUNTAR copia rutas relativas y absolutas de workspace y extraFolders con autor y mensaje', async () => {
  const { workspace, extra, store, room, agent, attach } = await fixture();
  await writeFile(join(workspace, 'dibujo.svg'), '<svg/>');
  await writeFile(join(extra, 'nota.md'), 'contenido');
  const msg = await attach(`[ADJUNTAR ruta='dibujo.svg']\n[ADJUNTAR ruta="${join(extra, 'nota.md')}"]`);
  assert.equal(msg.attachments.length, 2);
  assert.deepEqual(msg.attachments.map(a => a.type), ['image/svg+xml', 'text/markdown']);
  for (const att of msg.attachments) {
    const upload = store.upload(room.id, att.id);
    assert.equal(upload.by, agent.name); assert.equal(upload.msgId, msg.id);
    assert.equal(await readFile(upload.path, 'utf8'), att.type === 'image/svg+xml' ? '<svg/>' : 'contenido');
  }
  assert.match(buildPrompt(store.effective(room), agent), /ADJUNTAR/);
  const upload = await store.addUpload(room.id, { name: 'humano.txt', data: Buffer.from('hola').toString('base64') });
  assert.equal(store.upload(room.id, upload.id).by, 'human');
  const human = store.post(room.id, { text: 'nota', mode: 'note', attachments: [upload.id] });
  assert.equal(store.upload(room.id, upload.id).msgId, human.id);
});

test('ADJUNTAR rechaza ../, rutas absolutas externas, symlinks externos y sintaxis inválida sin perder la respuesta', async () => {
  const { dir, workspace, store, room, attach } = await fixture();
  await writeFile(join(dir, 'secreto.txt'), 'fuera');
  await writeFile(join(workspace, 'valido.txt'), 'dentro');
  await symlink(dir, join(workspace, 'escape'), 'junction');
  const msg = await attach(`[ADJUNTAR ruta='../secreto.txt']\n[ADJUNTAR ruta="${join(dir, 'secreto.txt')}"]\n[ADJUNTAR ruta='escape/secreto.txt']\n[ADJUNTAR ruta=mal]\n[ADJUNTAR ruta='valido.txt']`);
  assert.equal(msg.attachments.length, 1);
  assert.equal(room.uploads.length, 1);
  assert.equal(room.messages.filter(m => m.role === 'system').length, 4);
  assert.match(room.messages.filter(m => m.role === 'system')[2].text, /symlink/);
  assert.equal(store.upload(room.id, msg.attachments[0].id).name, 'valido.txt');
});

test('ADJUNTAR limita a 10 MB generales y 50 MB vídeo, incluidos archivos que exceden el límite', async () => {
  const { workspace, room, attach } = await fixture();
  for (const [name, size] of [['grande.txt', MAX_UPLOAD + 1], ['aceptado.mp4', MAX_UPLOAD + 1], ['grande.webm', MAX_VIDEO_UPLOAD + 1]]) {
    const handle = await open(join(workspace, name), 'w');
    try { await handle.truncate(size); } finally { await handle.close(); }
  }
  const msg = await attach("[ADJUNTAR ruta='grande.txt']\n[ADJUNTAR ruta='aceptado.mp4']\n[ADJUNTAR ruta='grande.webm']");
  assert.equal(msg.attachments.length, 1);
  assert.equal(msg.attachments[0].type, 'video/mp4');
  assert.equal(msg.attachments[0].size, MAX_UPLOAD + 1);
  assert.deepEqual(room.messages.filter(m => m.role === 'system').map(m => m.text), [
    'ADJUNTAR rechazado: El archivo pasa de 10 MB.', 'ADJUNTAR rechazado: El archivo pasa de 50 MB.'
  ]);
});

test('ADJUNTAR procesa como máximo cinco directivas por respuesta', async () => {
  const { workspace, room, attach } = await fixture();
  await writeFile(join(workspace, 'nota.txt'), 'hola');
  const msg = await attach(Array(7).fill("[ADJUNTAR ruta='nota.txt']").join('\n'));
  assert.equal(msg.attachments.length, 5);
  assert.equal(room.uploads.length, 5);
  assert.equal(room.messages.filter(m => m.role === 'system').length, 2);
  assert.match(room.messages.at(-1).text, /Máximo 5/);
});

test('ADJUNTAR funciona en turnos normales y encargos sin procesar el texto de la tarea', async () => {
  const { workspace, store, room, agent } = await fixture();
  await writeFile(join(workspace, 'nota.txt'), 'hola');
  store.callCLI = async () => "Listo [ADJUNTAR ruta='nota.txt']";
  const run = { controller: new AbortController(), turns: 0, spoke: new Set(), queue: [agent.id], repeats: 0, passes: 0, mode: 'once' };
  store.post(room.id, { text: 'Prepara el archivo', mode: 'note' });
  await store.loop(room, run);
  assert.equal(room.messages.findLast(m => m.role === 'agent').attachments.length, 1);
  const tasks = parseTasks(room, room.agents[0], `[ENCARGAR nombre=${agent.name} archivos="a" tarea="[ADJUNTAR ruta='ausente.txt']"]`);
  await store.runTasks(room, { ...run, turns: 0, spoke: new Set() }, tasks);
  const taskMsg = room.messages.findLast(m => m.kind === 'task');
  assert.equal(taskMsg.attachments.length, 1);
  assert.equal(store.upload(room.id, taskMsg.attachments[0].id).msgId, taskMsg.id);
  assert.equal(room.messages.filter(m => m.role === 'system' && /ADJUNTAR rechazado/.test(m.text)).length, 0);
});
