const SVG_NS = 'http://www.w3.org/2000/svg';
const ATTRIBUTE = /^(data-|aria-)|^role$/;

export function createDom(document) {
  const fill = (node, kids) => { node.append(...kids.filter(kid => kid != null && kid !== false)); return node; };
  function h(tag, props = {}, ...kids) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (ATTRIBUTE.test(key)) node.setAttribute(key, value);
      else node[key] = value;
    }
    return fill(node, kids);
  }
  function svg(tag, attributes = {}, ...kids) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return fill(node, kids);
  }
  const button = (label, onclick, props = {}) => h('button', { type: 'button', onclick, ...props }, label);
  return { document, h, svg, button };
}
