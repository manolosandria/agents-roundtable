// Markdown a árbol de datos: nunca produce HTML, así el texto de un agente no se puede ejecutar.
const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\s][^*\n]*\*)|(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g;

const inlineKinds = [
  token => ({ type: 'code', text: token.slice(1, -1) }),
  token => ({ type: 'strong', text: token.slice(2, -2) }),
  token => ({ type: 'em', text: token.slice(1, -1) }),
  token => {
    const split = token.indexOf('](');
    return { type: 'link', text: token.slice(1, split), href: token.slice(split + 2, -1) };
  },
];

export function parseInline(source) {
  const nodes = [];
  let from = 0;
  for (const match of source.matchAll(INLINE)) {
    if (match.index > from) nodes.push({ type: 'text', text: source.slice(from, match.index) });
    nodes.push(inlineKinds[match.slice(1).findIndex(Boolean)](match[0]));
    from = match.index + match[0].length;
  }
  if (from < source.length) nodes.push({ type: 'text', text: source.slice(from) });
  return nodes;
}

const FENCE = /^```\s*([\w+-]*)/, HEADING = /^(#{1,4})\s+(.*)/, BULLET = /^\s*[-*]\s+/, NUMBER = /^\s*\d+[.)]\s+/;
const QUOTE = /^>\s?/, ROW = /^\s*\|.*\|\s*$/, RULE = /^\s*\|[\s:|-]+\|\s*$/;

function takeWhile(lines, start, keep) {
  let end = start;
  while (end < lines.length && keep(lines[end], end)) end++;
  return [lines.slice(start, end), end];
}

function codeBlock(lines, i) {
  const [body, end] = takeWhile(lines, i + 1, line => !line.startsWith('```'));
  return [{ type: 'code', lang: lines[i].match(FENCE)[1], text: body.join('\n') }, end + 1];
}

function headingBlock(lines, i) {
  const [, marks, title] = lines[i].match(HEADING);
  return [{ type: 'heading', level: marks.length, inline: parseInline(title) }, i + 1];
}

function listBlock(lines, i) {
  const ordered = NUMBER.test(lines[i]), marker = ordered ? NUMBER : BULLET;
  const [items, end] = takeWhile(lines, i, line => marker.test(line));
  return [{ type: 'list', ordered, items: items.map(item => parseInline(item.replace(marker, ''))) }, end];
}

function quoteBlock(lines, i) {
  const [body, end] = takeWhile(lines, i, line => QUOTE.test(line));
  return [{ type: 'quote', inline: parseInline(body.map(line => line.replace(QUOTE, '')).join('\n')) }, end];
}

const cells = line => line.trim().slice(1, -1).split('|').map(cell => parseInline(cell.trim()));

function tableBlock(lines, i) {
  const [rows, end] = takeWhile(lines, i + 2, line => ROW.test(line));
  return [{ type: 'table', head: cells(lines[i]), rows: rows.map(cells) }, end];
}

const STARTS = [
  [lines => i => FENCE.test(lines[i]), codeBlock],
  [lines => i => HEADING.test(lines[i]), headingBlock],
  [lines => i => BULLET.test(lines[i]) || NUMBER.test(lines[i]), listBlock],
  [lines => i => QUOTE.test(lines[i]), quoteBlock],
  [lines => i => ROW.test(lines[i]) && RULE.test(lines[i + 1] ?? ''), tableBlock],
];

const specialAt = (lines, i) => STARTS.find(([matches]) => matches(lines)(i));

function paragraphBlock(lines, i) {
  const [body, end] = takeWhile(lines, i + 1, (line, at) => line.trim() && !specialAt(lines, at));
  return [{ type: 'paragraph', inline: parseInline([lines[i], ...body].join('\n')) }, end];
}

export function parseMarkdown(source) {
  const lines = source.split(/\r?\n/), blocks = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].trim()) { i++; continue; }
    const [block, next] = (specialAt(lines, i)?.[1] ?? paragraphBlock)(lines, i);
    blocks.push(block);
    i = next;
  }
  return blocks;
}
