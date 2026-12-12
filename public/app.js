const el = id => document.getElementById(id);
const h = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(k => k != null)); return n; };
const ENG = { codex: 'Codex', claude: 'Claude' };
const X_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'; // constante fija, sin datos del usuario
let config = null, rooms = [], room = null, source = null, globalSource = null;

async function api(method, path, body, signal) {
  const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, signal });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Error(out.error || 'Error ' + res.status);
  return out;
}
let lastRoomId = null, lastPending = 0;
// Iconos (i): el globo es un popover (capa superior, no lo recorta ningún panel) colocado junto al botón.
// Hover/foco lo muestran; el clic lo fija o lo cierra; Esc y clic fuera lo cierran.
const infoTip = o => o.querySelector(':scope > .info-text');
function showInfo(o) {
  const b = o.firstElementChild, t = infoTip(o); if (!t) return;
  if (!t.hasAttribute('popover')) t.setAttribute('popover', 'manual');
  if (!t.matches(':popover-open')) t.showPopover();
  placeTip(b, t, 'right');
  b.setAttribute('aria-expanded', 'true');
}
// Coloca un globo junto a su ancla sin salirse de la ventana: debajo si cabe, si no arriba.
function placeTip(b, t, align) {
  const r = b.getBoundingClientRect(), w = t.offsetWidth, hgt = t.offsetHeight, m = 8;
  let left = align === 'right' ? r.right - w : r.left; // (i): borde derecho; título: borde izquierdo
  left = Math.max(m, Math.min(left, innerWidth - w - m));
  let top = r.bottom + 6;
  if (top + hgt > innerHeight - m) top = Math.max(m, r.top - hgt - 6);
  t.style.left = left + 'px'; t.style.top = top + 'px';
}
function hideInfo(o) {
  const t = infoTip(o); if (t?.matches(':popover-open')) t.hidePopover();
  o.classList.remove('open'); o.firstElementChild.setAttribute('aria-expanded', 'false');
}
// Resumen de sesión: globo propio sobre el título TOKENS (hover/foco). Nunca a la vez que un (i).
function showUsageTip() {
  const t = el('usage-tip'); if (!t.firstChild || el('usage').hidden) return;
  hideAllInfo(null, true); hideRowTip();
  if (!t.matches(':popover-open')) t.showPopover();
  placeTip(el('usage-fold'), t, 'left');
}
const hideUsageTip = () => { const t = el('usage-tip'); if (t.matches(':popover-open')) t.hidePopover(); };
const hideAllInfo = (except, keepUsageTip) => { for (const o of document.querySelectorAll('.info')) if (o !== except) hideInfo(o); if (!keepUsageTip) hideUsageTip(); };
let infoTimer = 0;
document.addEventListener('mouseover', e => { const o = e.target.closest?.('.info'); if (!o) return; clearTimeout(infoTimer); hideAllInfo(o); showInfo(o); });
document.addEventListener('mouseout', e => {
  const o = e.target.closest?.('.info'); if (!o || o.contains(e.relatedTarget)) return;
  infoTimer = setTimeout(() => { if (!o.classList.contains('open') && !o.matches(':focus-within')) hideInfo(o); }, 150);
});
document.addEventListener('focusin', e => { const o = e.target.closest?.('.info'); if (o) { hideAllInfo(o); showInfo(o); } });
document.addEventListener('focusout', e => { const o = e.target.closest?.('.info'); if (o && !o.classList.contains('open') && !o.contains(e.relatedTarget)) hideInfo(o); });
document.addEventListener('click', e => {
  const b = e.target.closest?.('.info-btn'), o = b?.parentElement;
  const wasOpen = o?.classList.contains('open');
  const onFold = !!e.target.closest?.('#usage-fold'); // plegar/desplegar Tokens no cierra su globo: solo lo recoloca
  hideAllInfo(null, onFold);
  if (onFold && el('usage-tip').matches(':popover-open')) showUsageTip();
  if (o && !wasOpen) { o.classList.add('open'); showInfo(o); }
});
{
  const f = el('usage-fold'); let tipTimer = 0;
  f.addEventListener('mouseenter', () => { clearTimeout(tipTimer); showUsageTip(); });
  f.addEventListener('mouseleave', () => { tipTimer = setTimeout(() => { if (!f.matches(':focus-visible')) hideUsageTip(); }, 120); });
  f.addEventListener('focus', () => { if (f.matches(':focus-visible')) showUsageTip(); });
  f.addEventListener('blur', hideUsageTip);
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') hideAllInfo(); });
addEventListener('resize', () => hideAllInfo());
// Solo cierra los (i) que están dentro de lo que se desplaza: el autoscroll del chat no debe cerrarlos.
addEventListener('scroll', e => { for (const o of document.querySelectorAll('.info')) if (e.target.contains?.(o)) hideInfo(o); if (e.target.contains?.(el('usage-fold'))) hideUsageTip(); }, true);
// Modales: se cierran con [data-close] o con clic en el fondo; al cerrarse no dejan globos (i) flotando.
for (const d of document.querySelectorAll('dialog.modal')) {
  d.addEventListener('close', () => { for (const o of d.querySelectorAll('.info')) hideInfo(o); });
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
}
// Diálogo propio (sustituye a alert/confirm/prompt). Promesa: sin campos -> true/false; con campos -> {nombre: valor} o null si se cancela.
// La promesa trae .set({titulo,texto,aceptar,cancelar,peligro,bloqueado}) para cambiar el estado en vivo y .close(valor). bloqueado = sin botones ni Esc.
// <dialog> modal atrapa el foco; Esc cancela, Enter acepta y al cerrar el foco vuelve al elemento de origen.
let udSeq = 0;
function uiDialog({ titulo = '¿Seguro?', texto = '', campos = [], aceptar = 'Aceptar', cancelar = 'Cancelar', peligro = false, bloqueado = false } = {}) {
  const origin = document.activeElement;
  const d = h('dialog', { className: 'modal confirm ui-dialog' });
  const title = h('h2', { id: 'ud-t' + ++udSeq }), msg = h('p', { className: 'mc-text', role: 'status' });
  const form = h('form', { method: 'dialog', className: 'stack' }), fields = h('div', { className: 'stack' });
  const inputs = campos.map((c, i) => {
    const input = h('input', { name: c.nombre || 'campo' + i, value: c.valor ?? '', placeholder: c.placeholder || '', autocomplete: 'off', spellcheck: false });
    fields.append(h('label', { textContent: c.etiqueta || '' }, input)); return input;
  });
  const cancelBtn = h('button', { type: 'button', textContent: 'Cancelar' }), okBtn = h('button', { type: 'submit', className: 'primary', textContent: 'Aceptar' });
  const btns = h('div', { className: 'row end' }, cancelBtn, okBtn);
  form.append(title, msg, fields, btns); d.append(form);
  d.setAttribute('aria-labelledby', title.id);
  let result, locked = bloqueado;
  const emptyVal = () => campos.length ? null : false;
  const okVal = () => campos.length ? Object.fromEntries(inputs.map(i => [i.name, i.value])) : true;
  const done = v => { result = v; if (d.open) d.close(); };
  const set = o => {
    if ('titulo' in o) title.textContent = o.titulo;
    if ('texto' in o) { msg.textContent = o.texto; msg.hidden = !o.texto; }
    if ('bloqueado' in o) locked = o.bloqueado;
    if ('peligro' in o) okBtn.className = o.peligro ? 'danger' : 'primary';
    if ('aceptar' in o) { okBtn.textContent = o.aceptar || ''; okBtn.hidden = !o.aceptar; }
    if ('cancelar' in o) { cancelBtn.textContent = o.cancelar || ''; cancelBtn.hidden = !o.cancelar; }
    btns.hidden = locked || (okBtn.hidden && cancelBtn.hidden); fields.hidden = !inputs.length || locked;
    d.toggleAttribute('aria-busy', locked);
    if (!locked && !btns.hidden && d.open) (okBtn.hidden ? cancelBtn : okBtn).focus();
  };
  set({ titulo, texto, aceptar, cancelar, peligro, bloqueado });
  form.onsubmit = e => { e.preventDefault(); if (!locked) done(okVal()); };
  cancelBtn.onclick = () => done(emptyVal());
  d.addEventListener('cancel', e => { e.preventDefault(); if (!locked) done(emptyVal()); }); // Esc
  d.addEventListener('click', e => { if (e.target === d && !locked) done(emptyVal()); });
  const p = new Promise(resolve => d.addEventListener('close', () => {
    d.remove(); if (origin?.isConnected) origin.focus();
    resolve(result === undefined ? emptyVal() : result);
  }, { once: true }));
  document.body.append(d); d.showModal();
  (inputs[0] || (btns.hidden ? null : cancelBtn.hidden ? okBtn : peligro ? cancelBtn : okBtn))?.focus();
  inputs[0]?.select();
  p.set = set; p.close = v => done(v === undefined ? emptyVal() : v);
  return p;
}
const askConfirm = (text, { title = '¿Seguro?', ok = 'Aceptar' } = {}) => uiDialog({ titulo: title, texto: text, aceptar: ok, peligro: /^(Quitar|Borrar|Reiniciar)/.test(ok) });
el('rooms-toggle').onclick = () => {
  const open = el('room-list').parentElement.classList.toggle('open');
  el('rooms-toggle').setAttribute('aria-expanded', open); el('rooms-toggle').textContent = open ? 'Salas ▴' : 'Salas ▾';
};
// --- paneles contraíbles: el estado se guarda aparte para ventana ancha y estrecha (en estrecha empiezan contraídos)
const narrowMq = matchMedia('(max-width: 1000px)');
const foldKey = () => narrowMq.matches ? 'mesa-fold-narrow' : 'mesa-fold';
const foldState = () => { try { return JSON.parse(localStorage.getItem(foldKey())) || {}; } catch { return {}; } };
function setFold(name, open, save = false) {
  const head = document.querySelector(`[data-fold-head="${name}"]`); if (!head) return;
  const btn = head.querySelector('.fold-btn'), body = document.getElementById(btn.getAttribute('aria-controls'));
  btn.setAttribute('aria-expanded', open); body.hidden = !open; head.parentElement.classList.toggle('folded', !open);
  if (save) { const st = foldState(); st[name] = open; try { localStorage.setItem(foldKey(), JSON.stringify(st)); } catch { /* sin almacenamiento: solo en memoria */ } }
}
function applyFolds() {
  const st = foldState();
  for (const head of document.querySelectorAll('[data-fold-head]')) {
    const n = head.dataset.foldHead, btn = head.querySelector('.fold-btn');
    setFold(n, n in st ? st[n] : n === 'usage' ? false : !narrowMq.matches); // Tokens empieza plegado: una sola cifra
    if (n === 'rooms') btn.disabled = narrowMq.matches; // en estrecha las salas las abre la barra «Salas ▾»
  }
  if (lastPending) setFold('approvals', true); // con algo pendiente, Aprobaciones nunca queda oculta
}
for (const btn of document.querySelectorAll('[data-fold-head] .fold-btn')) btn.onclick = () => setFold(btn.closest('[data-fold-head]').dataset.foldHead, btn.getAttribute('aria-expanded') !== 'true', true);
narrowMq.addEventListener('change', applyFolds);
applyFolds();
// Agentes: compactos (solo nombre) o con detalle; se recuerda en localStorage.
const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* solo en memoria */ } };
function setAgentsDetail(on, save = false) {
  el('agents-mode').setAttribute('aria-expanded', on); el('agents').classList.toggle('detail', on);
  if (save) lsSet('mesa-agents-detail', on ? '1' : '0');
}
setAgentsDetail(lsGet('mesa-agents-detail', '0') === '1');
el('agents-mode').onclick = () => setAgentsDetail(el('agents-mode').getAttribute('aria-expanded') !== 'true', true);
// Tokens plegado: una cifra que cambia en ciclo al pulsarla.
const USAGE_MODES = ['session', 'cost', 'avg'];
let usageMode = USAGE_MODES.includes(lsGet('mesa-usage-mode')) ? lsGet('mesa-usage-mode') : 'session';
let usageCycle = {};
function drawCycle() {
  const [v, l] = usageCycle[usageMode] || ['—', ''];
  el('u-cycle-val').textContent = v; el('u-cycle-lbl').textContent = l;
  el('u-cycle').setAttribute('aria-label', `${l}: ${v}. Pulsa para cambiar de valor`);
}
el('u-cycle').onclick = () => { usageMode = USAGE_MODES[(USAGE_MODES.indexOf(usageMode) + 1) % USAGE_MODES.length]; lsSet('mesa-usage-mode', usageMode); drawCycle(); };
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
  if (ev.type === 'message') { room.messages.push(ev.message); drawMessage(ev.message, true); if (ev.message.kind === 'approval') refreshRoom(); if (el('modal-history').open) { clearTimeout(histTimer); histTimer = setTimeout(drawHistory, 500); } }
  else if (ev.type === 'status') { room.running = ev.running; room.status = ev.status; drawRun(); if (!ev.running) loadRooms(); }
  else if (ev.type === 'room') { const { messages } = room; room = { ...ev.room, messages }; drawAgents(); drawApprovals(); drawSettings(); drawRun(); drawUsage(); drawFiles(); }
else if (ev.type === 'draft') drawDraft(ev.draft);
  else if (ev.type === 'usage') { room.usage = ev.usage; drawUsage(); }
}

// --- consumo de tokens -----------------------------------------------------
const tok = n => new Intl.NumberFormat('es-MX', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const num = v => (Number.isFinite(v) && v > 0 ? v : 0);
const exactFmt = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 0 });
let usageExact = lsGet('mesa-usage-exact', '0') === '1';
const fmtN = n => usageExact ? exactFmt.format(Math.round(n)) : tok(n); // cifra corta o exacta según el modo global
// Cualquier cifra con [data-num] alterna corto/exacto en todo el panel.
function toggleExact() {
  usageExact = !usageExact; lsSet('mesa-usage-exact', usageExact ? '1' : '0');
  if (room?.usage?.total) drawUsage();
  drawAllUsageRows();
}
document.addEventListener('click', e => { if (e.target.closest?.('[data-num]')) toggleExact(); });
// Globo propio para filas de agente y de sala (sustituye al title nativo): hover/foco, Esc y salir lo cierran.
const rowTip = () => el('row-tip');
let rowTipFor = null;
function showRowTip(li) {
  const t = rowTip(), rows = li._tip; if (!t || !rows) return;
  hideUsageTip();
  t.replaceChildren(...rows.map(([k, label, v]) => k === 'warn' ? h('div', { className: 'ut-row ut-warn', textContent: '⚠ ' + label }) : k === 'txt' ? h('div', { className: 'ut-row', textContent: label }) : utRow(k, label, v)));
  if (!t.matches(':popover-open')) t.showPopover();
  rowTipFor = li; placeTip(li, t, 'left');
}
const hideRowTip = () => { const t = rowTip(); rowTipFor = null; if (t?.matches(':popover-open')) t.hidePopover(); };
for (const [ev, fn] of [['mouseover', e => { const li = e.target.closest?.('li[data-tip]'); if (li && li !== rowTipFor) showRowTip(li); }],
  ['mouseout', e => { const li = e.target.closest?.('li[data-tip]'); if (li && !li.contains(e.relatedTarget) && !li.matches(':focus-within')) hideRowTip(); }],
  ['focusin', e => { const li = e.target.closest?.('li[data-tip]'); if (li && e.target.matches(':focus-visible')) showRowTip(li); }],
  ['focusout', e => { if (e.target.closest?.('li[data-tip]')) hideRowTip(); }],
  ['keydown', e => { if (e.key === 'Escape') hideRowTip(); }]]) document.addEventListener(ev, fn);
addEventListener('resize', hideRowTip);
addEventListener('scroll', e => { if (rowTipFor && e.target.contains?.(rowTipFor)) hideRowTip(); }, true); // el autoscroll del chat no lo cierra
// Repinta una lista de filas con globo conservando foco y globo abierto (por data-key): el refresco cada 5 s no los pierde.
function redrawTipList(list, items) {
  const a = document.activeElement, fLi = list.contains(a) ? a.closest('li') : null, fNum = !!a?.dataset?.num;
  const fKey = fLi?.dataset.key, tKey = list.contains(rowTipFor) ? rowTipFor.dataset.key : null;
  list.replaceChildren(...items);
  const find = k => k == null ? null : items.find(li => li.dataset.key === k);
  const nf = find(fKey); if (nf) (fNum ? nf.querySelector('[data-num]') || nf : nf).focus({ preventScroll: true });
  if (tKey != null) { const nt = find(tKey); if (nt) showRowTip(nt); else hideRowTip(); }
}
// Fila con globo: li enfocable por teclado; el globo se rellena con [clave-icono, etiqueta, valor].
const tipLi = (cls, rows, ...kids) => { const li = h('li', { className: cls, tabIndex: 0 }, ...kids); li.dataset.tip = '1'; li._tip = rows; return li; };
const numBtn = text => { const b = h('button', { type: 'button', className: 'numbtn', textContent: text, ariaLabel: text + '. Pulsa para alternar cifra corta o exacta' }); b.dataset.num = '1'; return b; };
// Iconos del globo de resumen: constantes fijas (sin datos del usuario), por eso se pueden insertar como HTML.
const UT_ICONS = {
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  down: '<path d="M12 4v14M6 12l6 6 6-6"/>',
  cache: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
  up: '<path d="M12 20V6M6 12l6-6 6 6"/>',
  coin: '<circle cx="12" cy="12" r="9"/><path d="M14.5 9.2c-.5-.8-1.4-1.2-2.5-1.2-1.4 0-2.5.7-2.5 1.800 0 2.600 5 1.200 5 3.800 0 1.100-1.100 1.900-2.500 1.900-1.200 0-2.200-.5-2.700-1.400M12 6.500V8M12 16v1.500"/>'
};
const utIcon = k => { const s = h('span', { className: 'ut-ico ' + k }); s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${UT_ICONS[k]}</svg>`; return s; };
const utRow = (k, label, value) => h('div', { className: 'ut-row' }, utIcon(k), h('span', { className: 'ut-lbl', textContent: label }), h('b', { textContent: value }));
function drawUsageTip(s, since, total, cost) {
  const t = el('usage-tip'), money = v => '$' + v.toFixed(2);
  const rows = (x, c) => [utRow('down', 'Entrada', exactFmt.format(num(x.input))), utRow('cache', 'Caché', exactFmt.format(num(x.cached))), utRow('up', 'Salida', exactFmt.format(num(x.output))), ...(c ? [utRow('coin', 'Coste', money(c))] : [])];
  const blocks = [];
  if (s) blocks.push(h('section', { className: 'ut-block' }, h('div', { className: 'ut-h' }, utIcon('clock'), h('span', { textContent: 'Sesión' }), ...(since ? [h('small', { textContent: 'desde ' + since })] : [])), ...rows(s, num(s.costUsd))));
  blocks.push(h('section', { className: 'ut-block' }, h('div', { className: 'ut-h' }, h('span', { textContent: 'Sala' })), ...rows(total, cost)));
  t.replaceChildren(...blocks);
}
function drawStats() {
  const u = usageStats; if (!u) return;
  const f = fmtN;
  el('u-session').textContent = f(u.sUsed);
  el('u-cost').textContent = u.sCost ? '$' + u.sCost.toFixed(usageExact ? 4 : 2) : '—';
  el('u-avg').textContent = u.avg ? f(u.avg) : '—';
  el('u-stats').classList.toggle('exact', usageExact);
  for (const b of el('u-stats').children) b.setAttribute('aria-pressed', usageExact);
}
let usageStats = null;
function drawUsage() {
  const u = room?.usage, box = el('usage');
  if (!u?.total) { box.hidden = true; hideUsageTip(); return; }
  box.hidden = false;
  const used = num(u.total.input) + num(u.total.output); // la caché va aparte: cuesta mucho menos
  const budget = num(u.budget); // sin presupuesto: no hay porcentaje
  const cost = num(u.total.costUsd);
  const s = u.session && typeof u.session === 'object' ? u.session : null;
  const sUsed = s ? num(s.input) + num(s.output) : 0, sCost = s ? num(s.costUsd) : cost;
  const calls = Array.isArray(u.calls) ? u.calls.filter(c => c && num(c.input) > 0) : []; // entrada sin caché
  const avg = calls.length ? calls.reduce((a, c) => a + num(c.input), 0) / calls.length : 0;
  usageStats = { sUsed, sCost, avg }; drawStats();
  usageCycle = { session: [fmtN(sUsed), 'sesión'], cost: [sCost ? '$' + sCost.toFixed(2) : '—', 'coste'], avg: [avg ? fmtN(avg) : '—', 'entrada/llamada'] };
  drawCycle();
  const pct = budget ? sUsed / budget * 100 : 0;
  el('u-budget').hidden = !budget;
  el('usage-arc').style.width = Math.min(pct, 100).toFixed(1) + '%';
  el('u-budget').classList.toggle('amber', pct >= 75 && pct < 90); el('u-budget').classList.toggle('red', pct >= 90);
  el('usage-pct').textContent = (pct < 10 && pct > 0 ? pct.toFixed(1) : Math.round(pct)) + ' %';
  const since = s?.since != null && !Number.isNaN(new Date(s.since).getTime()) ? new Date(s.since).toLocaleString('es-MX') : '';
  el('usage-sum').textContent = `sesión ${fmtN(sUsed)}` + (budget ? ` de ${fmtN(budget)}` : '') + ` · sala ${fmtN(used)}`;
  drawUsageTip(s, since, u.total, cost);
  if (el('usage-tip').matches(':popover-open')) showUsageTip(); // si está abierto, se refresca en su sitio
  const list = el('usage-agents'), items = [];
  const entries = Object.entries(u.byAgent || {}).filter(([, e]) => e && typeof e === 'object')
    .sort(([, a], [, b]) => (num(b.input) + num(b.output)) - (num(a.input) + num(a.output)));
  const warns = entries.filter(([, e]) => e.last?.warning === true).length;
  el('usage-warn').hidden = !warns; el('usage-warn').textContent = warns > 1 ? '⚠ ' + warns : '⚠';
  for (const [id, e] of entries) {
    const name = id === '_summary' ? 'Resúmenes' : room.agents.find(a => a.id === id)?.name || e.name || id;
    const warn = e.last?.warning === true;
    const rows = [['clock', 'Turnos', exactFmt.format(num(e.turns))], ['down', 'Entrada', exactFmt.format(num(e.input))], ['cache', 'Caché', exactFmt.format(num(e.cached))], ['up', 'Salida', exactFmt.format(num(e.output))]];
    if (warn) rows.push(['warn', 'Consumo anómalo en el último turno']);
    const li = tipLi(warn ? 'warn' : '', rows, h('span', { textContent: (warn ? '⚠ ' : '') + name }), numBtn(fmtN(num(e.input) + num(e.output))));
    li.dataset.key = id; items.push(li);
  }
  redrawTipList(list, items);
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
  const now = Date.now(), list = el('lim-list'); list.replaceChildren();
  for (const [engine, name] of [['claude', 'Claude'], ['codex', 'Codex']]) { // mismo formato para los dos; solo se pintan ventanas con datos
    const v = limits[engine] || {};
    const wins = [['5 h', windowView(v.primary, v.measuredAt, now)], ['Sem', windowView(v.secondary, v.measuredAt, now)]].filter(([, w]) => w.pct != null || w.sym);
    const measured = Number.isFinite(v.measuredAt) ? 'medido ' + ago(now - v.measuredAt) : 'nunca medido';
    const row = h('div', { className: 'lim-row', title: `${name} · ${measured}` }, h('b', { textContent: name }));
    if (!wins.length) row.append(h('span', { className: 'caption none', textContent: engine === 'codex' ? 'no informa' : 'sin medir' }));
    for (const [label, w] of wins) {
      const cls = (w.cls.match(/red|amber/)?.[0] || '') + (w.cls.includes('old') ? ' old' : '');
      const pct = w.pct != null ? Math.min(Math.max(w.pct, 0), 100) : 100;
      row.append(h('span', { className: 'lim-win ' + cls, title: `${label}: ${w.text}` },
        h('small', { textContent: label }), h('i', { className: 'bar' }, h('b', { style: `width:${pct}%` })),
        h('small', { textContent: w.pct != null ? (w.text.startsWith('≥') ? '≥' : '') + Math.round(w.pct) + '%' : w.sym })));
    }
    list.append(row);
  }
}
setInterval(drawLimits, 60e3); // actualiza «hace…» y caduca ventanas reiniciadas

async function refreshRoom() { if (room) { room = await api('GET', '/api/rooms/' + room.id); drawApprovals(); drawFiles(); loadRooms(); } }

// --- dibujo --------------------------------------------------------------
function drawAll() { el('room-name').textContent = room.name; drawTimeline(); drawDraft(room.draft || null); drawAgents(); drawApprovals(); drawSettings(); drawRun(); drawUsage(); drawFiles(true); }
function drawRun() {
  el('run-status').textContent = room.running ? (room.status || 'Debatiendo…') : '';
  el('stop').hidden = !room.running;
  for (const id of ['compact-history', 'reset-history']) el(id).disabled = !!room.running;
  drawExtra();
  el('history-info').textContent = room.summary ? 'Resumen guardado (' + time(room.summary.at) + ', ' + room.summary.text.length + ' caracteres).' : 'Sin resumen: los agentes reciben el historial completo.';
}
const openChips = new Set(); // fichas de agente expandidas (sobreviven al redibujo)
function drawAgents() {
  const box = el('agents'); box.replaceChildren();
  el('agents-count').textContent = 'Agentes · ' + room.agents.length;
  for (const a of room.agents) {
    const chip = h('div', { tabIndex: 0, className: 'chip ' + a.engine + (a.active ? '' : ' off') + (a.role === 'orchestrator' ? ' orch' : '') + (a.id === speaking ? ' speaking' : ''), title: (a.persona || 'Sin rol') + '\nModelo: ' + (a.model || 'por defecto') + '\nEsfuerzo: ' + (a.effort || 'por defecto') },
      h('b', { textContent: (a.role === 'orchestrator' ? '★ ' : '') + a.name }),
      h('small', { textContent: ENG[a.engine] + ' · ' + (a.model || 'modelo por defecto') + ' · ' + (a.effort || 'esfuerzo por defecto') }));
    const toggle = h('button', { type: 'button', className: 'mini', textContent: a.active ? 'Pausar' : 'Activar' });
    toggle.onclick = guard(() => api('PATCH', `/api/rooms/${room.id}/agents/${a.id}`, { active: !a.active }));
    const edit = h('button', { type: 'button', className: 'mini', textContent: 'Rol' });
    edit.onclick = guard(async () => {
      const v = await uiDialog({ titulo: 'Editar a ' + a.name, aceptar: 'Guardar', campos: [
        { nombre: 'persona', etiqueta: 'Rol', valor: a.persona || '' },
        { nombre: 'model', etiqueta: 'Modelo (vacío = por defecto)', valor: a.model || '' }] });
      if (!v) return;
      await api('PATCH', `/api/rooms/${room.id}/agents/${a.id}`, v);
    });
    const orch = h('button', { type: 'button', className: 'mini', textContent: a.role === 'orchestrator' ? 'Quitar ★' : '★', title: 'Orquestador' });
    orch.onclick = guard(() => api('PATCH', `/api/rooms/${room.id}/agents/${a.id}`, { role: a.role === 'orchestrator' ? 'member' : 'orchestrator' }));
    const del = h('button', { type: 'button', className: 'mini', textContent: '✕', title: 'Quitar de la sala' });
    del.onclick = guard(async () => { if (await askConfirm('Dejará de participar en la sala.', { title: '¿Quitar a ' + a.name + '?', ok: 'Quitar' })) await api('DELETE', `/api/rooms/${room.id}/agents/${a.id}`); });
    chip.dataset.id = a.id;
    chip.setAttribute('aria-expanded', String(openChips.has(a.id)));
    if (openChips.has(a.id)) chip.classList.add('open');
    const flip = () => { const on = !openChips.has(a.id); on ? openChips.add(a.id) : openChips.delete(a.id); chip.classList.toggle('open', on); chip.setAttribute('aria-expanded', String(on)); };
    chip.onclick = e => { if (!e.target.closest('button')) flip(); };
    chip.onkeydown = e => { if (e.target === chip && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); flip(); } };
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
// --- formato automático del chat (solo nodos DOM con textContent; nunca innerHTML) ---
function roleClass(agentId, human) {
  if (human) return 'role-persona';
  const a = room?.agents?.find(x => x.id === agentId);
  if (!a) return 'role-sys';
  if (a.role === 'orchestrator') return 'role-orq';
  return /revis|review/i.test(a.persona || '') ? 'role-rev' : 'role-impl';
}
function mentionFor(name) {
  const n = name.toLowerCase();
  if (n === 'persona') return 'human';
  const a = room?.agents?.find(x => x.name.toLowerCase() === n) || (n === 'orquestador' ? room?.agents?.find(x => x.role === 'orchestrator') : null);
  return a ? a.engine : null;
}
// ** y * solo abren tras inicio/espacio/apertura (no en globs como src/**/*.ts ni Bash(x:*)) y cierran pegados al texto.
const INLINE = /`([^`\n]+)`|(?<![^\s(\[{"'¿¡])\*\*(?=\S)(.+?)(?<=\S)\*\*(?!\*)(?![\p{L}\p{N}_])|(?<![^\s(\[{"'¿¡])\*(?![\s*])([^*\n]*?[^\s*])\*(?![\p{L}\p{N}_*])|\[(CONSENSO|PASO)\]|(?<![\p{L}\p{N}_.])@([\p{L}\p{N}_-]+)/gu;
function inlineNodes(text) {
  // matchAll clona la regex: la llamada recursiva (negrita/cursiva) no pisa el lastIndex de esta (antes: bucle infinito)
  const out = []; let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const eng = m[5] ? mentionFor(m[5]) : null;
    if (m[5] && !eng) continue;   // @alguien desconocido: se queda como texto
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] != null) out.push(h('code', { textContent: m[1] }));
    else if (m[2] != null) out.push(h('strong', {}, ...inlineNodes(m[2])));
    else if (m[3] != null) out.push(h('em', {}, ...inlineNodes(m[3])));
    else if (m[4]) out.push(h('span', { className: 'pill-dir ' + m[4].toLowerCase(), textContent: m[4] }));
    else out.push(h('span', { className: 'mention ' + eng, textContent: '@' + m[5] }));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
const DIRS = { ENCARGAR: '➜', INVOCAR: '✦', RETIRAR: '⊖', APROBAR: '⚠' };
const DIR_START = /^\s*\[(ENCARGAR|INVOCAR|RETIRAR|APROBAR)\b/i;
// Busca el ']' de cierre (fuera de comillas "…" o '…' tras '=') desde la línea i; devuelve el índice de línea final o -1.
function directiveEnd(lines, i) {
  let q = '', prev = '', depth = 0;
  for (let j = i; j < Math.min(lines.length, i + 40); j++) {
    const s = lines[j];
    for (let k = 0; k < s.length; k++) {
      const c = s[k];
      if (q) { if (c === q && s[k - 1] !== '\\') q = ''; }
      else if (c === '"' || (c === "'" && (s[k - 1] === '=' || (k === 0 && prev === '='))) ) q = c;
      else if (c === '[') depth++;
      else if (c === ']' && --depth === 0) return { line: j, col: k };
    }
    prev = s.at(-1) || '';
  }
  return -1;
}
function directiveCard(src) {
  const m = /^\[\s*(\w+)\s*:?\s*([\s\S]*)\]$/.exec(src.trim());
  const kind = m[1].toUpperCase(), rest = m[2];
  const card = h('div', { className: 'dir dir-' + kind.toLowerCase() }, h('span', { className: 'dir-icon', textContent: DIRS[kind], ariaHidden: 'true' }), h('b', { className: 'dir-kind', textContent: kind }));
  const body = h('div', { className: 'dir-fields' });
  const re = /([\p{L}_][\p{L}\p{N}_-]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^\s\]]+))/gu;
  let f, any = false, left = rest;
  // APROBAR es texto libre (p. ej. Bash(git -c user.name=x commit:*)): no se trocea en campos.
  while (kind !== 'APROBAR' && (f = re.exec(rest))) {
    any = true; left = left.replace(f[0], '');
    const key = f[1], val = (f[2] ?? f[3] ?? f[4]).replace(/\\(["'\\])/g, '$1');
    if (val.length > 100 || val.includes('\n')) {
      body.append(h('details', { className: 'dir-long' }, h('summary', {}, h('span', { className: 'dir-key', textContent: key }), ' ' + val.slice(0, 70).replace(/\s+/g, ' ') + '…'), h('div', { className: 'dir-val', textContent: val })));
    } else body.append(h('div', { className: 'dir-row' }, h('span', { className: 'dir-key', textContent: key }), h('span', { className: 'dir-val', textContent: val })));
  }
  left = left.trim();
  if (left) body.append(h('div', { className: 'dir-row' }, h('span', { className: 'dir-val', textContent: left })));
  if (any || left) card.append(body);
  return card;
}
function renderRich(text) {
  const frag = document.createDocumentFragment();
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const BLOCK = /^\s*(```|#{1,6}\s|[-*]\s+\S|\d+[.)]\s+\S)/;
  let i = 0;
  while (i < lines.length) {
    const ln = lines[i];
    if (!ln.trim()) { i++; continue; }
    if (/^\s*```/.test(ln)) {
      const buf = []; i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      frag.append(h('pre', {}, h('code', { textContent: buf.join('\n') })));
      continue;
    }
    const hd = /^(#{1,6})\s+(.*)$/.exec(ln.trim());
    if (hd) { frag.append(h('h' + Math.min(6, hd[1].length + 2), { className: 'rich-h' }, ...inlineNodes(hd[2]))); i++; continue; }
    if (DIR_START.test(ln)) {
      const end = directiveEnd(lines, i);
      if (end !== -1) {
        const src = lines.slice(i, end.line + 1); src[src.length - 1] = src.at(-1).slice(0, end.col + 1);
        const tail = lines[end.line].slice(end.col + 1);
        frag.append(directiveCard(src.join('\n')));
        i = end.line + 1;
        if (tail.trim()) lines.splice(i, 0, tail);
        continue;
      }
    }
    const ul = /^\s*[-*]\s+\S/.test(ln), ol = /^\s*\d+[.)]\s+\S/.test(ln);
    if (ul || ol) {
      const list = h(ol ? 'ol' : 'ul', {}); const mark = ol ? /^\s*\d+[.)]\s+/ : /^\s*[-*]\s+/;
      if (ol) { const n = parseInt(ln, 10); if (n > 1) list.start = n; }
      while (i < lines.length && mark.test(lines[i]) && (ol || !/^\s*\*\*/.test(lines[i]))) {
        const li = h('li', {}, ...inlineNodes(lines[i].replace(mark, ''))); i++;
        while (i < lines.length && lines[i].trim() && /^\s{2,}\S/.test(lines[i]) && !mark.test(lines[i])) { li.append(h('br'), ...inlineNodes(lines[i].trim())); i++; }
        list.append(li);
      }
      if (list.childElementCount) { frag.append(list); continue; }
    }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !(buf.length && (BLOCK.test(lines[i]) || DIR_START.test(lines[i])))) buf.push(lines[i++]);
    if (!buf.length) { buf.push(lines[i++]); }
    const p = h('p', {});
    buf.forEach((s, k) => { if (k) p.append(h('br')); p.append(...inlineNodes(s)); });
    frag.append(p);
  }
  return frag;
}
// Caché por id de mensaje: drawTimeline repinta todo el historial; se clona el formato ya calculado.
// La clave incluye texto y agentes (las menciones dependen de nombres y motores).
const richCache = new Map();
function richFor(m) {
  const key = m.text + '\u0000' + (room?.agents || []).map(a => a.name + ':' + a.engine + ':' + a.role + ':' + (a.persona || '')).join('|');
  let c = m.id != null && richCache.get(m.id);
  if (!c || c.key !== key) {
    c = { key, frag: renderRich(m.text) };
    if (m.id != null) { richCache.delete(m.id); richCache.set(m.id, c); if (richCache.size > 2000) richCache.delete(richCache.keys().next().value); }
  }
  return c.frag.cloneNode(true);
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
  else node = h('article', { className: 'message ' + (m.role === 'human' ? 'human' : m.engine) + ' ' + roleClass(m.agentId, m.role === 'human') },
    h('header', {}, h('b', { textContent: m.name }), h('small', { textContent: (m.engine ? ENG[m.engine] + (m.model ? ' · ' + m.model : '') + ' · ' : '') + time(m.at) })),
    h('div', { className: 'body rich' }, richFor(m)), attachmentsView(m));
  if (m.id) node.dataset.mid = m.id;
  if (live) node.classList.add('live');
  // Respuesta de un agente en vivo: ocupa el sitio de su borrador y termina de escribirse desde donde iba.
  const draft = live && m.role === 'agent' ? [draftNode, endingDraft].find(d => d?.dataset.agent === m.agentId) : null;
  if (draft) { draft.dataset.final = '1'; if (draft === draftNode) draftNode = null; if (draft === endingDraft) endingDraft = null; }
  if (live && m.role === 'agent' && m.kind !== 'pass') {
    const body = node.querySelector('.body'); body.classList.remove('rich'); body.textContent = draft?.querySelector('.body')?.textContent || '';
    if (draft) { node.classList.remove('live'); draft.replaceWith(node); } else log.append(node);
    typeInto(body, m.text);
  } else { draft?.remove(); log.append(node); }
  if (!live || stick) log.scrollTop = log.scrollHeight;
}

// --- en vivo: borrador que se va escribiendo ------------------------------
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const animOff = () => calm.matches || document.documentElement.dataset.anim === 'off';
// --- apariencia: paleta, fondo y animaciones (theme.js aplica lo guardado antes de pintar) ---
{
  const root = document.documentElement, pop = el('look-pop'), btn = el('look-btn');
  const sync = () => {
    for (const [name, key] of [['look-palette', 'palette'], ['look-bg', 'bg']])
      for (const r of pop.querySelectorAll(`input[name=${name}]`)) r.checked = r.value === root.dataset[key];
    el('look-anim').checked = root.dataset.anim !== 'off';
  };
  pop.addEventListener('change', e => {
    const t = e.target;
    if (t.name === 'look-palette') { root.dataset.palette = t.value; lsSet('mesa-palette', t.value); }
    else if (t.name === 'look-bg') { root.dataset.bg = t.value; lsSet('mesa-bg', t.value); }
    else if (t.id === 'look-anim') { root.dataset.anim = t.checked ? 'on' : 'off'; lsSet('mesa-anim', root.dataset.anim); }
  });
  let closedAt = 0; // el clic en el botón con el popover abierto lo cierra por "clic fuera" justo antes: no reabrir
  btn.onclick = () => {
    if (pop.matches(':popover-open')) { pop.hidePopover(); return; }
    if (performance.now() - closedAt < 250) return;
    hideAllInfo(); sync(); pop.showPopover();
    const b = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(b.right - w, innerWidth - w - 8)) + 'px';
    pop.style.top = Math.max(8, Math.min(b.bottom + 6, innerHeight - h - 8)) + 'px';
    (pop.querySelector('input:checked') || pop.querySelector('input')).focus();
  };
  pop.addEventListener('toggle', e => { if (e.newState === 'closed') closedAt = performance.now(); btn.setAttribute('aria-expanded', e.newState === 'open'); if (e.newState === 'closed' && pop.contains(document.activeElement)) btn.focus(); });
  // foco atrapado: Tab/Shift+Tab giran dentro del popover (Esc y clic fuera cierran por ser popover="auto")
  pop.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const f = [...pop.querySelectorAll('input')].filter(i => !i.disabled && (i.type !== 'radio' || i.checked || !pop.querySelector(`input[name=${i.name}]:checked`)));
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
}
let draftNode = null, endingDraft = null, speaking = null;
const typers = new WeakMap();
// Avanza el texto visible hacia `target` a un ritmo que acelera cuanto más falta (no se queda atrás en respuestas largas).
function typeInto(div, target) {
  let t = typers.get(div);
  if (!t) typers.set(div, t = { shown: div.textContent, target: '', raf: 0 });
  t.target = target;
  if (!target.startsWith(t.shown)) { const s = t.shown.trimStart(); t.shown = target.startsWith(s) ? s : ''; }
  // Texto plano mientras se escribe; al terminar, un mensaje definitivo (no borrador) se sustituye por su versión formateada.
  const settle = () => {
    div.classList.remove('caret');
    if (div.closest('.draft')) { div.classList.remove('rich'); div.textContent = t.target; return; }
    // Si la persona tiene texto seleccionado dentro, no se reemplaza hasta que lo suelte (perdería la selección).
    const sel = getSelection();
    if (sel && !sel.isCollapsed && (div.contains(sel.anchorNode) || div.contains(sel.focusNode))) { setTimeout(() => { if (!t.raf && div.isConnected) settle(); }, 800); return; }
    // Conserva la distancia al final del chat para que el cambio de altura no haga saltar la vista.
    const log = el('timeline'), fromEnd = log.scrollHeight - log.scrollTop;
    div.replaceChildren(renderRich(t.target)); div.classList.add('rich');
    if (div.getBoundingClientRect().top < log.getBoundingClientRect().top) log.scrollTop = log.scrollHeight - fromEnd;
  };
  if (animOff() || document.hidden) { t.shown = target; settle(); return; }
  const step = () => {
    const log = el('timeline'), stick = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    const left = t.target.length - t.shown.length;
    if (left <= 0) { t.raf = 0; settle(); }
    else { div.classList.remove('rich'); t.shown = t.target.slice(0, t.shown.length + Math.max(2, Math.ceil(left / 25))); div.textContent = t.shown; div.classList.add('caret'); t.raf = requestAnimationFrame(step); }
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
    draftNode = h('article', { className: 'message draft live ' + d.engine + ' ' + roleClass(d.agentId), ariaBusy: 'true' },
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
  const before = lastRoomId === room.id ? lastPending : 0;
  lastRoomId = room.id; lastPending = pending.length;
  if (pending.length > before) setFold('approvals', true); // llega una petición: se despliega sola (sin guardar)
  const box = el('approvals'); box.replaceChildren();
  if (!pending.length) box.append(h('p', { className: 'caption none', textContent: 'Nada pendiente.' }));
  for (const p of pending) {
    const note = h('input', { placeholder: 'Nota (opcional)' });
    const ok = h('button', { type: 'button', className: 'primary', textContent: 'Aprobar' }), no = h('button', { type: 'button', className: 'danger', textContent: 'Rechazar' });
    const go = approve => guard(() => api('POST', `/api/rooms/${room.id}/approvals/${p.id}`, { approve, note: note.value }).then(refreshRoom));
    ok.onclick = go(true); no.onclick = go(false);
    box.append(h('div', { className: 'card' },
      h('b', { textContent: p.agentName }), h('p', { textContent: p.request }),
      p.sensitive.length ? h('p', { className: 'warn', textContent: 'Sensible: ' + p.sensitive.join(', ') }) : null,
      p.reason ? h('p', { className: 'caption', textContent: p.reason }) : null,
      note, h('div', { className: 'row' }, ok, no)));
  }
  if (el('modal-history').open) drawHistory();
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
  el('s-budget').value = room.usage?.budget || '';
  el('s-profile').value = room.profile; el('s-notify').checked = room.notify;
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
// --- proyectos -----------------------------------------------------------
let projects = [];
const loadProjects = async () => { const l = await api('GET', '/api/projects'); projects = Array.isArray(l) ? l : []; return projects; };
function showProjectPath() {
  const p = projects.find(x => x.id === el('new-room-project').value);
  el('new-room-path').textContent = p ? 'Ruta: ' + p.workspace : 'Se usa la carpeta predeterminada de la app.';
}
function fillProjectSelect(keep) {
  const sel = el('new-room-project');
  sel.replaceChildren(h('option', { value: '', textContent: 'Carpeta predeterminada' }), ...projects.map(p => h('option', { value: p.id, textContent: p.name })));
  sel.value = projects.some(p => p.id === keep) ? keep : '';
  showProjectPath();
}
el('new-room-project').onchange = showProjectPath;
let creatingRoom = false;
// Crear queda bloqueado mientras carga el catálogo y si la carga falla (no se usa un catálogo obsoleto); «Reintentar» recarga.
let catalogSeq = 0;
async function loadRoomCatalog() {
  const seq = ++catalogSeq;
  el('new-room-error').textContent = ''; el('new-room-retry').hidden = true; el('new-room-submit').disabled = true;
  el('new-room-project').disabled = true; el('new-room-path').textContent = 'Cargando proyectos…';
  try {
    await loadProjects();
    if (seq !== catalogSeq) return;
    el('new-room-project').disabled = false; fillProjectSelect(el('new-room-project').value);
    el('new-room-submit').disabled = creatingRoom;
  } catch (e) {
    if (seq !== catalogSeq) return;
    fillProjectSelect(''); el('new-room-project').disabled = true;
    el('new-room-path').textContent = 'Catálogo de proyectos no disponible.';
    el('new-room-error').textContent = 'No se pudieron cargar los proyectos: ' + e.message;
    el('new-room-retry').hidden = false;
  }
}
el('new-room-retry').onclick = loadRoomCatalog;
el('new-room-btn').onclick = () => {
  el('new-room-name').value = ''; el('new-room-orch').value = 'claude';
  document.querySelector('input[name="new-room-team"][value="auto"]').checked = true;
  projects = []; fillProjectSelect('');
  el('modal-room').showModal(); el('new-room-name').focus();
  loadRoomCatalog();
};
el('new-room').onsubmit = async e => {
  e.preventDefault();
  if (creatingRoom || el('new-room-submit').disabled) return;
  creatingRoom = true; el('new-room-submit').disabled = true; el('new-room-error').textContent = '';
  try {
    const projectId = el('new-room-project').value;
    const r = await api('POST', '/api/rooms', { name: el('new-room-name').value, orchestrator: el('new-room-orch').value, team: document.querySelector('input[name="new-room-team"]:checked').value, ...(projectId ? { projectId } : {}) });
    el('modal-room').close(); await openRoom(r.id);
  } catch (err) { el('new-room-error').textContent = err.message; } // el diálogo sigue abierto
  finally { creatingRoom = false; el('new-room-submit').disabled = false; } // solo se pudo enviar con el catálogo cargado
};
// Administración global: añadir y editar (sin borrar). Disponible aunque no haya sala abierta.
let editingProject = null, savingProject = false;
function resetProjectForm() {
  editingProject = null; el('proj-name').value = ''; el('proj-path').value = ''; el('proj-error').textContent = '';
  el('proj-form-title').textContent = 'Añadir proyecto'; el('proj-submit').textContent = 'Añadir'; el('proj-cancel').hidden = true;
}
function drawProjects() {
  const ul = el('proj-list');
  if (!projects.length) return ul.replaceChildren(h('li', { className: 'caption', textContent: 'Aún no hay proyectos.' }));
  ul.replaceChildren(...projects.map(p => {
    const b = h('button', { type: 'button', textContent: 'Editar', ariaLabel: 'Editar ' + p.name });
    b.disabled = savingProject;
    b.onclick = () => {
      if (savingProject) return;
      editingProject = p.id; el('proj-name').value = p.name; el('proj-path').value = p.workspace; el('proj-error').textContent = '';
      el('proj-form-title').textContent = 'Editar proyecto'; el('proj-submit').textContent = 'Guardar'; el('proj-cancel').hidden = false; el('proj-name').focus();
    };
    return h('li', { className: 'proj-item' }, h('div', { className: 'proj-info' }, h('b', { textContent: p.name }), h('span', { className: 'caption path', textContent: p.workspace })), b);
  }));
}
el('projects-btn').onclick = async () => {
  resetProjectForm(); drawProjects(); el('modal-projects').showModal();
  try { await loadProjects(); drawProjects(); } catch (e) { el('proj-error').textContent = 'No se pudo cargar el catálogo: ' + e.message; }
};
el('proj-cancel').onclick = () => { if (!savingProject) resetProjectForm(); };
function setSavingProject(on) {
  savingProject = on; el('proj-submit').disabled = on; el('proj-cancel').disabled = on;
  el('proj-list').querySelectorAll('button').forEach(b => { b.disabled = on; });
}
el('proj-form').onsubmit = async e => {
  e.preventDefault();
  if (savingProject) return;
  setSavingProject(true); el('proj-error').textContent = '';
  let saved;
  try {
    const body = { name: el('proj-name').value.trim(), workspace: el('proj-path').value.trim() };
    saved = await api(editingProject ? 'PATCH' : 'POST', editingProject ? '/api/projects/' + encodeURIComponent(editingProject) : '/api/projects', body);
  } catch (err) { el('proj-error').textContent = err.message; setSavingProject(false); return; } // conserva lo escrito
  // Guardado confirmado: se aplica la respuesta y se limpia el formulario antes de cualquier recarga.
  if (saved && saved.id) projects = projects.some(x => x.id === saved.id) ? projects.map(x => x.id === saved.id ? saved : x) : [...projects, saved];
  resetProjectForm(); setSavingProject(false); drawProjects();
  try { await loadProjects(); drawProjects(); } catch (err) { el('proj-error').textContent = 'Guardado, pero no se pudo refrescar el catálogo: ' + err.message; }
};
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
// --- archivos de la sala: miniaturas (panel y chat) y visor modal. Solo nodos DOM con textContent/atributos. ---
const fileKind = t => /^image\//.test(t || '') ? 'img' : /^video\//.test(t || '') ? 'vid' : 'other';
const fileExt = n => { const e = String(n || '').includes('.') ? String(n).split('.').pop() : ''; return (e || 'FILE').slice(0, 4).toUpperCase(); };
const fileSize = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : (n ? fmtN(n) + ' B' : '');
const fileBy = u => u.by || 'human'; // sin autor: la Persona
const fileAgent = u => room.agents.find(a => a.id === u.by || a.name === u.by); // el servidor guarda el nombre
const fileAuthor = u => fileBy(u) === 'human' ? 'Tú' : fileAgent(u)?.name || u.by || 'Agente';
const fileMsgId = u => u.msgId || room.messages.find(m => m.attachments?.some(a => (typeof a === 'string' ? a : a.id) === u.id))?.id || '';
function fileThumb(u, big) {
  const url = attUrl(room.id, u.id), k = fileKind(u.type);
  if (k === 'img') return h('img', { src: url, alt: '', loading: 'lazy' });
  if (k === 'vid') return h('video', { src: url, preload: 'metadata', muted: true, tabIndex: -1, ariaHidden: 'true' });
  return h('span', { className: 'f-card' }, h('b', { textContent: fileExt(u.name) }), big ? h('small', { textContent: fileSize(u.size) }) : null);
}
const viewer = { item: null, opener: null };
function openViewer(u, opener) {
  viewer.item = u; viewer.opener = opener || null;
  const url = attUrl(room.id, u.id), k = fileKind(u.type), box = el('fv-media');
  el('fv-title').textContent = u.name || 'Archivo';
  el('fv-meta').textContent = [fileAuthor(u), u.type, fileSize(u.size)].filter(Boolean).join(' · ');
  box.replaceChildren(k === 'img' ? h('img', { src: url, alt: u.name || '' })
    : k === 'vid' ? h('video', { src: url, controls: true, preload: 'metadata' })
    : h('a', { href: url, download: u.name || '', className: 'f-dl', textContent: 'Descargar ' + (u.name || 'archivo') }));
  el('fv-goto').hidden = !fileMsgId(u);
  el('modal-viewer').showModal();
  el('fv-goto').hidden ? box.querySelector('a, video')?.focus() : el('fv-goto').focus();
}
el('modal-viewer').addEventListener('close', () => {
  el('fv-media').replaceChildren(); // detiene el vídeo
  const o = viewer.opener; viewer.opener = null;
  const target = o?.isConnected ? o : el('files-grid').querySelector('button');
  target?.focus();
});
el('fv-goto').onclick = () => {
  const id = fileMsgId(viewer.item || {}); el('modal-viewer').close();
  const node = id && [...el('timeline').querySelectorAll('[data-mid]')].find(n => n.dataset.mid === id);
  if (!node) return status('Ese mensaje ya no está en el chat (quizá se resumió).');
  node.scrollIntoView({ block: 'center', behavior: animOff() ? 'auto' : 'smooth' });
  node.classList.add('flash'); setTimeout(() => node.classList.remove('flash'), 1500);
};
function attachmentsView(m) {
  if (!m.attachments?.length) return null;
  const box = h('div', { className: 'atts' });
  for (const a of m.attachments) {
    const att = { ...(typeof a === 'string' ? { id: a, name: a, type: '' } : a), msgId: m.id, by: m.role === 'human' ? 'human' : m.agentId };
    const b = h('button', { type: 'button', className: 'att-thumb ' + fileKind(att.type), title: att.name, ariaLabel: 'Ver ' + att.name }, fileThumb(att, false));
    if (fileKind(att.type) === 'other') b.append(h('span', { className: 'att-name', textContent: att.name }));
    b.onclick = () => openViewer(att, b);
    box.append(b);
  }
  return box;
}
// Panel «Archivos»: plegable (mesa-files-open), filtros en chips y rejilla.
let filesFilter = 'all', filesSig = '';
const FILE_FILTERS = [['all', 'Todos', u => true], ['mine', 'Míos', u => fileBy(u) === 'human'], ['agents', 'Agentes', u => fileBy(u) !== 'human'],
  ['img', 'Imágenes', u => fileKind(u.type) === 'img'], ['vid', 'Vídeos', u => fileKind(u.type) === 'vid'], ['other', 'Otros', u => fileKind(u.type) === 'other']];
function setFilesOpen(open, save) {
  el('files-fold').setAttribute('aria-expanded', open); el('files-body').hidden = !open; el('panel-files').classList.toggle('folded', !open);
  if (save) try { localStorage.setItem('mesa-files-open', open ? '1' : '0'); } catch { /* solo en memoria */ }
}
{ let st = null; try { st = localStorage.getItem('mesa-files-open'); } catch { /* sin almacenamiento */ }
  setFilesOpen(st === null ? !narrowMq.matches : st === '1'); }
el('files-fold').onclick = () => setFilesOpen(el('files-fold').getAttribute('aria-expanded') !== 'true', true);
function drawFiles(force) {
  const ups = room?.uploads || [];
  const sig = room ? room.id + '|' + filesFilter + '|' + ups.map(u => u.id + u.by).join(',') + '|' + room.agents.map(a => a.id + a.name).join(',') : '';
  if (!force && sig === filesSig) return; filesSig = sig;
  el('files-count').textContent = ups.length ? '(' + ups.length + ')' : '';
  const bar = el('files-filters'), grid = el('files-grid'); bar.replaceChildren(); grid.replaceChildren();
  for (const [key, label] of FILE_FILTERS) {
    const b = h('button', { type: 'button', className: 'chip-btn' + (key === filesFilter ? ' on' : ''), textContent: label, ariaPressed: String(key === filesFilter) });
    b.onclick = () => { filesFilter = key; drawFiles(true); el('files-filters').children[FILE_FILTERS.findIndex(f => f[0] === key)]?.focus(); };
    bar.append(b);
  }
  const test = FILE_FILTERS.find(f => f[0] === filesFilter)[2], shown = ups.filter(test);
  if (!shown.length) grid.append(h('p', { className: 'caption', textContent: ups.length ? 'Nada con este filtro.' : 'Aún no hay archivos.' }));
  for (const u of [...shown].reverse()) {
    const b = h('button', { type: 'button', className: 'f-item ' + fileKind(u.type), title: u.name, ariaLabel: `${u.name}, de ${fileAuthor(u)}` },
      fileThumb(u, true), h('span', { className: 'f-tag ' + roleClass(fileBy(u) === 'human' ? null : fileAgent(u)?.id, fileBy(u) === 'human'), textContent: fileAuthor(u) }));
    b.onclick = () => openViewer(u, b);
    grid.append(b);
  }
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
el('agent-btn').onclick = () => { el('agent-error').textContent = ''; el('modal-agent').showModal(); el('a-name').focus(); };
el('add-agent').onsubmit = async e => {
  e.preventDefault();
  try {
    await api('POST', `/api/rooms/${room.id}/agents`, { name: el('a-name').value.trim(), engine: el('a-engine').value, model: el('a-model').value.trim(), effort: el('a-effort').value, persona: el('a-persona').value, role: el('a-orch').checked ? 'orchestrator' : 'member' });
  } catch (err) { el('agent-error').textContent = err.message; return; } // el error se queda en la modal
  for (const id of ['a-name', 'a-model', 'a-persona']) el(id).value = ''; el('a-orch').checked = false;
  el('modal-agent').close(); status('Agente añadido.');
};
el('room-settings').onsubmit = guard(async e => {
  e.preventDefault();
  room = { ...await api('PATCH', '/api/rooms/' + room.id, {
    // workspace solo si cambia: con carpetas adicionales, el servidor revalida y daría 409 con la sala en marcha
    ...(el('s-workspace').value.trim() !== room.workspace ? { workspace: el('s-workspace').value } : {}), tools: el('s-tools').value, maxTurns: Number(el('s-turns').value), tokenBudget: el('s-budget').value ? Number(el('s-budget').value) : null, // vacío = sin límite
    profile: el('s-profile').value,
    notify: el('s-notify').checked,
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
  if (!await askConfirm('Se guarda una copia en data/archive y el chat queda vacío' + (keepSummary ? ', conservando el resumen.' : ' y sin resumen.'), { title: '¿Reiniciar «' + room.name + '»?', ok: 'Reiniciar' })) return;
  await api('POST', `/api/rooms/${room.id}/reset`, { keepSummary });
  status('Historial reiniciado.');
  await reloadRoom();
});
el('delete-room').onclick = guard(async () => {
  if (!await askConfirm('Se borra la sala y todo su historial. No se puede deshacer.', { title: '¿Borrar «' + room.name + '»?', ok: 'Borrar' })) return;
  await api('DELETE', '/api/rooms/' + room.id); room = null;
  el('room').hidden = true; el('side').hidden = true; await loadRooms();
  if (rooms[0]) openRoom(rooms[0].id);
});

// --- historial (modal): búsqueda y filtros sobre mensajes y decisiones de la sala --------
let histSeq = 0, histTimer = 0;
const HTYPE = { message: 'Mensaje', approval: 'Aprobación', task: 'Encargo', invocation: 'Invocación', call: 'Llamada' };
function fillHistoryAgents() {
  const sel = el('h-agent'), keep = sel.value, ags = room.agents || [];
  sel.replaceChildren(h('option', { value: '', textContent: 'Todos los agentes' }), ...ags.map(a => h('option', { value: a.id, textContent: a.name })));
  sel.value = ags.some(a => a.id === keep) ? keep : '';
}
async function drawHistory() {
  const seq = ++histSeq, rid = room.id;
  const p = new URLSearchParams({ limit: '100' });
  if (el('h-type').value) p.set('type', el('h-type').value);
  if (el('h-agent').value) p.set('agent', el('h-agent').value);
  if (el('h-search').value.trim()) p.set('q', el('h-search').value.trim());
  let r;
  try { r = await api('GET', `/api/rooms/${rid}/history?${p}`); } catch (e) { if (seq === histSeq) el('h-count').textContent = e.message; return; }
  if (seq !== histSeq || !room || room.id !== rid) return; // respuesta tardía
  el('h-count').textContent = r.total > r.events.length ? `Mostrando los ${r.events.length} más recientes de ${r.total}.` : `${r.total} eventos.`;
  const line = e => (e.type === 'call' && e.usage ? `${e.text} · entrada ${tok(num(e.usage.input) + num(e.usage.cached))} · salida ${tok(num(e.usage.output))}` : e.text || '')
    + (e.status ? ` [${e.status}]` : '') + (e.decidedBy ? ` (decidió ${e.decidedBy})` : '') + (e.reason ? ` — ${e.reason}` : '');
  el('h-list').replaceChildren(...(r.events.length ? r.events.map(e => { const t = line(e); return h('div', { className: 'h-item ' + e.type },
    h('small', { textContent: new Date(e.at).toLocaleString('es-MX', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) }),
    h('span', { className: 'tag', textContent: HTYPE[e.type] || e.type }), h('b', { textContent: e.agent }),
    h('p', { textContent: t.length > 400 ? t.slice(0, 400) + '…' : t })); }) : [h('p', { className: 'caption none', textContent: 'Nada coincide.' })]));
}
// Reinicio del servidor: pide confirmación, espera el 202 y sondea /api/health hasta 20 s antes de recargar.
el('restart-btn').onclick = async () => {
  const btn = el('restart-btn'), status = el('run-status');
  if (btn.disabled || !await uiDialog({ titulo: '¿Reiniciar el servidor?', texto: 'Se aplican los cambios y la página se recargará sola.', aceptar: 'Reiniciar' })) return;
  let log = 'data/server.log';
  btn.disabled = true;
  const dlg = uiDialog({ titulo: 'Reiniciando…', texto: 'Esperando a que el servidor vuelva a responder.', aceptar: null, cancelar: null, bloqueado: true });
  try { log = (await api('POST', '/api/restart', {})).log || log; }
  catch (e) { btn.disabled = false; dlg.set({ titulo: 'No se pudo reiniciar', texto: e.message, bloqueado: false, aceptar: 'Cerrar', cancelar: null, peligro: true }); return; }
  status.textContent = 'Reiniciando…';
  source?.close(); globalSource?.close();
  const until = Date.now() + 20000;
  await new Promise(r => setTimeout(r, 800)); // da tiempo a que el proceso viejo suelte el puerto
  while (Date.now() < until) {
    try { if ((await fetch('/api/health', { cache: 'no-store' })).ok) { dlg.set({ titulo: 'Servidor listo', texto: 'Recargando…' }); return location.reload(); } } catch {}
    await new Promise(r => setTimeout(r, 500));
  }
  btn.disabled = false; status.textContent = '';
  dlg.set({ titulo: 'El servidor no respondió', texto: 'No volvió en 20 s. Revisa el registro: ' + log, bloqueado: false, aceptar: 'Cerrar', cancelar: null, peligro: true });
};
el('history-btn').onclick = () => { fillHistoryAgents(); drawHistory(); el('modal-history').showModal(); el('h-search').focus(); };
el('h-search').oninput = () => { clearTimeout(histTimer); histTimer = setTimeout(drawHistory, 250); };
for (const id of ['h-type', 'h-agent']) el(id).onchange = drawHistory;

// --- reglas (modal): tabla editable o texto, con Deshacer y Guardar ----------------------
let rulesDraft = { rules: [], sensitive: [] }, rulesText = false, rulesMeta = { agents: [] };
async function loadRules() {
  const rid = room.id, d = await api('GET', `/api/rooms/${rid}/rules`);
  if (!room || room.id !== rid) return;
  rulesDraft = { rules: (d.rules || []).map(r => ({ ...r })), sensitive: (d.sensitive || []).map(s => ({ ...s })) };
}
const who = r => r.agentId ? (room.agents.find(a => a.id === r.agentId)?.name || r.agentId) : r.role ? (r.role === 'orchestrator' ? 'Orquestador' : 'Miembros') : 'Todos';
const sourceLabel = s => s === 'tabla' ? 'Tabla' : s === 'peticion' ? 'Petición' : 'Desconocido';
const whenStr = t => t ? new Date(t).toLocaleString('es-MX', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
// Texto: una regla por línea; «!» delante = rechazada
const parseAllow = t => t.split('\n').map(x => x.trim()).filter(Boolean).map(l => l.startsWith('!') ? { rule: l.slice(1).trim(), decision: 'denied' } : { rule: l, decision: 'approved' });
const mergeRules = parsed => parsed.map(p => rulesDraft.rules.find(r => r.rule === p.rule && r.decision === p.decision) || (o => ({ ...p, agentId: o?.agentId ?? null, role: o?.role ?? null }))(rulesDraft.rules.find(r => r.rule === p.rule)));
const parseSens = t => t.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const i = l.indexOf('|'); return { label: l.slice(0, i).trim(), pattern: l.slice(i + 1).trim() }; });
function drawRules() {
  el('r-error').textContent = '';
  el('r-table-box').hidden = rulesText; el('r-text-box').hidden = !rulesText;
  el('r-mode-table').setAttribute('aria-pressed', !rulesText); el('r-mode-text').setAttribute('aria-pressed', rulesText);
  if (rulesText) {
    el('s-allow').value = rulesDraft.rules.map(r => (r.decision === 'denied' ? '!' : '') + r.rule).join('\n');
    el('s-sensitive').value = rulesDraft.sensitive.map(s => s.label + ' | ' + s.pattern).join('\n');
    return;
  }
  const rows = [];
  const cell = (...k) => h('td', {}, ...k);
  rulesDraft.rules.forEach((r, i) => {
    const inp = h('input', { value: r.rule, ariaLabel: 'Regla', placeholder: 'Bash(npm run build:*)' });
    inp.oninput = () => { r.rule = inp.value; };
    const del = h('button', { type: 'button', className: 'icon-btn small', title: 'Quitar', ariaLabel: 'Quitar regla', innerHTML: X_SVG });
    del.onclick = () => { rulesDraft.rules.splice(i, 1); drawRules(); };
    const st = h('button', { type: 'button', className: 'state ' + (r.decision === 'denied' ? 'no' : 'ok'), title: 'Clic para alternar', textContent: r.decision === 'denied' ? 'Rechazada' : 'Aprobada' });
    st.onclick = () => { r.decision = r.decision === 'denied' ? 'approved' : 'denied'; drawRules(); };
    let scope = who(r);
    if (r.agentId || r.role) {
      scope = h('button', { type: 'button', title: 'Clic para aplicar a todos', textContent: who(r) + ' → Todos' });
      scope.onclick = () => { r.agentId = null; r.role = null; drawRules(); };
    }
    rows.push(h('tr', {}, cell(inp), cell(st), cell(scope), cell(sourceLabel(r.source)), cell(r.decidedBy ? r.decidedBy + (r.decidedAt ? ' · ' + whenStr(r.decidedAt) : '') : '—'), cell(del)));
  });
  rulesDraft.sensitive.forEach((s, i) => {
    const label = h('input', { value: s.label, ariaLabel: 'Etiqueta', placeholder: 'Etiqueta' }), pat = h('input', { value: s.pattern, ariaLabel: 'Patrón regex', placeholder: 'patrón regex', className: 'mono' });
    label.oninput = () => { s.label = label.value; }; pat.oninput = () => { s.pattern = pat.value; };
    const del = h('button', { type: 'button', className: 'icon-btn small', title: 'Quitar', ariaLabel: 'Quitar regla', innerHTML: X_SVG });
    del.onclick = () => { rulesDraft.sensitive.splice(i, 1); drawRules(); };
    rows.push(h('tr', {}, cell(h('div', { className: 'two' }, label, pat)), cell(h('span', { className: 'state ask', textContent: 'Pasa por mí' })), cell('Todos los agentes'), cell('Tabla'), cell('Persona'), cell(del)));
  });
  el('r-clean-legacy').hidden = !rulesDraft.rules.some(r => r.decision === 'denied' && !r.source);
  if (!rows.length) rows.push(h('tr', {}, h('td', { colSpan: 6, className: 'caption none', textContent: 'Sin reglas.' })));
  el('r-body').replaceChildren(...rows);
}
function syncRulesFromText() { if (rulesText) rulesDraft = { rules: mergeRules(parseAllow(el('s-allow').value)), sensitive: parseSens(el('s-sensitive').value) }; }
el('rules-btn').onclick = guard(async () => { rulesText = false; await loadRules(); drawRules(); el('modal-rules').showModal(); });
el('r-mode-table').onclick = () => { syncRulesFromText(); rulesText = false; drawRules(); };
el('r-mode-text').onclick = () => { rulesText = true; drawRules(); };
el('r-add-allow').onclick = () => { rulesDraft.rules.push({ rule: '', decision: 'approved', agentId: null, role: null }); drawRules(); el('r-body').querySelector('tr:last-of-type')?.scrollIntoView?.(); };
el('r-add-sens').onclick = () => { rulesDraft.sensitive.push({ label: '', pattern: '' }); drawRules(); };
el('r-clean-legacy').onclick = async () => {
  const n = rulesDraft.rules.filter(r => r.decision === 'denied' && !r.source).length;
  if (!await askConfirm(`Se quitarán ${n} rechazo(s) antiguo(s) de origen desconocido. Los rechazos añadidos desde la tabla se conservan. Los cambios sin guardar en la tabla se descartan.`, { title: 'Quitar rechazos antiguos', ok: 'Quitar' })) return;
  try {
    const d = await api('DELETE', `/api/rooms/${room.id}/rules/denied-legacy`);
    await loadRules(); drawRules(); status(`Rechazos antiguos quitados: ${d?.removed ?? 0}.`);
  } catch (e) { el('r-error').textContent = e.message; }
};
el('r-undo').onclick = guard(async () => { await loadRules(); drawRules(); });
el('r-save').onclick = async () => {
  syncRulesFromText();
  const rules = rulesDraft.rules.filter(r => r.rule.trim()).map(r => ({ ...r, rule: r.rule.trim() })), sensitive = rulesDraft.sensitive.filter(s => s.label.trim() || s.pattern.trim()).map(s => ({ label: s.label.trim(), pattern: s.pattern.trim() }));
  const bad = sensitive.find(s => !s.label || !s.pattern); if (bad) return void (el('r-error').textContent = 'Cada regla «pasa por mí» necesita etiqueta y patrón.');
  for (const s of sensitive) { try { new RegExp(s.pattern); } catch { return void (el('r-error').textContent = 'Patrón no válido: ' + s.pattern); } }
  try {
    await api('PATCH', `/api/rooms/${room.id}/rules`, { rules, sensitive });
    await loadRules(); drawRules(); el('modal-rules').close(); status('Reglas guardadas.');
  } catch (e) { el('r-error').textContent = e.message; }
};

// --- avisos del navegador (complementan las notificaciones de Windows) -----
function browserNotify(title, body) {
  if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
  new Notification(title, { body });
}
if ('Notification' in window && Notification.permission === 'default') {
  el('enable-notif').hidden = false;
  el('enable-notif').onclick = () => Notification.requestPermission().then(() => { el('enable-notif').hidden = true; });
}

// --- consumo por sala (monitor de todas las salas, sin coste de tokens) -----
async function drawAllUsage() {
  if (document.hidden) return;
  let d; try { d = await api('GET', '/api/usage'); } catch { return; }
  allUsageRooms = (d.rooms || []).filter(r => r.running || num(r.session?.input) + num(r.session?.output) + num(r.total?.input) + num(r.total?.output) > 0);
  drawAllUsageRows();
}
let allUsageRooms = [];
function drawAllUsageRows() {
  const rs = allUsageRooms;
  el('all-usage').hidden = rs.length < 2; // con una sola sala ya está el bloque «Tokens»
  redrawTipList(el('all-usage-list'), [...rs].sort((a, b) => b.running - a.running).map(r => {
    const s = r.session && typeof r.session === 'object' ? r.session : {};
    const sess = num(s.input) + num(s.output);
    const avg = r.recentAverageInput || r.averageInput, cost = s.costUsd;
    const rows = [['txt', 'Sesión de «' + r.name + '»'], ['down', 'Entrada', exactFmt.format(num(s.input))], ['cache', 'Caché', exactFmt.format(num(s.cached))], ['up', 'Salida', exactFmt.format(num(s.output))]];
    if (avg) rows.push(['down', 'Entrada media/llamada', exactFmt.format(avg)]);
    const li = tipLi(r.running ? 'live' : '', rows, h('span', { textContent: (r.running ? '● ' : '') + r.name }),
      numBtn(`${fmtN(sess)}${cost ? ' · $' + cost.toFixed(2) : ''}${avg ? ' · ⌀' + fmtN(avg) : ''}`));
    li.dataset.key = String(r.id ?? r.name); return li;
  }));
}
drawAllUsage();
setInterval(drawAllUsage, 5e3);

// --- arranque --------------------------------------------------------------
try {
  config = await api('GET', '/api/config');
  el('mode').hidden = !!config.real; if (!config.real) el('mode').textContent = 'Demo'; // en modo real no se muestra nada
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
} catch (e) { el('mode').hidden = false; el('mode').textContent = e.message; }
