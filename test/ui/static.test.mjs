import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { resolveStatic } from '../../static.mjs';
import { createApp } from '../../server.mjs';

test('estáticos: sirve módulos, estilos y fuentes con su tipo', () => {
  assert.deepEqual(resolveStatic('pub', '/'), { path: join('pub', 'index.html'), type: 'text/html; charset=utf-8' });
  assert.equal(resolveStatic('pub', '/core/format.js').type, 'text/javascript; charset=utf-8');
  assert.equal(resolveStatic('pub', '/styles/tokens.css').type, 'text/css; charset=utf-8');
  assert.equal(resolveStatic('pub', '/fonts/inter-400.woff2').type, 'font/woff2');
  assert.equal(resolveStatic('pub', '/favicon.svg').type, 'image/svg+xml');
});

test('estáticos: rechaza traversal, otras extensiones y rutas raras', () => {
  const bad = ['/../server.mjs', '/..%2fserver.js', '/core/../../x.js', '/server.mjs', '/data/rooms.json', '/index.html.bak', '//x.js', '/a.b/x.js', '/x.html', '/C:/x.js'];
  for (const path of bad) assert.equal(resolveStatic('pub', path), null, path);
});

test('servidor: entrega la interfaz nueva y responde 404 si falta el archivo', async t => {
  const port = 38917;
  const app = await createApp({ port, dataFile: null });
  await new Promise(done => app.listen(port, '127.0.0.1', done));
  t.after(() => app.close());
  const get = path => fetch(`http://127.0.0.1:${port}${path}`);
  const page = await get('/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /app\.js/);
  for (const path of ['/main.js', '/styles/tokens.css', '/fonts/inter-400.woff2', '/favicon.svg']) assert.equal((await get(path)).status, 200, path);
  assert.equal((await get('/no-existe.js')).status, 404);
});
