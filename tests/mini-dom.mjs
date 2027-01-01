// tests/mini-dom.mjs — minimal DOM for the Uiverse behavioral guards
// (rikaz201 toggle, rikaz202 lock, rikaz203 SPACE button).
//
// Why this exists (CI run #228, commit 3f7c37f): those guards imported
// JSDOM from '../import-regression/node_modules/jsdom/lib/api.js', but the
// CI unit gate runs `npm test` BEFORE `npm ci` in tests/import-regression
// and node_modules/ is gitignored — so in a clean tree all three files died
// with ERR_MODULE_NOT_FOUND while the local tree (node_modules present)
// masked it. The guards must prove the shipped enhancement/dispatcher code
// in the unit gate itself, not skip when jsdom is absent, so they run on
// this stub instead: zero dependencies, nothing gitignored.
//
// Scope is honest and narrow: exactly the DOM surface the shipped toggle /
// lock enhancement code, the shipped _actDispatchInner, and those guards
// use — HTML parsing (elements, attributes, text, void + raw-text tags),
// querySelector(All)/matches/closest with tag/.class/#id/[attr]/[attr=v],
// descendant + child combinators and selector lists, dataset, classList,
// style, innerHTML, appendChild/insertBefore with cross-document adoption,
// bubbling events, label activation behavior, checkbox click toggling with
// input/change, and MutationObserver (childList/attributes, microtask
// delivery). Anything outside that surface is absent and throws loudly
// rather than faking a pass. It is NOT a browser: layout, CSS cascade and
// rendering were proven separately in real Chromium (see guard headers);
// this stub proves node identity, handler preservation, click/change
// behavior, observer resets and dispatcher routing of the shipped code.
//
// window.eval runs code in a node:vm context whose global is the window,
// so shipped code sees bare document/window/MutationObserver, function
// declarations land on window, and const/let persist across evals — the
// same contract jsdom's runScripts:'dangerously' gave these guards.
import vm from 'node:vm';

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img',
  'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title']);

function decodeEntities(s) {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, body) => {
    if (body[0] === '#') {
      const n = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }[body] ?? m;
  });
}
const escapeText = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = s => escapeText(s).replace(/"/g, '&quot;');
const kebab = s => s.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
const camel = s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

// ---- MutationObserver ------------------------------------------------------
const observers = new Set();
class MiniMutationObserver {
  constructor(callback) { this.callback = callback; this.targets = new Map(); this.records = []; this.scheduled = false; }
  observe(target, options = {}) { this.targets.set(target, options); observers.add(this); }
  disconnect() { this.targets.clear(); this.records = []; observers.delete(this); }
  takeRecords() { const r = this.records; this.records = []; return r; }
  _queue(record) {
    this.records.push(record);
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      const records = this.takeRecords();
      if (records.length) this.callback(records, this);
    });
  }
}
function isAncestorOf(maybeAncestor, node) {
  for (let n = node.parentNode; n; n = n.parentNode) if (n === maybeAncestor) return true;
  return false;
}
function notifyMutation(record) {
  for (const obs of observers) {
    for (const [target, opts] of obs.targets) {
      const inScope = target === record.target || (opts.subtree && isAncestorOf(target, record.target));
      if (!inScope) continue;
      if (record.type === 'childList' && !opts.childList) continue;
      if (record.type === 'attributes') {
        if (!opts.attributes) continue;
        if (opts.attributeFilter && !opts.attributeFilter.includes(record.attributeName)) continue;
      }
      obs._queue(record);
      break;
    }
  }
}

// ---- events ----------------------------------------------------------------
function makeEvent(type, init = {}) {
  const ev = {
    type, bubbles: init.bubbles !== false, cancelable: true,
    target: null, currentTarget: null, defaultPrevented: false,
    _stop: false, _stopImmediate: false,
    preventDefault() { if (this.cancelable) this.defaultPrevented = true; },
    stopPropagation() { this._stop = true; },
    stopImmediatePropagation() { this._stop = true; this._stopImmediate = true; },
    get cancelBubble() { return this._stop; },
    set cancelBubble(v) { if (v) this._stop = true; },
  };
  return ev;
}

class MiniNode {
  constructor() { this.childNodes = []; this.parentNode = null; this.ownerDocument = null; this._listeners = new Map(); }
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get children() { return this.childNodes.filter(n => n.nodeType === 1); }
  get firstChild() { return this.childNodes[0] || null; }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this._listeners.get(type);
    if (list) this._listeners.set(type, list.filter(f => f !== fn));
  }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    const path = [];
    for (let n = event.target; n; n = n.parentNode) path.push(n);
    const doc = event.target.nodeType === 9 ? event.target : event.target.ownerDocument;
    if (doc && doc.defaultView && path[path.length - 1] !== doc.defaultView) path.push(doc.defaultView);
    for (const node of path) {
      event.currentTarget = node;
      const list = node._listeners && node._listeners.get(event.type);
      if (list) for (const fn of [...list]) {
        fn.call(node, event);
        if (event._stopImmediate) break;
      }
      if (event._stop || !event.bubbles) break;
    }
    event.currentTarget = null;
    return !event.defaultPrevented;
  }
  _adopt(node) {
    const doc = this.nodeType === 9 ? this : this.ownerDocument;
    if (doc && node.ownerDocument !== doc) {
      const walk = n => { n.ownerDocument = doc; n.childNodes.forEach(walk); };
      walk(node);
    }
  }
  appendChild(node) { return this.insertBefore(node, null); }
  insertBefore(node, ref) {
    if (node.parentNode) node.parentNode.removeChild(node);
    this._adopt(node);
    const at = ref ? this.childNodes.indexOf(ref) : -1;
    if (at < 0) this.childNodes.push(node); else this.childNodes.splice(at, 0, node);
    node.parentNode = this;
    notifyMutation({ type: 'childList', target: this, addedNodes: [node], removedNodes: [] });
    return node;
  }
  removeChild(node) {
    const at = this.childNodes.indexOf(node);
    if (at < 0) throw new Error('removeChild: node is not a child');
    this.childNodes.splice(at, 1);
    node.parentNode = null;
    notifyMutation({ type: 'childList', target: this, addedNodes: [], removedNodes: [node] });
    return node;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  get textContent() { return this.childNodes.map(n => n.textContent).join(''); }
  set textContent(value) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    if (value !== '' && value != null) {
      const doc = this.nodeType === 9 ? this : this.ownerDocument;
      this.appendChild(new MiniText(String(value), doc));
    }
  }
}

class MiniText extends MiniNode {
  constructor(data, doc) { super(); this.nodeType = 3; this.data = data; this.ownerDocument = doc || null; }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v); }
}

// ---- selectors -------------------------------------------------------------
function splitSelectorList(sel) {
  const parts = []; let depth = 0, cur = '';
  for (const ch of sel) {
    if (ch === '[') depth++;
    if (ch === ']') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}
function parseComplex(sel) {
  // [{compound, combinator}] left-to-right; combinator links to previous part.
  const parts = []; let i = 0, combinator = null;
  while (i < sel.length) {
    while (i < sel.length && /\s/.test(sel[i])) i++;
    if (i >= sel.length) break;
    if (sel[i] === '>') { combinator = '>'; i++; continue; }
    let depth = 0, start = i;
    while (i < sel.length && (depth > 0 || !/[\s>]/.test(sel[i]))) {
      if (sel[i] === '[') depth++;
      if (sel[i] === ']') depth--;
      i++;
    }
    parts.push({ compound: sel.slice(start, i), combinator: parts.length ? (combinator || ' ') : null });
    combinator = null;
  }
  return parts;
}
function matchCompound(el, compound) {
  if (el.nodeType !== 1) return false;
  let rest = compound;
  const tag = rest.match(/^(\*|[a-zA-Z][\w-]*)/);
  if (tag) {
    if (tag[1] !== '*' && el.tagName !== tag[1].toUpperCase()) return false;
    rest = rest.slice(tag[1].length);
  }
  while (rest.length) {
    let m;
    if ((m = rest.match(/^\.([\w-]+)/))) {
      if (!el.classList.contains(m[1])) return false;
    } else if ((m = rest.match(/^#([\w-]+)/))) {
      if (el.id !== m[1]) return false;
    } else if ((m = rest.match(/^\[([\w-]+)(?:\s*([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/))) {
      const actual = el.getAttribute(m[1]);
      if (actual === null) return false;
      if (m[2]) {
        const want = (m[3] ?? m[4] ?? m[5] ?? '').trim();
        if (m[2] === '=' && actual !== want) return false;
        if (m[2] === '~=' && !actual.split(/\s+/).includes(want)) return false;
        if (m[2] === '|=' && actual !== want && !actual.startsWith(want + '-')) return false;
        if (m[2] === '^=' && !actual.startsWith(want)) return false;
        if (m[2] === '$=' && !actual.endsWith(want)) return false;
        if (m[2] === '*=' && !actual.includes(want)) return false;
      }
    } else {
      throw new Error('mini-dom: unsupported selector ' + JSON.stringify(compound));
    }
    rest = rest.slice(m[0].length);
  }
  return true;
}
function matchComplex(el, parts) {
  let idx = parts.length - 1;
  if (!matchCompound(el, parts[idx].compound)) return false;
  let node = el;
  while (idx > 0) {
    const combinator = parts[idx].combinator;
    idx--;
    if (combinator === '>') {
      node = node.parentElement;
      if (!node || !matchCompound(node, parts[idx].compound)) return false;
    } else {
      let anc = node.parentElement, found = null;
      while (anc) { if (matchCompound(anc, parts[idx].compound)) { found = anc; break; } anc = anc.parentElement; }
      if (!found) return false;
      node = found;
    }
  }
  return true;
}
function matchesSelector(el, sel) {
  return splitSelectorList(sel).some(s => matchComplex(el, parseComplex(s)));
}
function queryAll(scope, sel, includeSelf) {
  const out = [];
  const walk = node => {
    if (node.nodeType === 1 && (includeSelf || node !== scope) && matchesSelector(node, sel)) out.push(node);
    node.childNodes.forEach(walk);
  };
  walk(scope);
  return out;
}

// ---- elements --------------------------------------------------------------
class MiniElement extends MiniNode {
  constructor(tagName, doc) {
    super();
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = doc || null;
    this._attrs = new Map();
    this._style = {};
    this.checked = false;
    this.value = '';
    const el = this;
    this.classList = {
      add(...names) { const set = new Set(el._classes()); names.forEach(n => set.add(n)); el.setAttribute('class', [...set].join(' ')); },
      remove(...names) { const set = new Set(el._classes()); names.forEach(n => set.delete(n)); el.setAttribute('class', [...set].join(' ')); },
      contains(name) { return el._classes().includes(name); },
      toggle(name, force) {
        const has = el.classList.contains(name);
        const want = force === undefined ? !has : !!force;
        if (want) el.classList.add(name); else el.classList.remove(name);
        return want;
      },
    };
    this.dataset = new Proxy({}, {
      get(_, prop) {
        if (typeof prop !== 'string') return undefined;
        const v = el.getAttribute('data-' + kebab(prop));
        return v === null ? undefined : v;
      },
      set(_, prop, value) { el.setAttribute('data-' + kebab(String(prop)), String(value)); return true; },
      has(_, prop) { return el.hasAttribute('data-' + kebab(String(prop))); },
      deleteProperty(_, prop) { el.removeAttribute('data-' + kebab(String(prop))); return true; },
      ownKeys() {
        return [...el._attrs.keys()].filter(k => k.startsWith('data-')).map(k => camel(k.slice(5)));
      },
      getOwnPropertyDescriptor(_, prop) {
        const v = el.getAttribute('data-' + kebab(String(prop)));
        return v === null ? undefined : { value: v, enumerable: true, configurable: true, writable: true };
      },
    });
  }
  _classes() { return (this.getAttribute('class') || '').split(/\s+/).filter(Boolean); }
  getAttribute(name) { name = name.toLowerCase(); return this._attrs.has(name) ? this._attrs.get(name) : null; }
  hasAttribute(name) { return this._attrs.has(name.toLowerCase()); }
  setAttribute(name, value) {
    name = name.toLowerCase(); value = String(value);
    const oldValue = this.getAttribute(name);
    this._attrs.set(name, value);
    if (name === 'style') this._parseStyle(value);
    notifyMutation({ type: 'attributes', target: this, attributeName: name, oldValue });
  }
  removeAttribute(name) {
    name = name.toLowerCase();
    const oldValue = this.getAttribute(name);
    this._attrs.delete(name);
    notifyMutation({ type: 'attributes', target: this, attributeName: name, oldValue });
  }
  _parseStyle(css) {
    for (const k of Object.keys(this._style)) delete this._style[k];
    for (const decl of css.split(';')) {
      const at = decl.indexOf(':');
      if (at < 0) continue;
      const prop = decl.slice(0, at).trim();
      if (prop) this._style[prop.startsWith('--') ? prop : camel(prop)] = decl.slice(at + 1).trim();
    }
  }
  get style() { return this._style; }
  get id() { return this.getAttribute('id') || ''; }
  set id(v) { this.setAttribute('id', v); }
  get className() { return this.getAttribute('class') || ''; }
  set className(v) { this.setAttribute('class', v); }
  get htmlFor() { return this.getAttribute('for') || ''; }
  set htmlFor(v) { this.setAttribute('for', v); }
  get title() { return this.getAttribute('title') || ''; }
  set title(v) { this.setAttribute('title', v); }
  get type() { return this.getAttribute('type') ?? (this.tagName === 'INPUT' ? 'text' : ''); }
  set type(v) { this.setAttribute('type', v); }
  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(v) { if (v) this.setAttribute('disabled', ''); else this.removeAttribute('disabled'); }
  matches(sel) { return matchesSelector(this, sel); }
  closest(sel) {
    for (let n = this; n && n.nodeType === 1; n = n.parentElement)
      if (matchesSelector(n, sel)) return n;
    return null;
  }
  querySelectorAll(sel) { return queryAll(this, sel, false); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  get innerHTML() { return this.childNodes.map(serialize).join(''); }
  set innerHTML(html) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    for (const node of parseFragment(String(html), this.ownerDocument)) this.appendChild(node);
  }
  click() {
    if (this.disabled) return;
    if (this.tagName === 'LABEL') {
      const ev = makeEvent('click');
      this.dispatchEvent(ev);
      if (ev.defaultPrevented) return;
      const control = this._labeledControl();
      if (control && control !== this) control.click();
      return;
    }
    if (this.tagName === 'INPUT' && (this.type === 'checkbox' || this.type === 'radio')) {
      const before = this.checked;
      this.checked = this.type === 'radio' ? true : !before;
      const ev = makeEvent('click');
      this.dispatchEvent(ev);
      if (ev.defaultPrevented) { this.checked = before; return; }
      this.dispatchEvent(makeEvent('input'));
      this.dispatchEvent(makeEvent('change'));
      return;
    }
    this.dispatchEvent(makeEvent('click'));
  }
  _labeledControl() {
    const doc = this.ownerDocument;
    if (this.htmlFor && doc) return doc.getElementById(this.htmlFor);
    const find = node => {
      for (const child of node.childNodes) {
        if (child.nodeType !== 1) continue;
        if (child.tagName === 'INPUT' || child.tagName === 'BUTTON' ||
            child.tagName === 'SELECT' || child.tagName === 'TEXTAREA') return child;
        if (child.tagName === 'LABEL') continue;
        const hit = find(child);
        if (hit) return hit;
      }
      return null;
    };
    return find(this);
  }
}
function serialize(node) {
  if (node.nodeType === 3) return escapeText(node.data);
  const tag = node.tagName.toLowerCase();
  const attrs = [...node._attrs.entries()].map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('');
  if (VOID.has(tag)) return `<${tag}${attrs}>`;
  return `<${tag}${attrs}>${node.childNodes.map(serialize).join('')}</${tag}>`;
}

// ---- parser ----------------------------------------------------------------
function parseFragment(html, doc) {
  const roots = [];
  const stack = [];
  const attach = node => {
    const parent = stack[stack.length - 1];
    if (parent) { node.parentNode = parent; parent.childNodes.push(node); }
    else roots.push(node);
  };
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { attach(new MiniText(decodeEntities(html.slice(i)), doc)); break; }
    if (lt > i) attach(new MiniText(decodeEntities(html.slice(i, lt)), doc));
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    const gt = html.indexOf('>', lt);
    if (gt < 0) { attach(new MiniText(decodeEntities(html.slice(lt)), doc)); break; }
    const inside = html.slice(lt + 1, gt);
    i = gt + 1;
    if (inside.startsWith('!') || inside.startsWith('?')) continue; // doctype etc.
    if (inside.startsWith('/')) {
      const name = inside.slice(1).trim().toLowerCase();
      for (let s = stack.length - 1; s >= 0; s--)
        if (stack[s].tagName === name.toUpperCase()) { stack.length = s; break; }
      continue;
    }
    const selfClosing = /\/\s*$/.test(inside);
    const body = selfClosing ? inside.replace(/\/\s*$/, '') : inside;
    const nameMatch = body.match(/^\s*([a-zA-Z][\w-]*)/);
    if (!nameMatch) continue;
    const tag = nameMatch[1].toLowerCase();
    const el = new MiniElement(tag, doc);
    const attrSrc = body.slice(nameMatch[0].length);
    for (const m of attrSrc.matchAll(/([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+)))?/g))
      el._attrs.set(m[1].toLowerCase(), decodeEntities(m[2] ?? m[3] ?? m[4] ?? ''));
    if (el.hasAttribute('style')) el._parseStyle(el.getAttribute('style'));
    el.checked = el.hasAttribute('checked');
    el.value = el.getAttribute('value') ?? '';
    attach(el);
    if (VOID.has(tag) || selfClosing) continue;
    if (RAW_TEXT.has(tag)) {
      const close = html.toLowerCase().indexOf('</' + tag, i);
      const text = close < 0 ? html.slice(i) : html.slice(i, close);
      if (text) { const t = new MiniText(text, doc); t.parentNode = el; el.childNodes.push(t); }
      if (close < 0) { i = html.length; }
      else { const closeGt = html.indexOf('>', close); i = closeGt < 0 ? html.length : closeGt + 1; }
      continue;
    }
    stack.push(el);
  }
  return roots;
}

// ---- document + window -----------------------------------------------------
class MiniDocument extends MiniNode {
  constructor(html) {
    super();
    this.nodeType = 9;
    this.readyState = 'complete';
    this.defaultView = null;
    const nodes = parseFragment(html, this);
    let htmlEl = nodes.find(n => n.nodeType === 1 && n.tagName === 'HTML');
    if (!htmlEl) {
      htmlEl = new MiniElement('html', this);
      const body = new MiniElement('body', this);
      htmlEl.childNodes.push(body); body.parentNode = htmlEl;
      for (const n of nodes) { n.parentNode = body; body.childNodes.push(n); }
    }
    this.documentElement = htmlEl;
    htmlEl.parentNode = this;
    this.childNodes = [htmlEl];
  }
  get body() { return queryAll(this, 'body', true)[0] || null; }
  get head() { return queryAll(this, 'head', true)[0] || null; }
  createElement(tag) { return new MiniElement(tag, this); }
  createTextNode(data) { return new MiniText(String(data), this); }
  getElementById(id) {
    let found = null;
    const walk = node => {
      if (found) return;
      if (node.nodeType === 1 && node.id === id) { found = node; return; }
      node.childNodes.forEach(walk);
    };
    walk(this.documentElement);
    return found;
  }
  querySelectorAll(sel) { return queryAll(this, sel, true); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

export class MiniDOM {
  constructor(html) {
    const document = new MiniDocument(String(html));
    const window = {
      document,
      MutationObserver: MiniMutationObserver,
      console, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
      Event: class { constructor(type, init = {}) { Object.assign(this, makeEvent(type, init)); } },
      location: { href: 'http://localhost/' },
      navigator: { userAgent: 'mini-dom' },
      _listeners: new Map(),
      addEventListener(type, fn) {
        if (!this._listeners.has(type)) this._listeners.set(type, []);
        this._listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = this._listeners.get(type);
        if (list) this._listeners.set(type, list.filter(f => f !== fn));
      },
    };
    window.window = window;
    window.self = window;
    document.defaultView = window;
    const context = vm.createContext(window);
    window.eval = code => vm.runInContext(String(code), context, { filename: 'mini-dom-eval.js' });
    this.window = window;
  }
}
