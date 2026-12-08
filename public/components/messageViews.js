// Cómo se ve cada tipo de mensaje.
import { formatClock } from '../core/format.js';
import { renderMarkdown } from '../ui/markdownView.js';
import { butlerAvatar, iconNode } from '../ui/icons.js';

const ENGINE_NAMES = { codex: 'Codex', claude: 'Claude' };
const meta = m => (m.engine ? ENGINE_NAMES[m.engine] + (m.model ? ' · ' + m.model : '') : '');

function attachment(dom, roomId, raw) {
  const file = typeof raw === 'string' ? { id: raw, name: raw, type: '' } : raw;
  const href = `/api/rooms/${roomId}/attachments/${encodeURIComponent(file.id)}`;
  const link = { href, target: '_blank', rel: 'noopener', title: file.name };
  if (file.type?.startsWith('image/')) return dom.h('a', link, dom.h('img', { src: href, alt: file.name, loading: 'lazy' }));
  return dom.h('a', link, iconNode(dom, 'clip'), file.name);
}

function attachments(dom, roomId, message) {
  if (!message.attachments?.length) return null;
  return dom.h('div', { className: 'atts' }, ...message.attachments.map(raw => attachment(dom, roomId, raw)));
}

const avatar = (dom, message) => dom.h('div', { className: 'avatar' }, message.role === 'human' ? iconNode(dom, 'user') : butlerAvatar(dom));

function bubble(dom, roomId, message, body, extra = null) {
  const time = message.at === undefined ? null : dom.h('time', {}, formatClock(message.at));
  const header = dom.h('header', {}, dom.h('b', {}, message.name), dom.h('small', {}, meta(message)), extra);
  const content = dom.h('div', { className: 'bubble' }, header, body, attachments(dom, roomId, message), time);
  return dom.h('article', { className: 'message ' + (message.role === 'human' ? 'human' : message.engine) }, avatar(dom, message), content);
}

function systemLine(dom, message) {
  const classes = ['sys', message.kind, message.text.startsWith('✖') ? 'fail' : ''];
  return dom.h('p', { className: classes.filter(Boolean).join(' ') }, message.text);
}

const summaryLine = (dom, message) => dom.h('details', { className: 'sys summary' },
  dom.h('summary', {}, '— resumido hasta aquí — ' + message.text), dom.h('div', {}, message.summary?.text || ''));

export function createMessageViews(dom) {
  let roomId = null;
  const markdownBody = text => dom.h('div', { className: 'body' }, ...renderMarkdown(dom, text));
  const wrap = (message, body, extra) => bubble(dom, roomId, message, body, extra);

  function node(message) {
    if (message.kind === 'summary') return summaryLine(dom, message);
    if (message.role === 'system') return systemLine(dom, message);
    if (message.kind === 'pass') return dom.h('p', { className: 'sys' }, message.name + ' pasó.');
    return wrap(message, markdownBody(message.text));
  }

  return { node, markdownBody, bubble: wrap, setRoom: id => { roomId = id; } };
}
