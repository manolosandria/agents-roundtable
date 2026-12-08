const SCALES = [[1e6, ' M'], [1e3, ' k']];
const CLOCK = { hour: '2-digit', minute: '2-digit' };

export function formatTokens(count) {
  const [size, suffix] = SCALES.find(([size]) => count >= size) || [1, ''];
  return Math.round(count / size * 10) / 10 + suffix;
}

export const formatClock = at => new Date(at).toLocaleTimeString('es-MX', CLOCK);

const AGES = [
  [60e3, () => 'ahora'],
  [3600e3, ms => `hace ${Math.round(ms / 60e3)} min`],
  [172800e3, ms => `hace ${Math.round(ms / 3600e3)} h`],
  [Infinity, ms => `hace ${Math.round(ms / 86400e3)} d`],
];
export const formatAgo = ms => AGES.find(([limit]) => ms < limit)[1](ms);

export function formatWhen(at, now) {
  const day = at - now > 86400e3 ? new Date(at).toLocaleDateString('es-MX', { weekday: 'short' }) + ' ' : '';
  return day + formatClock(at);
}

export function formatDay(at, now) {
  const date = new Date(at);
  const today = date.toDateString() === new Date(now).toDateString();
  const day = today ? 'Hoy' : date.toLocaleDateString('es-MX', { day: '2-digit', month: 'short' });
  return day + ', ' + formatClock(at);
}
