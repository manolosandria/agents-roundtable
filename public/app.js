const el = id => document.getElementById(id);
const h = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(k => k != null)); return n; };
const ENG = { codex: 'Codex', claude: 'Claude' };
let config = null, rooms = [], room = null, source = null, globalSource = null;

async function api(method, path, body) {
  const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Error(out.error || 'Error ' + res.status);
  return out;
}
let lastPending = 0, lastRoomId = null;
function showTab(name) {
  for (const t of document.querySelectorAll('.tabs [role=tab]')) {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1;
    el('panel-' + t.dataset.tab).hidden = !on;
  }
}
for (const t of document.querySelectorAll('.tabs [role=tab]')) t.onclick = () => showTab(t.dataset.tab);
const status = msg => { el('status').textContent = msg || ''; };
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { status(e.message); } };
const time = t => new Date(t).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

// --- salas ---------------------------------------------------------------
async function loadRooms() {
  rooms = await api('GET', '/api/rooms');
  const nav = el('room-list'); nav.replaceChildren();
  for (const r of rooms) {
    const b = h('button', { type: 'button', className: 'room-item' + (room?.id === r.id ? ' current' : '') },
      h('span', { textContent: r.name }),
      r.pending ? h('span', { className: 'pill', textContent: r.pending }) : null,
      r.running ? h('span', { className: 'dot', title: 'Debatiendo' }) : null);
    b.onclick = () => openRoom(r.id);
    nav.append(b);
  }
}
async function openRoom(id) {
  room = await api('GET', '/api/rooms/' + id);
  localStorage.setItem('mesa-room', id);
  source?.close();
  source = new EventSource('/api/rooms/' + id + '/events');
  source.onmessage = e => onEvent(JSON.parse(e.data));
  el('room').hidden = false; el('side').hidden = false;
  drawAll(); loadRooms();
}
function onEvent(ev) {
  if (!room) return;
  if (ev.type === 'message') { room.messages.push(ev.message); drawMessage(ev.message, true); if (ev.message.kind === 'approval') refreshRoom(); }
  else if (ev.type === 'status') { room.running = ev.running; room.status = ev.status; drawRun(); if (!ev.running) loadRooms(); }
  else if (ev.type === 'room') { const { messages } = room; room = { ...ev.room, messages }; drawAgents(); drawApprovals(); drawSettings(); drawRun(); }
}
async function refreshRoom() { if (room) { room = await api('GET', '/api/rooms/' + room.id); drawApprovals(); loadRooms(); } }

// --- dibujo --------------------------------------------------------------
function drawAll() { el('room-name').textContent = room.name; drawAgents(); drawTimeline(); drawApprovals(); drawSettings(); drawRun(); }
function drawRun() {
  el('run-status').textContent = room.running ? (room.status || 'Debatiendo…') : '';
  el('stop').hidden = !room.running;
}
function drawAgents() {
  const box = el('agents'); box.replaceChildren();
  for (const a of room.agents) {
    const chip = h('div', { className: 'chip ' + a.engine + (a.active ? '' : ' off') + (a.role === 'orchestrator' ? ' orch' : ''), title: (a.persona || 'Sin rol') + '\nModelo: ' + (a.model || 'por defecto') + '\nEsfuerzo: ' + (a.effort || 'por defecto') },
      h('b', { textContent: (a.role === 'orchestrator' ? '★ ' : '') + a.name }),
      h('small', { textContent: ENG[a.engine] + ' · ' + (a.model || 'modelo por defecto') + ' · ' + (a.effort || 'esfuerzo por defecto') }));
    const toggle = h('button', { type: 'button', className: 'mini', textContent: a.active ? 'Pausar' : 'Activar' });
    toggle.onclick = guard(() => api('PATCH', `/api/rooms/${room.id}/agents/${a.id}`, { active: !a.active }));
    const edit = h('button', { type: 'button', className: 'mini', textContent: 'Rol' });
    edit.onclick = guard(async () => {
      const persona = prompt('Rol de ' + a.name + ':', a.persona); if (persona === null) return;
      const model = prompt('Modelo (vacío = por defecto):', a.model); if (model === null) return;
      await api('PATCH', `/api/rooms/${room.id}/agents/${a.id}`, { persona, model });
    });
    const orch = h('button', { type: 'button', className: 'mini', textContent: a.role === 'orchestrator' ? 'Quitar ★' : '★', title: 'Orquestador' });
    orch.onclick = guard(() => api('PATCH', `/api/rooms/${room.id}/agents/${a.id}`, { role: a.role === 'orchestrator' ? 'member' : 'orchestrator' }));
    const del = h('button', { type: 'button', className: 'mini', textContent: '✕', title: 'Quitar de la sala' });
    del.onclick = guard(async () => { if (confirm('¿Quitar a ' + a.name + ' de la sala?')) await api('DELETE', `/api/rooms/${room.id}/agents/${a.id}`); });
    chip.append(h('span', { className: 'chip-actions' }, toggle, edit, orch, del));
    box.append(chip);
  }
}
function drawTimeline() {
  const log = el('timeline'); log.replaceChildren();
  if (!room.messages.length) log.append(h('p', { className: 'empty', textContent: 'Sala vacía. Tú abres la conversación.' }));
  for (const m of room.messages) drawMessage(m, false);
  log.scrollTop = log.scrollHeight;
}
function drawMessage(m, live) {
  const log = el('timeline');
  log.querySelector('.empty')?.remove();
  const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  let node;
  if (m.role === 'system') node = h('p', { className: 'sys' + (m.kind === 'approval' ? ' approval' : '') + (m.kind === 'turn' ? ' turn' + (m.text.startsWith('✖') ? ' fail' : '') : ''), textContent: m.text });
  else if (m.kind === 'pass') node = h('p', { className: 'sys', textContent: m.name + ' pasó.' });
  else node = h('article', { className: 'message ' + (m.role === 'human' ? 'human' : m.engine) },
    h('header', {}, h('b', { textContent: m.name }), h('small', { textContent: (m.engine ? ENG[m.engine] + (m.model ? ' · ' + m.model : '') + ' · ' : '') + time(m.at) })),
    h('div', { textContent: m.text }));
  log.append(node);
  if (!live || stick) log.scrollTop = log.scrollHeight;
}
function drawApprovals() {
  const pending = room.log.filter(l => l.status === 'pending');
  el('pending-count').hidden = !pending.length; el('pending-count').textContent = pending.length;
  if (pending.length && (pending.length > lastPending || lastRoomId !== room.id)) showTab('approvals');
  lastPending = pending.length; lastRoomId = room.id;
  const box = el('approvals'); box.replaceChildren();
  if (!pending.length) box.append(h('p', { className: 'caption', textContent: 'Nada pendiente.' }));
  for (const p of pending) {
    const note = h('input', { placeholder: 'Nota opcional para los agentes' });
    const ok = h('button', { type: 'button', textContent: 'Aprobar' }), no = h('button', { type: 'button', className: 'danger', textContent: 'Rechazar' });
    const go = approve => guard(() => api('POST', `/api/rooms/${room.id}/approvals/${p.id}`, { approve, note: note.value }).then(refreshRoom));
    ok.onclick = go(true); no.onclick = go(false);
    box.append(h('div', { className: 'card' },
      h('b', { textContent: p.agentName }), h('p', { textContent: p.request }),
      p.sensitive.length ? h('p', { className: 'warn', textContent: 'Sensible: ' + p.sensitive.join(', ') }) : null,
      p.reason ? h('p', { className: 'caption', textContent: p.reason }) : null,
      note, h('div', { className: 'row' }, ok, no)));
  }
  const log = el('log'); log.replaceChildren();
  for (const l of [...room.log].reverse()) {
    log.append(h('p', {}, h('b', { textContent: { pending: '⏳', approved: '✔', denied: '✖' }[l.status] + ' ' + l.agentName + ': ' }),
      l.request, h('br'), h('small', { textContent: time(l.at) + (l.decidedBy ? ' · decidió ' + l.decidedBy : '') + (l.sensitive.length ? ' · sensible' : '') + (l.reason ? ' · ' + l.reason : '') })));
  }
  if (!room.log.length) log.append(h('p', { className: 'caption', textContent: 'Sin decisiones todavía.' }));
}
const TOOLS_INFO = {
  none: 'Los agentes solo conversan. Corren en una carpeta temporal vacía.',
  read: 'Codex y Claude pueden leer la carpeta. No pueden modificar nada.',
  write: 'Claude: edita dentro de la carpeta, comandos solo de una lista segura y los que apruebes; borrar, push, instalar y red están bloqueados. Codex: sandbox de Windows sin red, puede escribir en la carpeta (incluso borrar), así que aquí la regla de pedir permiso es de palabra. Usa git para poder deshacer.',
};
function drawNetwork() {
  el('s-network').checked = room.network === true;
  el('network-info').textContent = (room.network === true ? 'Codex tiene red en esta sala.' : 'Sin red (por defecto).') + (room.tools !== 'write' ? ' Solo tiene efecto con «Leer y editar la carpeta».' : '');
}
function drawSettings() {
  if (document.activeElement?.closest('#room-settings')) return; // no pisar lo que estás editando
  el('s-workspace').value = room.workspace; el('s-tools').value = room.tools; el('s-turns').value = room.maxTurns;
  el('s-profile').value = room.profile; el('s-notify').checked = room.notify;
  el('s-allow').value = room.allow.join('\n');
  el('s-sensitive').value = room.sensitive.map(s => s.label + ' | ' + s.pattern).join('\n');
  el('tools-info').textContent = TOOLS_INFO[room.tools];
  drawNetwork();
  el('profile-info').textContent = room.profile
    ? 'Esta sala usa cuentas propias. Inicia sesión una vez en una terminal: $env:CODEX_HOME="…\\data\\profiles\\' + room.profile + '\\codex"; codex login  y  $env:CLAUDE_CONFIG_DIR="…\\data\\profiles\\' + room.profile + '\\claude"; claude'
    : 'Usa las sesiones de Codex y Claude que tengas iniciadas en Windows.';
}

// --- acciones ------------------------------------------------------------
el('new-room').onsubmit = guard(async e => {
  e.preventDefault();
  const r = await api('POST', '/api/rooms', { name: el('new-room-name').value });
  el('new-room-name').value = ''; await openRoom(r.id);
});
el('room-name').ondblclick = guard(async () => {
  const name = prompt('Nombre de la sala:', room.name); if (!name) return;
  await api('PATCH', '/api/rooms/' + room.id, { name }); el('room-name').textContent = name; loadRooms();
});
el('composer').onsubmit = guard(async e => {
  e.preventDefault();
  const text = el('prompt').value.trim(); if (!text) return el('prompt').focus();
  await api('POST', `/api/rooms/${room.id}/messages`, { text, mode: el('mode-select').value });
  el('prompt').value = ''; status('');
});
el('prompt').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) el('composer').requestSubmit(); };
el('stop').onclick = guard(() => api('POST', `/api/rooms/${room.id}/stop`));
el('add-agent').onsubmit = guard(async e => {
  e.preventDefault();
  await api('POST', `/api/rooms/${room.id}/agents`, { name: el('a-name').value.trim(), engine: el('a-engine').value, model: el('a-model').value.trim(), effort: el('a-effort').value, persona: el('a-persona').value, role: el('a-orch').checked ? 'orchestrator' : 'member' });
  for (const id of ['a-name', 'a-model', 'a-persona']) el(id).value = ''; el('a-orch').checked = false;
  status('Agente añadido.');
});
el('room-settings').onsubmit = guard(async e => {
  e.preventDefault();
  const sensitive = el('s-sensitive').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const i = l.indexOf('|'); return { label: l.slice(0, i).trim(), pattern: l.slice(i + 1).trim() }; });
  room = { ...await api('PATCH', '/api/rooms/' + room.id, {
    workspace: el('s-workspace').value, tools: el('s-tools').value, maxTurns: Number(el('s-turns').value), profile: el('s-profile').value,
    notify: el('s-notify').checked, allow: el('s-allow').value.split('\n').map(x => x.trim()).filter(Boolean), sensitive,
  }), messages: room.messages };
  document.activeElement.blur(); drawSettings(); status('Sala guardada.');
});
el('s-tools').onchange = () => { el('tools-info').textContent = TOOLS_INFO[el('s-tools').value]; };
el('s-network').onchange = async () => {
  const want = el('s-network').checked;
  try { room.network = (await api('PATCH', '/api/rooms/' + room.id, { network: want })).network === true; status(room.network ? 'Red activada.' : 'Red desactivada.'); }
  catch (e) { status(e.message); }
  drawNetwork();
};
el('delete-room').onclick = guard(async () => {
  if (!confirm('¿Borrar la sala «' + room.name + '» y todo su historial? No se puede deshacer.')) return;
  await api('DELETE', '/api/rooms/' + room.id); source?.close(); room = null;
  el('room').hidden = true; el('side').hidden = true; await loadRooms();
  if (rooms[0]) openRoom(rooms[0].id);
});

// --- avisos del navegador (complementan las notificaciones de Windows) -----
function browserNotify(title, body) {
  if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
  new Notification(title, { body });
}
if ('Notification' in window && Notification.permission === 'default') {
  el('enable-notif').hidden = false;
  el('enable-notif').onclick = () => Notification.requestPermission().then(() => { el('enable-notif').hidden = true; });
}

// --- arranque --------------------------------------------------------------
try {
  config = await api('GET', '/api/config');
  el('mode').textContent = config.real ? 'Modo real' : 'Demo'; el('mode').classList.toggle('live', config.real);
  el('a-engine').append(...Object.entries(config.engines).map(([v, t]) => h('option', { value: v, textContent: t })));
  el('a-effort').append(...config.efforts.map(v => h('option', { value: v, textContent: v ? 'Esfuerzo ' + v : 'Esfuerzo por defecto' })));
  globalSource = new EventSource('/api/rooms/*/events');
  globalSource.onmessage = e => { const ev = JSON.parse(e.data); if (ev.type === 'notify') browserNotify(ev.title, ev.body); if (ev.type === 'status' && ev.roomId !== room?.id) loadRooms(); };
  await loadRooms();
  const last = localStorage.getItem('mesa-room');
  const pick = rooms.find(r => r.id === last) || rooms[0];
  if (pick) await openRoom(pick.id);
} catch (e) { el('mode').textContent = e.message; }
