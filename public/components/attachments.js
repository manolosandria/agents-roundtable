const MAX_FILE = 10 * 1024 * 1024;
const UPLOAD_MS = 60000;

const fileName = file => file.name || 'captura.' + ((file.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, ''));
const failureText = error => (error.name === 'AbortError' ? 'tardó demasiado (¿muchas pestañas de la Mesa abiertas?)' : error.message);

function chip(dom, item, remove) {
  const button = dom.button('✕', () => remove(item), { className: 'ghost', 'aria-label': 'Quitar ' + item.name });
  const image = item.preview ? dom.h('img', { src: item.preview, alt: '' }) : null;
  const label = dom.h('span', {}, (item.id ? '' : 'Subiendo… ') + item.name);
  return dom.h('div', { className: 'att', title: item.name }, image, label, button);
}

async function uploadItem({ upload, encode, timeout }, file, item, roomId) {
  const limit = timeout(UPLOAD_MS);
  try {
    const saved = await upload(roomId, { name: item.name, type: item.type, data: await encode(file) }, limit.signal);
    item.id = saved.id;
  } finally { limit.done(); }
}

const newItem = (file, preview) => ({
  name: fileName(file), type: file.type || 'application/octet-stream', preview: file.type.startsWith('image/') ? preview(file) : null,
});

function createTray(dom) {
  const root = dom.h('div', { className: 'attach-list' });
  let items = [];
  const draw = () => root.replaceChildren(...items.map(item => chip(dom, item, remove)));
  function remove(item) { items = items.filter(other => other !== item); draw(); }
  return {
    root, draw, remove,
    items: () => items,
    add(item) { items.push(item); draw(); },
    clear() { items = []; draw(); },
  };
}

async function addOne(deps, tray, file, roomId) {
  if (file.size > MAX_FILE) return deps.status(`«${fileName(file)}» pesa más de 10 MB y no se adjuntó.`);
  const item = newItem(file, deps.preview);
  tray.add(item);
  try { await uploadItem(deps, file, item, roomId); }
  catch (error) {
    tray.remove(item);
    deps.status(`No se subió «${item.name}»: ${failureText(error)}`);
  }
  tray.draw();
}

export function createAttachments(dom, deps) {
  const tray = createTray(dom);
  let roomId = null;

  async function add(files) {
    const target = roomId;
    for (const file of files) {
      if (!target || target !== roomId) return;
      await addOne(deps, tray, file, target);
    }
  }

  return {
    root: tray.root, add, clear: tray.clear,
    ids: () => tray.items().filter(item => item.id).map(item => item.id),
    busy: () => tray.items().some(item => !item.id),
    setRoom(id) { if (id !== roomId) { roomId = id; tray.clear(); } },
  };
}
