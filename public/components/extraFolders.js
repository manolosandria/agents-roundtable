// Carpetas adicionales: se guardan al momento y el error del servidor aparece junto al campo.
const MAX_FOLDERS = 5;
const OK_MS = 3000;

// El servidor normaliza rutas, así que se compara la cantidad; uno viejo respondería OK sin lista.
const saved = (reply, folders) => Array.isArray(reply.extraFolders) && reply.extraFolders.length === folders.length;

const createParts = dom => ({
  list: dom.h('ul', { className: 'extra-list' }),
  input: dom.h('input', { placeholder: 'C:\\ruta\\a\\otra\\carpeta', 'aria-label': 'Nueva carpeta adicional' }),
  error: dom.h('p', { className: 'warn', role: 'alert' }),
  ok: dom.h('p', { className: 'caption', role: 'status' }),
});

function item(dom, path, disabled, remove) {
  const button = dom.button('✕', () => remove(path), { className: 'ghost', 'aria-label': 'Quitar ' + path, disabled });
  return dom.h('li', {}, dom.h('code', { title: path }, path), button);
}

function createSaver(parts, { save, later }, room, redraw) {
  return async function store(folders, message) {
    parts.error.textContent = parts.ok.textContent = '';
    try {
      const reply = await save(folders);
      if (!saved(reply, folders)) { parts.error.textContent = 'El servidor no guardó la carpeta. Reinicia la app.'; return; }
      room().extraFolders = reply.extraFolders;
      parts.input.value = '';
      redraw();
      parts.ok.textContent = message;
      later(() => { parts.ok.textContent = ''; }, OK_MS);
    } catch (failure) { parts.error.textContent = failure.message; }
  };
}

function layout(dom, parts, add) {
  return dom.h('div', { className: 'stack' }, dom.h('span', {}, `Carpetas adicionales (máx. ${MAX_FOLDERS})`), parts.list,
    dom.h('div', { className: 'row' }, parts.input, add), parts.error, parts.ok,
    dom.h('p', { className: 'caption' }, 'Los agentes pueden leer y editar aquí con el mismo nivel de herramientas. No cambian con la sala en marcha.'));
}

function bindInput(parts, addFolder) {
  parts.input.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    addFolder();
  });
  parts.input.addEventListener('input', () => { parts.error.textContent = ''; });
}

export function createExtraFolders(dom, deps) {
  const parts = createParts(dom);
  let room = null;
  const folders = () => room.extraFolders || [];
  const store = createSaver(parts, deps, () => room, () => draw());
  const remove = path => store(folders().filter(p => p !== path), '✓ Carpeta quitada');
  const addFolder = () => (parts.input.value.trim() ? store([...folders(), parts.input.value.trim()], '✓ Carpeta añadida') : parts.input.focus());
  const add = dom.button('Añadir', addFolder);

  function draw() {
    const rows = folders().map(path => item(dom, path, !!room.running, remove));
    parts.list.replaceChildren(...(rows.length ? rows : [dom.h('li', { className: 'caption' }, 'Ninguna carpeta adicional.')]));
    parts.input.disabled = add.disabled = !!room.running || rows.length >= MAX_FOLDERS;
  }

  bindInput(parts, addFolder);
  return { root: layout(dom, parts, add), update(next) { room = next; draw(); } };
}
