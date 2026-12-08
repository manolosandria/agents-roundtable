import { join } from 'node:path';

const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2', svg: 'image/svg+xml' };
// Los puntos solo se admiten antes de la extensión: así no existe forma de escribir «..».
const ASSET = /^\/((?:[\w-]+\/)*[\w-]+\.(js|css|woff2|svg))$/;

export function resolveStatic(publicDir, pathname) {
  if (pathname === '/') return { path: join(publicDir, 'index.html'), type: 'text/html; charset=utf-8' };
  const match = pathname.match(ASSET);
  return match ? { path: join(publicDir, match[1]), type: TYPES[match[2]] } : null;
}
