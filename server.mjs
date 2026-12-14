import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { openSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { Store, MAX_VIDEO_UPLOAD } from './orchestrator.mjs';
import { LimitsStore } from './limits.mjs';
import { codexDefaults, ENGINES, EFFORTS, TOOL_LEVELS, SAFE_BASH, HARD_DENY } from './engines.mjs';
export { parseReply } from './engines.mjs';

const LIMIT = 64000;
const UPLOAD_LIMIT = Math.ceil(MAX_VIDEO_UPLOAD * 4 / 3) + 4096;   // vídeo en base64 + JSON; addUpload valida según MIME
const ROOT = fileURLToPath(new URL('.', import.meta.url));
const files = new Map([['/', ['index.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']], ['/theme.js', ['theme.js', 'text/javascript']],['/style.css', ['style.css', 'text/css']]]);
const fail = (status, message) => Object.assign(new Error(message), { status });

// Notificación nativa de Windows. Título y cuerpo viajan por variables de entorno, nunca dentro del script.
const TOAST = `$ErrorActionPreference='Stop'
[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]>$null
$x=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$t=$x.GetElementsByTagName('text');$t.Item(0).AppendChild($x.CreateTextNode($env:MESA_TITLE))>$null;$t.Item(1).AppendChild($x.CreateTextNode($env:MESA_BODY))>$null
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($x))`;
export function windowsToast(title, body) {
  if (process.platform !== 'win32') return;
  const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', TOAST],
    { windowsHide: true, stdio: 'ignore', env: { ...process.env, MESA_TITLE: String(title).slice(0, 120), MESA_BODY: String(body).slice(0, 240) } });
  p.on('error', () => {}); p.unref();
}

async function readJSON(req, limit = LIMIT) {
  if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') throw fail(415, 'Usa application/json.');
  if (Number(req.headers['content-length']) > limit) throw fail(413, 'Solicitud demasiado grande.');
  const chunks = []; let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) { req.resume(); throw fail(413, 'Solicitud demasiado grande.'); }
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw fail(400, 'JSON inválido.'); }
}

export async function createApp({ real = false, port = 3871, dataFile = null, notify = null, profilesDir = join(ROOT, 'data', 'profiles'), defaultWorkspace = '', uploadsDir = join(ROOT, 'data', 'uploads'), archiveDir = join(ROOT, 'data', 'archive'), restart = null, limitsFile = real ? join(ROOT, 'data', 'limits.json') : null, limitsDebugFile = real ? join(ROOT, 'data', 'limits-debug.jsonl') : null } = {}) {
  const host = '127.0.0.1:' + port, origin = 'http://' + host;
  const codex = real ? await codexDefaults() : { model: '', effort: '' };
  const store = new Store(dataFile, { real, codex, notify: notify ?? (real ? windowsToast : () => {}), profilesDir, defaultWorkspace, uploadsDir, archiveDir });
  await store.load();
  const limits = new LimitsStore(limitsFile, limitsDebugFile, event => {
    for (const fn of store.listeners.get('*') || []) fn(event);
  });
  await limits.load();
  store.onLimits = (engine, value) => limits.update(engine, value);
  store.onEventShape = shape => limits.debug(shape);
  const routes = [
    ['GET', /^\/api\/health$/, () => ({ ok: true, pid: process.pid })],
    ['POST', /^\/api\/restart$/, () => {
      if (!restart) throw fail(501, 'Reinicio no disponible en este modo de arranque.');
      const busy = [...store.rooms.values()].filter(r => store.runs.has(r.id) || store.maintenance.has(r.id)).map(r => r.name);
      if (busy.length) throw fail(409, 'Hay un turno en curso en: ' + busy.join(', ') + '. Deténlo o espera a que termine antes de reiniciar.');
      return { status: 202, body: { ok: true, log: restart.log } };
    }],
    ['GET', /^\/api\/usage$/, () => store.usageOverview()],
    ['GET', /^\/api\/projects$/, () => [...store.projects.values()]],
    ['POST', /^\/api\/projects$/, (_, b) => store.createProject(b)],
    ['PATCH', /^\/api\/projects\/([\w-]+)$/, ([id], b) => store.updateProject(id, b)],
    ['GET', /^\/api\/rooms\/([\w-]+)\/rules$/, ([id]) => store.rules(store.room(id))],
    ['PATCH', /^\/api\/rooms\/([\w-]+)\/rules$/, ([id], b) => store.updateRules(id, b)],
    ['DELETE', /^\/api\/rooms\/([\w-]+)\/rules\/denied-legacy$/, ([id]) => store.removeLegacyDeniedRules(id)],
    ['GET', /^\/api\/rooms\/([\w-]+)\/history$/, ([id], _, query) => store.roomHistory(id, query)],
    ['GET', /^\/api\/limits$/, () => limits.value],
    ['GET', /^\/api\/config$/, () => ({ real, codex, engines: ENGINES, efforts: EFFORTS, tools: TOOL_LEVELS, safeBash: SAFE_BASH, hardDeny: HARD_DENY, platform: process.platform })],
    ['GET', /^\/api\/rooms$/, () => [...store.rooms.values()].sort((a, b) => b.updatedAt - a.updatedAt).map(r => store.summary(r))],
    ['POST', /^\/api\/rooms$/, async (_, b) => {
      for (const key of ['name', 'orchestrator', 'team']) {
        if (key in b && typeof b[key] !== 'string') throw fail(400, key === 'orchestrator' ? 'Motor de orquestador invalido.' : 'Tipo inválido para ' + key + '.');
      }
      if ('preset' in b && typeof b.preset !== 'boolean') throw fail(400, 'preset debe ser true o false.');
      return store.view(await store.createRoomFromProject({ name: b.name, preset: b.preset, orchestrator: b.orchestrator, team: b.team, projectId: b.projectId }));
    }],
    ['GET', /^\/api\/rooms\/([\w-]+)$/, ([id]) => store.view(store.room(id))],
    ['PATCH', /^\/api\/rooms\/([\w-]+)$/, async ([id], b) => store.view(await store.updateRoom(id, b))],
    ['DELETE', /^\/api\/rooms\/([\w-]+)$/, ([id]) => (store.deleteRoom(id), { ok: true })],
    ['POST', /^\/api\/rooms\/([\w-]+)\/agents$/, ([id], b) => store.addAgent(id, b)],
    ['PATCH', /^\/api\/rooms\/([\w-]+)\/agents\/([\w-]+)$/, ([id, aid], b) => store.updateAgent(id, aid, b)],
    ['DELETE', /^\/api\/rooms\/([\w-]+)\/agents\/([\w-]+)$/, ([id, aid]) => (store.removeAgent(id, aid), { ok: true })],
    ['POST', /^\/api\/rooms\/([\w-]+)\/messages$/, ([id], b) => store.post(id, b)],
    ['POST', /^\/api\/rooms\/([\w-]+)\/compact$/, ([id]) => store.compact(id)],
    ['POST', /^\/api\/rooms\/([\w-]+)\/reset$/, ([id], b) => store.reset(id, b)],
    ['POST', /^\/api\/rooms\/([\w-]+)\/attachments$/, ([id], b) => store.addUpload(id, b)],
    ['POST', /^\/api\/rooms\/([\w-]+)\/stop$/, ([id]) => (store.stop(id), { ok: true })],
    ['POST', /^\/api\/rooms\/([\w-]+)\/approvals\/([\w-]+)$/, ([id, aid], b) => store.decideByPerson(id, aid, b)],
  ];
  const server = http.createServer({ requestTimeout: 0, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const send = (status, data) => { if (res.destroyed || res.writableEnded) return; res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data)); };
    if (req.headers.host !== host) return send(403, { error: 'Host no permitido.' });
    const url = new URL(req.url, origin);
    if (req.method === 'GET' && files.has(url.pathname)) {
      try { const [name, mime] = files.get(url.pathname); res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' }).end(await readFile(join(ROOT, 'public', name))); }
      catch { send(500, { error: 'No se pudo abrir la interfaz.' }); }
      return;
    }
    // Eventos en vivo por sala ("*" = todas, para la lista de salas y notificaciones globales)
    const ev = req.method === 'GET' && url.pathname.match(/^\/api\/rooms\/([\w*-]+)\/events$/);
    if (ev) {
      if (ev[1] !== '*') { try { store.room(ev[1]); } catch (e) { return send(404, { error: e.message }); } }
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      const off = store.subscribe(ev[1], e => res.write('data: ' + JSON.stringify(e) + '\n\n'));
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => { off(); clearInterval(ping); });
      return;
    }
    // Adjuntos: binario con su tipo; lo que no es imagen se descarga en vez de abrirse.
    const att = req.method === 'GET' && url.pathname.match(/^\/api\/rooms\/([\w-]+)\/attachments\/([\w-]+)$/);
    if (att) {
      try {
        const u = store.upload(att[1], att[2]), image = /^image\/(png|jpeg|gif|webp|bmp)$/.test(u.type);
        const body = await readFile(u.path);
        res.writeHead(200, { 'Content-Type': image ? u.type : 'application/octet-stream', 'Content-Length': body.length,
          'Content-Disposition': (image ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(u.name) }).end(body);
      } catch (e) { send(e.status || 404, { error: e.status ? e.message : 'Adjunto no disponible.' }); }
      return;
    }
    if (req.method !== 'GET' && req.headers.origin !== origin) return send(403, { error: 'Origen no permitido.' });
    for (const [method, re, fn] of routes) {
      const m = url.pathname.match(re);
      if (!m || method !== req.method) continue;
      try {
        const body = method === 'GET' || method === 'DELETE' ? {} : await readJSON(req, /\/attachments$/.test(url.pathname) ? UPLOAD_LIMIT : LIMIT);
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail(400, 'Cuerpo inválido.');
        const out = await fn(m.slice(1), body, url.searchParams);
        if (url.pathname === '/api/restart') { res.once('finish', () => restart.run()); return send(out.status, out.body); }
        return send(200, out);
      } catch (e) { return send(e.status || 500, { error: e.status ? e.message : 'Error interno.' }); }
    }
    send(404, { error: 'No encontrado.' });
  });
  server.store = store;
  server.limits = limits;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.some(x => x !== '--real' && !/^--port=\d{2,5}$/.test(x))) { console.error('Uso: node server.mjs [--real] [--port=3871]'); process.exit(2); }
  const port = Number(args.find(x => x.startsWith('--port='))?.slice(7) || 3871), real = args.includes('--real');
  const logFile = join(ROOT, 'data', 'server.log');
  let app;
  // Reinicio: tras enviar el 202 cierra el listener, guarda y lanza una copia desacoplada que escribe en data/server.log.
  const restart = { log: logFile, run: async () => {
    app.close(); app.closeAllConnections?.();
    try { await app.store.flush(); await app.limits.flush(); } catch (e) { console.error('Error al guardar antes de reiniciar:', e.message); }
    mkdirSync(join(ROOT, 'data'), { recursive: true });
    const fd = openSync(logFile, 'a');
    const child = spawn(process.execPath, process.argv.slice(1), { cwd: process.cwd(), detached: true, windowsHide: true, stdio: ['ignore', fd, fd], env: process.env });
    child.unref();
    console.log('Reiniciando: el nuevo proceso (pid ' + child.pid + ') escribe en ' + logFile);
    process.exit(0);
  } };
  app = await createApp({ real, port, restart, dataFile: join(ROOT, 'data', real ? 'rooms.json' : 'rooms-demo.json'),
    // Raíz del proyecto relativa a este archivo: sigue funcionando si se mueve la carpeta. MESA_WORKSPACE la sustituye.
    defaultWorkspace: resolve(process.env.MESA_WORKSPACE || ROOT) });
  if (!app.store.rooms.size) app.store.createRoom({ name: 'General' });
  // Tras un reinicio el proceso anterior puede tardar en soltar el puerto: hasta 10 reintentos cada 300 ms.
  let tries = 0;
  app.on('error', e => {
    if (e.code === 'EADDRINUSE' && tries++ < 10) { setTimeout(() => app.listen(port, '127.0.0.1'), 300); return; }
    console.error('No se pudo abrir el servidor:', e.code); process.exit(1);
  });
  app.on('listening', () => console.log(new Date().toISOString() + ' · Mesa de Agentes · ' + (real ? 'MODO REAL' : 'DEMO') + ' · http://127.0.0.1:' + port + (real && app.store.codex.model ? ' · Codex: ' + app.store.codex.model : '')));
  app.listen(port, '127.0.0.1');
  const bye = async () => { await app.store.flush(); await app.limits.flush(); process.exit(0); };
  process.on('SIGINT', bye); process.on('SIGTERM', bye);
}
