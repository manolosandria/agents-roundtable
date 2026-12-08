import { parseMarkdown } from '../core/markdown.js';

function inline(dom, nodes) {
  return nodes.map(({ type, text, href }) => {
    if (type === 'text') return text;
    if (type === 'link') return dom.h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
    return dom.h(type, {}, text);
  });
}

const row = (dom, tag, cells) => dom.h('tr', {}, ...cells.map(cell => dom.h(tag, {}, ...inline(dom, cell))));

const BLOCKS = {
  paragraph: (dom, b) => dom.h('p', {}, ...inline(dom, b.inline)),
  // Un título dentro de un mensaje nunca compite con los de la página.
  heading: (dom, b) => dom.h('h' + Math.min(b.level + 2, 6), {}, ...inline(dom, b.inline)),
  quote: (dom, b) => dom.h('blockquote', {}, ...inline(dom, b.inline)),
  list: (dom, b) => dom.h(b.ordered ? 'ol' : 'ul', {}, ...b.items.map(item => dom.h('li', {}, ...inline(dom, item)))),
  code: (dom, b) => dom.h('pre', { 'data-lang': b.lang, tabIndex: 0 }, dom.h('code', {}, b.text)),
  table: (dom, b) => dom.h('table', {}, dom.h('thead', {}, row(dom, 'th', b.head)), dom.h('tbody', {}, ...b.rows.map(cells => row(dom, 'td', cells)))),
};

export const renderMarkdown = (dom, source) => parseMarkdown(source).map(block => BLOCKS[block.type](dom, block));
