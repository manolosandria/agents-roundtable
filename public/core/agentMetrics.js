// Solo cifras que el servidor informa. La caché se muestra aparte porque cuesta mucho menos.
import { formatTokens, formatWhen } from './format.js';

const DEFAULT_BUDGET = 1_000_000;
export const positive = value => (Number.isFinite(value) && value > 0 ? value : 0);
const spent = entry => positive(entry?.input) + positive(entry?.output);
const budgetOf = usage => positive(usage?.budget) || DEFAULT_BUDGET;
const sum = (list, pick) => list.reduce((total, item) => total + pick(item), 0);

export function engineMeter(room, engine) {
  if (!room) return null;
  const entries = room.agents.filter(a => a.engine === engine).map(a => room.usage?.byAgent?.[a.id]).filter(Boolean);
  const budget = budgetOf(room.usage), used = sum(entries, spent);
  return {
    used, turns: sum(entries, e => positive(e.turns)), costUsd: sum(entries, e => positive(e.costUsd)),
    budget, percent: used * 100 / budget, remaining: Math.max(budget - spent(room.usage?.total), 0),
  };
}

const levelFor = (percent, amber, red) => (percent >= red ? 'red' : percent >= amber ? 'amber' : '');
const money = value => (positive(value) ? ` · $${value.toFixed(2)}` : '');

function sessionText(session) {
  if (!session) return '';
  const cost = positive(session.costUsd) ? ` ($${session.costUsd.toFixed(2)})` : '';
  return `sesión ${formatTokens(spent(session))}${cost} · sala `;
}

const detail = e => `Entrada ${positive(e?.input)} · caché ${positive(e?.cached)} · salida ${positive(e?.output)}`;

export function roomUsageSummary(usage) {
  if (!usage?.total) return null;
  const budget = budgetOf(usage), used = spent(usage.total), percent = used / budget * 100;
  const cached = positive(usage.total.cached) ? ` · caché ${formatTokens(usage.total.cached)}` : '';
  return {
    percent, level: levelFor(percent, 75, 90),
    text: `${sessionText(usage.session)}${formatTokens(used)} de ${formatTokens(budget)} · quedan ${formatTokens(Math.max(budget - used, 0))}${cached}${money(usage.total.costUsd)}`,
    title: (usage.session ? `Sesión: ${detail(usage.session)}\nSala: ` : '') + detail(usage.total),
  };
}

const rowName = (room, id, entry) => (id === '_summary' ? 'Resúmenes' : room.agents.find(a => a.id === id)?.name || entry.name || id);

function usageRow(room, [id, entry]) {
  const name = rowName(room, id, entry);
  const warn = entry.last?.warning === true;
  const title = `${positive(entry.turns)} turnos · último: ${detail(entry.last)}` + (warn ? ' · consumo anómalo' : '');
  return { name, tokens: spent(entry), warn, title };
}

export function usageRows(room) {
  return Object.entries(room?.usage?.byAgent || {}).map(pair => usageRow(room, pair)).sort((a, b) => b.tokens - a.tokens);
}

const STATUS = { allowed: 'disponible', allowed_warning: 'cerca del límite', rejected: 'límite alcanzado' };
const STATUS_LEVEL = { rejected: 'red', allowed_warning: 'amber' };
const expired = (window, now) => Number.isFinite(window.resetsAt) && window.resetsAt <= now;
const resetText = (window, now) => (Number.isFinite(window.resetsAt) ? ' · reinicia ' + formatWhen(window.resetsAt, now) : '');

function withoutPercent(window, now) {
  const status = STATUS[window.status] || window.status || 'sin %';
  return { level: STATUS_LEVEL[window.status] || '', percent: null, text: status + resetText(window, now) };
}

// Un porcentaje viejo sirve como mínimo hasta que la ventana se reinicia.
function withPercent(window, measuredAt, now) {
  const stale = !Number.isFinite(measuredAt) || now - measuredAt > 120e3;
  const percent = Math.round(window.usedPercent);
  return {
    level: STATUS_LEVEL[window.status] || levelFor(percent, 75, 90), percent: window.usedPercent,
    text: (stale ? '≥ ' : '') + percent + ' %' + resetText(window, now),
  };
}

export function limitWindow(window, fallbackAt, now) {
  if (!window) return { level: '', percent: null, text: 'sin datos' };
  if (expired(window, now)) return { level: '', percent: null, text: 'ventana reiniciada, sin medir' };
  if (!Number.isFinite(window.usedPercent)) return withoutPercent(window, now);
  return withPercent(window, window.measuredAt ?? fallbackAt, now);
}

export function limitLines(limits, engine, now) {
  const value = limits?.[engine];
  if (!value?.primary && !value?.secondary) return null;
  return [['5 h', value.primary], ['Semana', value.secondary]]
    .map(([label, window]) => ({ label, ...limitWindow(window, value.measuredAt, now) }));
}
