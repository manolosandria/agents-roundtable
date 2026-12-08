// DOM mínimo para probar la interfaz sin dependencias: solo lo que usan los componentes.
const SELECTOR_PART = /^([a-z0-9-]*)((?:[.#][\w-]+|\[[\w-]+(?:=[\w*-]+)?\])*)$/i;

function matchesPart(node, part) {
  const [, tag, rest] = part.match(SELECTOR_PART);
  if (tag && node.tagName !== tag.toLowerCase()) return false;
  return (rest.match(/[.#][\w-]+|\[[^\]]+\]/g) || []).every(token => matchesToken(node, token));
}

function matchesToken(node, token) {
  if (token[0] === '.') return node.classList.contains(token.slice(1));
  if (token[0] === '#') return node.id === token.slice(1);
  const [name, value] = token.slice(1, -1).split('=');
  return value === undefined ? node.getAttribute(name) !== null : node.getAttribute(name) === value;
}

function matches(node, selector) {
  const parts = selector.trim().split(/\s+/);
  if (!matchesPart(node, parts.pop())) return false;
  let ancestor = node.parentNode;
  while (parts.length && ancestor) {
    if (matchesPart(ancestor, parts.at(-1))) parts.pop();
    ancestor = ancestor.parentNode;
  }
  return !parts.length;
}

const dataKey = name => name.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase());

export function fakeContext() {
  const calls = [];
  const gradient = () => ({ addColorStop() {} });
  const target = { calls, createLinearGradient: gradient, createRadialGradient: gradient };
  return new Proxy(target, {
    get: (obj, key) => (key in obj ? obj[key] : (...args) => { calls.push([key, ...args]); }),
  });
}

class FakeNode {
  constructor(tagName, ownerDocument) {
    Object.assign(this, { tagName, ownerDocument, childNodes: [], parentNode: null, attributes: {}, dataset: {}, style: {}, listeners: {},
      className: '', id: '', value: '', hidden: false, disabled: false, checked: false, open: false, ownText: '',
      scrollTop: 0, scrollHeight: 0, clientHeight: 0, clientWidth: 0 });
  }
  get children() { return this.childNodes.filter(n => n.tagName !== '#text'); }
  get lastElementChild() { return this.children.at(-1) || null; }
  get isConnected() { return this === this.ownerDocument.body || !!this.parentNode?.isConnected; }
  get textContent() { return this.ownText + this.childNodes.map(n => n.textContent).join(''); }
  set textContent(text) { this.replaceChildren(); this.ownText = String(text); }
  get classList() {
    const list = () => this.className.split(/\s+/).filter(Boolean);
    const write = names => { this.className = [...new Set(names)].join(' '); };
    return {
      contains: name => list().includes(name),
      add: (...names) => write([...list(), ...names]),
      remove: (...names) => write(list().filter(n => !names.includes(n))),
      toggle: (name, force = !list().includes(name)) => { write(force ? [...list(), name] : list().filter(n => n !== name)); return force; },
    };
  }
  adopt(child) {
    const node = typeof child === 'object' ? child : this.ownerDocument.createTextNode(String(child));
    node.remove();
    node.parentNode = this;
    return node;
  }
  append(...kids) { for (const kid of kids) this.childNodes.push(this.adopt(kid)); }
  prepend(...kids) { this.childNodes.unshift(...kids.map(k => this.adopt(k))); }
  replaceChildren(...kids) { for (const old of [...this.childNodes]) old.remove(); this.ownText = ''; this.append(...kids); }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.childNodes = this.parentNode.childNodes.filter(n => n !== this);
    this.parentNode = null;
  }
  replaceWith(other) {
    const parent = this.parentNode;
    if (!parent) return;
    other.remove();
    parent.childNodes[parent.childNodes.indexOf(this)] = other;
    other.parentNode = parent;
    this.parentNode = null;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === 'class') this.className = String(value);
    if (name === 'id') this.id = String(value);
    if (name.startsWith('data-')) this.dataset[dataKey(name)] = String(value);
  }
  getAttribute(name) {
    if (name.startsWith('data-')) return this.dataset[dataKey(name)] ?? null;
    // En el navegador «name» se refleja como atributo aunque se asigne como propiedad.
    return this.attributes[name] ?? (name === 'name' ? this.name : null) ?? null;
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(f => f !== fn); }
  dispatch(type, extra = {}) {
    const event = { type, target: this, defaultPrevented: false, stopped: false,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...extra };
    for (let node = this; node && !event.stopped; node = node.parentNode) {
      node['on' + type]?.(event);
      for (const fn of node.listeners[type] || []) fn(event);
    }
    return event;
  }
  *walk() { for (const child of this.children) { yield child; yield* child.walk(); } }
  querySelectorAll(selector) { return [...this.walk()].filter(n => selector.split(',').some(s => matches(n, s))); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) { for (let n = this; n; n = n.parentNode) if (matches(n, selector)) return n; return null; }
  contains(node) { for (let n = node; n; n = n.parentNode) if (n === this) return true; return false; }
  focus() { this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null; }
  select() {}
  click() { return this.dispatch('click'); }
  requestSubmit() { return this.dispatch('submit'); }
  showModal() { this.open = true; }
  close() { this.open = false; }
  getContext() { return (this.context ||= fakeContext()); }
}

export function fakeDocument() {
  const document = { activeElement: null, hidden: false };
  document.createElement = tag => new FakeNode(tag.toLowerCase(), document);
  document.createElementNS = (_, tag) => new FakeNode(tag, document);
  document.createTextNode = text => Object.assign(new FakeNode('#text', document), { ownText: text });
  document.body = document.createElement('body');
  document.addEventListener = (type, fn) => document.body.addEventListener(type, fn);
  return document;
}

export function fakeStorage(initial = {}) {
  const items = new Map(Object.entries(initial));
  return { getItem: k => items.get(k) ?? null, setItem: (k, v) => items.set(k, String(v)) };
}

export const settle = () => new Promise(resolve => setImmediate(resolve));
export const byText = (root, selector, text) => root.querySelectorAll(selector).find(n => n.textContent.includes(text));
export const submit = form => form.dispatch('submit');
