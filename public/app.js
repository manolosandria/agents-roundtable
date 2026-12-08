const el = id => document.getElementById(id);
const h = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(k => k != null)); return n; };
const ENG = { codex: 'Codex', claude: 'Claude' };
let config = null, rooms = [], room = null, source = null, globalSource = null;

async function api(method, path, body, signal) {
  const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, signal });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Error(out.error || 'Error ' + res.status);
  return out;
}
let lastPending = 0, lastRoomId = null;
const narrow = matchMedia('(max-width:1000px)');
function showTab(name) { // name = null: todo cerrado (solo en pantallas estrechas)
  for (const t of document.querySelectorAll('.tabs [role=tab]')) {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', on); t.tabIndex = on || (!name && t.dataset.tab === 'approvals') ? 0 : -1;
    el('panel-' + t.dataset.tab).hidden = !on;
  }
}
for (const t of document.querySelectorAll('.tabs [role=tab]')) {
  t.onclick = () => showTab(narrow.matches && t.getAttribute('aria-selected') === 'true' ? null : t.dataset.tab);
}
narrow.onchange = () => showTab(narrow.matches ? null : 'approvals');
if (narrow.matches) showTab(null);
el('rooms-toggle').onclick = () => {
  const open = el('room-list').parentElement.classList.toggle('open');
  el('rooms-toggle').setAttribute('aria-expanded', open); el('rooms-toggle').textContent = open ? 'Salas ▴' : 'Salas ▾';
};
const status = msg => { el('status').textContent = msg || ''; };
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { status(e.message); } };
const time = t => new Date(t).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

// --- salas ---------------------------------------------------------------
async function loadRooms() {
  rooms = await api('GET', '/api/rooms');
  el('rooms-current').textContent = rooms.find(r => r.id === room?.id)?.name || 'Salas';
  const nav = el('room-list');
  if (nav.querySelector('.rename')) return; // no pisar un renombrado en curso
  // Se reutilizan los botones existentes (por id) en vez de recrearlos: si el clic que abre
  // una sala reconstruyera la lista, el segundo clic caería en otro nodo y se perdería el doble clic.
  const prev = new Map([...nav.querySelectorAll('.room-item')].map(b => [b.dataset.id, b]));
  for (const r of rooms) {
    const b = prev.get(r.id) || h('button', { type: 'button' });
    prev.delete(r.id);
    b.dataset.id = r.id;
    b.className = 'room-item' + (room?.id === r.id ? ' current' : '');
    const key = JSON.stringify([r.name, r.pending || 0, !!r.running]);
    if (b.dataset.key !== key) b.dataset.key = key, b.replaceChildren(h('span', { textContent: r.name }),
      ...(r.pending ? [h('span', { className: 'pill', textContent: r.pending })] : []),
      ...(r.running ? [h('span', { className: 'dot', title: 'Debatiendo' })] : []));
    b.onclick = () => { if (room?.id !== r.id) openRoom(r.id); };
    b.ondblclick = () => renameRoom(r, b, true);
    nav.append(b); // mueve los existentes al orden actual
  }
  for (const b of prev.values()) b.remove();
}
async function openRoom(id) {
  room = await api('GET', '/api/rooms/' + id);
  pendingFiles = []; drawAttachments();
  el('room-list').parentElement.classList.remove('open'); el('rooms-toggle').textContent = 'Salas ▾'; el('rooms-toggle').setAttribute('aria-expanded', 'false');
  localStorage.setItem('mesa-room', id);
  el('room').hidden = false; el('side').hidden = false;
  drawAll(); loadRooms();
}
function onEvent(ev) {
  if (!room) return;
  if (ev.type === 'message') { room.messages.push(ev.message); drawMessage(ev.message, true); if (ev.message.kind === 'approval') refreshRoom(); }
  else if (ev.type === 'status') { room.running = ev.running; room.status = ev.status; drawRun(); if (!ev.running) loadRooms(); }
  else if (ev.type === 'room') { const { messages } = room; room = { ...ev.room, messages }; drawAgents(); drawApprovals(); drawSettings(); drawRun(); drawUsage(); }
  else if (ev.type === 'draft') drawDraft(ev.draft);
  else if (ev.type === 'usage') { room.usage = ev.usage; drawUsage(); }
}

// --- consumo de tokens -----------------------------------------------------
const tok = n => new Intl.NumberFormat('es-MX', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const num = v => (Number.isFinite(v) && v > 0 ? v : 0);
function drawUsage() {
  const u = room?.usage, box = el('usage');
  if (!u?.total) { box.hidden = true; return; }
  box.hidden = false;
  const budget = num(u.budget) || 1_000_000;
  const used = num(u.total.input) + num(u.total.output); // la caché va aparte: cuesta mucho menos
  const pct = used / budget * 100;
  el('usage-arc').setAttribute('stroke-dasharray', Math.min(pct, 100).toFixed(2) + ' 100');
  box.classList.toggle('amber', pct >= 75 && pct < 90); box.classList.toggle('red', pct >= 90);
  el('usage-pct').textContent = (pct < 10 && pct > 0 ? pct.toFixed(1) : Math.round(pct)) + ' %';
  const left = Math.max(budget - used, 0);
  const cost = num(u.total.costUsd);
  const s = u.session && typeof u.session === 'object' ? u.session : null;
  const sUsed = s ? num(s.input) + num(s.output) : 0, sCost = s ? num(s.costUsd) : 0;
  const since = s?.since != null && !Number.isNaN(new Date(s.since).getTime()) ? new Date(s.since).toLocaleString('es-MX') : '';
  el('usage-sum').textContent = (s ? `sesión ${tok(sUsed)}` + (sCost ? ` ($${sCost.toFixed(2)})` : '') + ' · sala ' : '')
    + `${tok(used)} de ${tok(budget)} · quedan ${tok(left)}` + (num(u.total.cached) ? ` · caché ${tok(u.total.cached)}` : '') + (cost ? ` · $${cost.toFixed(2)}` : '');
  box.title = (s ? `Sesión${since ? ' desde ' + since : ''}: entrada ${num(s.input)} · caché ${num(s.cached)} · salida ${num(s.output)}\nSala: ` : '')
    + `Entrada ${num(u.total.input)} · caché ${num(u.total.cached)} · salida ${num(u.total.output)}`;
  const list = el('usage-agents'); list.replaceChildren();
  const entries = Object.entries(u.byAgent || {}).filter(([, e]) => e && typeof e === 'object')
    .sort(([, a], [, b]) => (num(b.input) + num(b.output)) - (num(a.input) + num(a.output)));
  for (const [id, e] of entries) {
    const name = id === '_summary' ? 'Resúmenes' : room.agents.find(a => a.id === id)?.name || e.name || id;
    const warn = e.last?.warning === true;
    list.append(h('li', { className: warn ? 'warn' : '', title: `${num(e.turns)} turnos · último: entrada ${num(e.last?.input)}, caché ${num(e.last?.cached)}, salida ${num(e.last?.output)}` + (warn ? ' · consumo anómalo' : '') },
      h('span', { textContent: (warn ? '⚠ ' : '') + name }), h('span', { textContent: tok(num(e.input) + num(e.output)) })));
  }
}
// --- límites de cuenta (globales, iguales en todas las salas) --------------
// Regla: un % medido sirve como mínimo hasta resetsAt; pasado resetsAt no vale. Lo que falta no se pinta como 0.
let limits = null;
const ago = ms => ms < 60e3 ? 'ahora' : ms < 3600e3 ? `hace ${Math.round(ms / 60e3)} min` : ms < 172800e3 ? `hace ${Math.round(ms / 3600e3)} h` : `hace ${Math.round(ms / 86400e3)} d`;
const when = t => (t - Date.now() > 86400e3 ? new Date(t).toLocaleDateString('es-MX', { weekday: 'short' }) + ' ' : '') + time(t);
const STATUS = { allowed: 'disponible', allowed_warning: 'cerca del límite', rejected: 'límite alcanzado' };
const SYMBOL = { allowed: '✓', allowed_warning: '!', rejected: '✕' };
function windowView(w, fallbackAt, now) {
  if (!w) return { cls: 'none', pct: null, text: 'sin datos' };
  if (Number.isFinite(w.resetsAt) && w.resetsAt <= now) return { cls: 'none', pct: null, text: 'ventana reiniciada, sin medir' };
  const at = Number.isFinite(w.measuredAt) ? w.measuredAt : fallbackAt;
  const old = !Number.isFinite(at) || now - at > 120e3;
  const reset = Number.isFinite(w.resetsAt) ? ' · reinicia ' + when(w.resetsAt) : '';
  const st = w.status ? STATUS[w.status] || w.status : '';
  const cls = (w.status === 'rejected' ? 'red' : w.status === 'allowed_warning' ? 'amber' : '') + (old ? ' old' : '');
  // Sin %: el anillo va entero (no por partes) con el color del estado; solo si hay estado conocido.
  if (!Number.isFinite(w.usedPercent)) return { cls: cls + ' status', pct: null, sym: SYMBOL[w.status] || null, text: (st || 'sin %') + reset };
  const p = Math.round(w.usedPercent);
  return { cls: cls || (p >= 90 ? 'red' : p >= 75 ? 'amber' : ''), pct: w.usedPercent, text: (old ? '≥ ' : '') + p + ' %' + reset };
}
function drawLimits() {
  const box = el('limits');
  if (!limits) { box.hidden = true; return; }
  box.hidden = false;
  const now = Date.now();
  for (const [engine, name] of [['claude', 'Claude']]) { // Codex exec no envía rate_limits: sin dona
    const v = limits[engine] || {}, fig = el('lim-' + engine);
    const a = windowView(v.primary, v.measuredAt, now), b = windowView(v.secondary, v.measuredAt, now);
    const ring = (r, view, extra) => `<circle cx="21" cy="21" r="${r}" pathLength="100" class="donut-bg"/>` +
      (view.pct != null ? `<circle cx="21" cy="21" r="${r}" pathLength="100" class="donut-arc ${extra} ${view.cls}" stroke-dasharray="${Math.min(Math.max(view.pct, 0), 100).toFixed(2)} 100" stroke-dashoffset="25"/>`
        : view.sym ? `<circle cx="21" cy="21" r="${r}" pathLength="100" class="donut-arc ${extra} ${view.cls}"/>` : '');
    const center = a.pct != null ? (a.text.startsWith('≥') ? '≥' : '') + Math.round(a.pct) + '%' : a.sym || '—';
    const measured = Number.isFinite(v.measuredAt) ? 'medido ' + ago(now - v.measuredAt) : 'nunca medido';
    fig.className = 'lim' + (a.pct == null && b.pct == null && !a.sym && !b.sym ? ' empty' : '') + (a.pct == null && a.sym ? ' ' + (a.cls.match(/red|amber/)?.[0] || 'ok') : '');
    fig.title = `${name} · 5 h: ${a.text} · semana: ${b.text} · ${measured}`;
    fig.innerHTML = `<div class="donut-wrap small"><svg viewBox="0 0 42 42" class="donut" aria-hidden="true">${ring(15.9155, a, 'outer')}${ring(10.5, b, 'inner')}</svg><b class="donut-pct"></b></div><figcaption><b></b><span></span><span></span><small></small></figcaption>`;
    fig.querySelector('.donut-pct').textContent = center;
    const [n, s1, s2, m] = fig.querySelectorAll('figcaption > *');
    n.textContent = name; s1.textContent = '5 h: ' + a.text; s2.textContent = 'Semana: ' + b.text; m.textContent = measured;
  }
}
setInterval(drawLimits, 60e3); // actualiza «hace…» y caduca ventanas reiniciadas

async function refreshRoom() { if (room) { room = await api('GET', '/api/rooms/' + room.id); drawApprovals(); loadRooms(); } }

// --- dibujo --------------------------------------------------------------
function drawAll() { el('room-name').textContent = room.name; drawTimeline(); drawDraft(room.draft || null); drawAgents(); drawApprovals(); drawSettings(); drawRun(); drawUsage(); }
function drawRun() {
  el('run-status').textContent = room.running ? (room.status || 'Debatiendo…') : '';
  el('stop').hidden = !room.running;
  for (const id of ['compact-history', 'reset-history']) el(id).disabled = !!room.running;
  drawExtra();
  el('history-info').textContent = room.summary ? 'Resumen guardado (' + time(room.summary.at) + ', ' + room.summary.text.length + ' caracteres).' : 'Sin resumen: los agentes reciben el historial completo.';
}
function drawAgents() {
  const box = el('agents'); box.replaceChildren();
  for (const a of room.agents) {
    const chip = h('div', { className: 'chip ' + a.engine + (a.active ? '' : ' off') + (a.role === 'orchestrator' ? ' orch' : '') + (a.id === speaking ? ' speaking' : ''), title: (a.persona || 'Sin rol') + '\nModelo: ' + (a.model || 'por defecto') + '\nEsfuerzo: ' + (a.effort || 'por defecto') },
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
    chip.dataset.id = a.id;
    chip.append(h('span', { className: 'chip-actions' }, toggle, edit, orch, del));
    box.append(chip);
  }
}
function drawTimeline() {
  const log = el('timeline'); log.replaceChildren(); draftNode = endingDraft = null;
  if (!room.messages.length) log.append(h('p', { className: 'empty', textContent: 'Sala vacía. Tú abres la conversación.' }));
  const cut = room.summary?.upTo ? room.messages.findIndex(m => m.id === room.summary.upTo) : -1;
  room.messages.forEach((m, i) => { drawMessage(m, false); if (i <= cut) log.lastElementChild?.classList.add('old'); });
  log.scrollTop = log.scrollHeight;
  requestAnimationFrame(() => { log.scrollTop = log.scrollHeight; });
}
function drawMessage(m, live) {
  const log = el('timeline');
  log.querySelector('.empty')?.remove();
  const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  let node;
  if (m.kind === 'summary') node = h('details', { className: 'sys summary' },
    h('summary', { textContent: '— resumido hasta aquí — ' + m.text }), h('div', { className: 'summary-text', textContent: m.summary?.text || '' }));
  else if (m.role === 'system') node = h('p', { className: 'sys' + (m.kind === 'approval' ? ' approval' : '') + (m.kind === 'turn' ? ' turn' + (m.text.startsWith('✖') ? ' fail' : '') : ''), textContent: m.text });
  else if (m.kind === 'pass') node = h('p', { className: 'sys', textContent: m.name + ' pasó.' });
  else node = h('article', { className: 'message ' + (m.role === 'human' ? 'human' : m.engine) },
    h('header', {}, h('b', { textContent: m.name }), h('small', { textContent: (m.engine ? ENG[m.engine] + (m.model ? ' · ' + m.model : '') + ' · ' : '') + time(m.at) })),
    h('div', { className: 'body', textContent: m.text }), attachmentsView(m));
  if (live) node.classList.add('live');
  // Respuesta de un agente en vivo: ocupa el sitio de su borrador y termina de escribirse desde donde iba.
  const draft = live && m.role === 'agent' ? [draftNode, endingDraft].find(d => d?.dataset.agent === m.agentId) : null;
  if (draft) { draft.dataset.final = '1'; if (draft === draftNode) draftNode = null; if (draft === endingDraft) endingDraft = null; }
  if (live && m.role === 'agent' && m.kind !== 'pass') {
    const body = node.querySelector('.body'); body.textContent = draft?.querySelector('.body')?.textContent || '';
    if (draft) { node.classList.remove('live'); draft.replaceWith(node); } else log.append(node);
    typeInto(body, m.text);
  } else { draft?.remove(); log.append(node); }
  if (!live || stick) log.scrollTop = log.scrollHeight;
}

// --- en vivo: borrador que se va escribiendo ------------------------------
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let draftNode = null, endingDraft = null, speaking = null;
const typers = new WeakMap();
// Avanza el texto visible hacia `target` a un ritmo que acelera cuanto más falta (no se queda atrás en respuestas largas).
function typeInto(div, target) {
  let t = typers.get(div);
  if (!t) typers.set(div, t = { shown: div.textContent, target: '', raf: 0 });
  t.target = target;
  if (!target.startsWith(t.shown)) { const s = t.shown.trimStart(); t.shown = target.startsWith(s) ? s : ''; }
  if (calm.matches || document.hidden) { t.shown = target; div.textContent = target; return; }
  const step = () => {
    const log = el('timeline'), stick = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    const left = t.target.length - t.shown.length;
    if (left <= 0) { t.raf = 0; div.textContent = t.target; div.classList.remove('caret'); }
    else { t.shown = t.target.slice(0, t.shown.length + Math.max(2, Math.ceil(left / 25))); div.textContent = t.shown; div.classList.add('caret'); t.raf = requestAnimationFrame(step); }
    if (stick && div.isConnected) log.scrollTop = log.scrollHeight;
  };
  if (!t.raf) t.raf = requestAnimationFrame(step);
}
function markSpeaking(id) {
  speaking = id;
  for (const c of document.querySelectorAll('#agents .chip')) c.classList.toggle('speaking', c.dataset.id === id);
}
function drawDraft(d) {
  const log = el('timeline');
  if (!d) {   // fin del turno: si no llega su mensaje enseguida (pasó, falló, era una aprobación), el borrador se va
    markSpeaking(null);
    const node = draftNode; draftNode = null;
    if (node) { endingDraft = node; setTimeout(() => { if (!node.dataset.final) node.remove(); if (endingDraft === node) endingDraft = null; }, 600); }
    return;
  }
  markSpeaking(d.agentId);
  if (!draftNode || draftNode.dataset.agent !== d.agentId) {
    draftNode?.remove();
    const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    log.querySelector('.empty')?.remove();
    draftNode = h('article', { className: 'message draft live ' + d.engine, ariaBusy: 'true' },
      h('header', {}, h('b', { textContent: d.name }), h('small', { textContent: ENG[d.engine] + (d.model ? ' · ' + d.model : '') }),
        h('span', { className: 'typing', title: 'Escribiendo' }, h('i'), h('i'), h('i'))),
      h('p', { className: 'activity' }), h('div', { className: 'body' }));
    draftNode.dataset.agent = d.agentId;
    log.append(draftNode);
    if (stick) log.scrollTop = log.scrollHeight;
  }
  draftNode.querySelector('.activity').textContent = d.activity ? d.activity + '…' : '';
  typeInto(draftNode.querySelector('.body'), d.text || '');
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
const TOOLS_TEXT = {
  none: 'Los agentes solo conversan. Corren en una carpeta temporal vacía.',
  read: 'Codex y Claude pueden leer la carpeta. No pueden modificar nada.',
  write: net => 'Claude: edita dentro de la carpeta, comandos solo de una lista segura y los que apruebes; borrar, push, instalar y red están bloqueados. Codex: sandbox de Windows ' + (net ? 'con red (puede salir a internet)' : 'sin red') + ', puede escribir en la carpeta (incluso borrar), así que aquí la regla de pedir permiso es de palabra. Usa git para poder deshacer.',
};
function toolsInfo(tools, net = room.network === true) { const t = TOOLS_TEXT[tools]; return typeof t === 'function' ? t(net) : t; }
function drawNetwork() {
  el('s-network').checked = room.network === true;
  el('tools-info').textContent = toolsInfo(el('s-tools').value);
  el('network-info').textContent = (room.network === true ? 'Codex tiene red en esta sala.' : 'Sin red (por defecto).') + (room.tools !== 'write' ? ' Solo tiene efecto con «Leer y editar la carpeta».' : '');
}
function drawSettings() {
  if (document.activeElement?.closest('#room-settings')) return; // no pisar lo que estás editando
  el('s-workspace').value = room.workspace; el('s-tools').value = room.tools; el('s-turns').value = room.maxTurns;
  el('s-budget').value = room.usage?.budget || 1_000_000;
  el('s-profile').value = room.profile; el('s-notify').checked = room.notify;
  el('s-allow').value = room.allow.join('\n');
  el('s-sensitive').value = room.sensitive.map(s => s.label + ' | ' + s.pattern).join('\n');
  el('tools-info').textContent = toolsInfo(room.tools);
  drawNetwork(); drawExtra();
  el('profile-info').textContent = room.profile
    ? 'Esta sala usa cuentas propias. Inicia sesión una vez en una terminal: $env:CODEX_HOME="…\\data\\profiles\\' + room.profile + '\\codex"; codex login  y  $env:CLAUDE_CONFIG_DIR="…\\data\\profiles\\' + room.profile + '\\claude"; claude'
    : 'Usa las sesiones de Codex y Claude que tengas iniciadas en Windows.';
}

// Carpetas adicionales: se guardan al momento con PATCH { extraFolders }; el error del servidor (400/409) va junto al campo.
function drawExtra() {
  const list = room.extraFolders || [], busy = !!room.running;
  el('extra-list').replaceChildren(...(list.length ? list.map(path => {
    const x = h('button', { type: 'button', className: 'mini', textContent: '✕', title: 'Quitar', ariaLabel: 'Quitar ' + path, disabled: busy });
    x.onclick = () => saveExtra(list.filter(p => p !== path), '✓ Carpeta quitada');
    return h('li', {}, h('code', { textContent: path, title: path }), x);
  }) : [h('li', { className: 'caption none', textContent: 'Ninguna carpeta adicional.' })]));
  el('s-extra').disabled = el('add-extra').disabled = busy || list.length >= 5;
}
let extraOkTimer;
async function saveExtra(folders, okMsg) {
  el('extra-error').textContent = ''; el('extra-ok').textContent = ''; clearTimeout(extraOkTimer);
  try {
    const upd = await api('PATCH', '/api/rooms/' + room.id, { extraFolders: folders });
    // El servidor normaliza las rutas (realpath), así que se compara el número, no el texto.
    // Un servidor anterior a extraFolders responde OK sin la lista: se avisa en vez de fallar en silencio.
    if (!Array.isArray(upd.extraFolders) || upd.extraFolders.length !== folders.length) {
      el('extra-error').textContent = 'El servidor no guardó la carpeta. Reinicia la app (puede estar con una versión anterior).';
      return false;
    }
    room.extraFolders = upd.extraFolders; el('s-extra').value = ''; drawExtra();
    el('extra-ok').textContent = okMsg;
    extraOkTimer = setTimeout(() => { el('extra-ok').textContent = ''; }, 3000);
    return true;
  } catch (e) { el('extra-error').textContent = e.message; return false; }
}
function addExtra() {
  const path = el('s-extra').value.trim(); if (!path) return el('s-extra').focus();
  saveExtra([...(room.extraFolders || []), path], '✓ Carpeta añadida');
}
el('add-extra').onclick = addExtra;
el('s-extra').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addExtra(); } }; // sin esto, Enter enviaría «Guardar sala»
el('s-extra').oninput = () => { el('extra-error').textContent = ''; };

// --- acciones ------------------------------------------------------------
el('new-room').onsubmit = guard(async e => {
  e.preventDefault();
  const r = await api('POST', '/api/rooms', { name: el('new-room-name').value });
  el('new-room-name').value = ''; await openRoom(r.id);
});
// Renombrar en el sitio: Enter o salir del campo guarda, Esc cancela; vacío o igual deja el nombre anterior.
// En la lista se sustituye el botón entero (un <input> dentro de un <button> no recibe bien las teclas).
function renameRoom(r, node, replace) {
  if (r.running || (room?.id === r.id && room.running)) return status('No se puede renombrar una sala en marcha.');
  if (node.dataset.editing) return;
  node.dataset.editing = '1';
  const old = r.name, inp = h('input', { value: old, maxLength: 60, className: 'rename', ariaLabel: 'Nombre de la sala' });
  if (replace) node.replaceWith(inp); else node.replaceChildren(inp);
  inp.focus(); inp.select();
  let done = false;
  const finish = async save => {
    if (done) return; done = true;
    const name = inp.value.trim();
    if (replace) inp.replaceWith(node); else node.textContent = old;
    delete node.dataset.editing;
    if (!save || !name || name === old) return;
    try {
      const upd = await api('PATCH', '/api/rooms/' + r.id, { name });
      if (room?.id === r.id) { room.name = upd.name ?? name; el('room-name').textContent = room.name; }
    } catch (e) { status(e.message); }
    loadRooms();
  };
  inp.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  };
  inp.onblur = () => finish(true);
}
el('room-name').ondblclick = () => room && renameRoom(room, el('room-name'), false);
el('composer').onsubmit = guard(async e => {
  e.preventDefault();
  if (pendingFiles.some(f => f.uploading)) return status('Espera a que terminen de subirse los adjuntos.');
  const files = pendingFiles.filter(f => f.id);
  const text = el('prompt').value.trim() || (files.length ? '(adjuntos)' : ''); if (!text) return el('prompt').focus();
  await api('POST', `/api/rooms/${room.id}/messages`, { text, mode: el('mode-select').value, ...(files.length ? { attachments: files.map(f => f.id) } : {}) });
  el('prompt').value = ''; pendingFiles = []; drawAttachments(); status('');
});

// --- adjuntos ----------------------------------------------------------------
const MAX_FILE = 10 * 1024 * 1024;
let pendingFiles = []; // { name, type, size, id?, url?, uploading? }
const attUrl = (roomId, id) => `/api/rooms/${roomId}/attachments/${encodeURIComponent(id)}`;
const toBase64 = file => new Promise((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).slice(String(r.result).indexOf(',') + 1));
  r.onerror = () => fail(Error('No se pudo leer ' + file.name));
  r.readAsDataURL(file);
});
function drawAttachments() {
  const box = el('attach-list'); box.replaceChildren();
  for (const f of pendingFiles) {
    const x = h('button', { type: 'button', className: 'mini', textContent: '✕', title: 'Quitar', ariaLabel: 'Quitar ' + f.name });
    x.onclick = () => { pendingFiles = pendingFiles.filter(p => p !== f); drawAttachments(); };
    box.append(h('div', { className: 'att' + (f.uploading ? ' up' : ''), title: f.name },
      f.preview ? h('img', { src: f.preview, alt: '' }) : null,
      h('span', { textContent: f.uploading ? 'Subiendo… ' + f.name : f.name }), x));
  }
}
async function addFiles(list) {
  const rid = room?.id; if (!rid) return;
  for (const file of list) {
    const name = file.name || ('captura.' + ((file.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '')));
    if (file.size > MAX_FILE) { status(`«${name}» pesa más de 10 MB y no se adjuntó.`); continue; }
    const f = { name, type: file.type || 'application/octet-stream', size: file.size, uploading: true, preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null };
    pendingFiles.push(f); drawAttachments();
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 60000);
    try {
      const out = await api('POST', `/api/rooms/${rid}/attachments`, { name, type: f.type, data: await toBase64(file) }, ctl.signal);
      f.id = out.id; f.uploading = false;
    } catch (e) {
      pendingFiles = pendingFiles.filter(p => p !== f);
      status('No se subió «' + name + '»: ' + (e.name === 'AbortError' ? 'tardó demasiado (¿muchas pestañas de la Mesa abiertas?)' : e.message));
    } finally { clearTimeout(timer); }
    if (room?.id !== rid) return; // cambiaste de sala: la lista ya se vació
    drawAttachments();
  }
}
function attachmentsView(m) {
  if (!m.attachments?.length) return null;
  const box = h('div', { className: 'atts' });
  for (const a of m.attachments) {
    const att = typeof a === 'string' ? { id: a, name: a, type: '' } : a;
    const url = attUrl(room.id, att.id);
    box.append(att.type?.startsWith('image/')
      ? h('a', { href: url, target: '_blank', rel: 'noopener', title: att.name }, h('img', { src: url, alt: att.name, loading: 'lazy' }))
      : h('a', { href: url, target: '_blank', rel: 'noopener', textContent: '📎 ' + att.name }));
  }
  return box;
}
el('attach-btn').onclick = () => el('attach-input').click();
el('attach-input').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
el('prompt').onpaste = e => {
  // items cubre capturas (Win+Shift+S, «Copiar imagen» del navegador) que a veces no llegan en .files
  const cd = e.clipboardData; if (!cd) return;
  let files = [...(cd.files || [])];
  if (!files.length) files = [...(cd.items || [])].filter(i => i.kind === 'file').map(i => i.getAsFile()).filter(Boolean);
  if (files.length) { e.preventDefault(); addFiles(files); }
};
for (const ev of ['dragenter', 'dragover']) el('composer').addEventListener(ev, e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); el('composer').classList.add('drag'); } });
el('composer').addEventListener('dragleave', e => { if (!el('composer').contains(e.relatedTarget)) el('composer').classList.remove('drag'); });
el('composer').addEventListener('drop', e => {
  el('composer').classList.remove('drag');
  if (e.dataTransfer?.files?.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); }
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
    // workspace solo si cambia: con carpetas adicionales, el servidor revalida y daría 409 con la sala en marcha
    ...(el('s-workspace').value.trim() !== room.workspace ? { workspace: el('s-workspace').value } : {}), tools: el('s-tools').value, maxTurns: Number(el('s-turns').value), ...(el('s-budget').value ? { tokenBudget: Number(el('s-budget').value) } : {}), profile: el('s-profile').value,
    notify: el('s-notify').checked, allow: el('s-allow').value.split('\n').map(x => x.trim()).filter(Boolean), sensitive,
  }), messages: room.messages };
  document.activeElement.blur(); drawSettings(); drawUsage(); status('Sala guardada.');
});
el('s-tools').onchange = () => { el('tools-info').textContent = toolsInfo(el('s-tools').value, el('s-network').checked); };
el('s-network').onchange = async () => {
  const want = el('s-network').checked;
  el('tools-info').textContent = toolsInfo(el('s-tools').value, want);
  try { room.network = (await api('PATCH', '/api/rooms/' + room.id, { network: want })).network === true; status(room.network ? 'Red activada.' : 'Red desactivada.'); }
  catch (e) { status(e.message); }
  drawNetwork();
};
async function reloadRoom() { room = await api('GET', '/api/rooms/' + room.id); drawAll(); loadRooms(); }
el('compact-history').onclick = guard(async () => {
  status('Comprimiendo historial…');
  const r = await api('POST', `/api/rooms/${room.id}/compact`, {});
  status(r.failed ? 'No se pudo comprimir; el historial sigue completo.' : r.compacted ? 'Historial comprimido.' : 'No había nada que comprimir.');
  await reloadRoom();
});
el('reset-history').onclick = guard(async () => {
  const keepSummary = el('keep-summary').checked;
  if (!confirm('¿Reiniciar el historial de «' + room.name + '»? Se guarda una copia en data/archive y el chat queda vacío' + (keepSummary ? ', conservando el resumen.' : ' y sin resumen.'))) return;
  await api('POST', `/api/rooms/${room.id}/reset`, { keepSummary });
  status('Historial reiniciado.');
  await reloadRoom();
});
el('delete-room').onclick = guard(async () => {
  if (!confirm('¿Borrar la sala «' + room.name + '» y todo su historial? No se puede deshacer.')) return;
  await api('DELETE', '/api/rooms/' + room.id); room = null;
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
  // Una sola conexión SSE por pestaña (el navegador limita a 6 por servidor)
  globalSource.onmessage = e => {
    const ev = JSON.parse(e.data);
    if (ev.type === 'notify') browserNotify(ev.title, ev.body);
    if (ev.type === 'limits') { limits = ev.limits; drawLimits(); return; }
    if (room && ev.roomId === room.id) onEvent(ev);
    else if (ev.type === 'status') loadRooms();
  };
  api('GET', '/api/limits').then(v => { limits = v; drawLimits(); }).catch(() => {});
  await loadRooms();
  const last = localStorage.getItem('mesa-room');
  const pick = rooms.find(r => r.id === last) || rooms[0];
  if (pick) await openRoom(pick.id);
} catch (e) { el('mode').textContent = e.message; }
