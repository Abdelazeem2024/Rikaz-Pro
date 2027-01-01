// Uiverse SPACE button (rubyreapergaming, owner 2027-01-01) — behavioral guard.
// Exactly TWO applications in the whole program: Clients «آخر فاتورة للعميل»
// (#clLastInvBtn, act 19) and Financiers «إضافة ممول» (#finAddBtn, act 76).
// Behavioral DOM: tests/mini-dom.mjs (zero-dependency: CI unit gate runs
// before npm ci, node_modules is gitignored — jsdom import broke run #228).
// Simulation first (real Chromium press/hover/active/focus/reduced-motion,
// screenshots in your_files/rikaz-space-btn-2027-01-01). This guard clicks the
// SHIPPED button markup through the SHIPPED _ACT_FNS + _actDispatchInner.
// Negative controls: a third application, a broken handler, external font.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MiniDOM } from '../mini-dom.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function shippedButton(doc, id) {
  const m = doc.match(new RegExp('<button class="rk-space-btn" id="' + id + '"[^>]*>[\\s\\S]*?</button>'));
  assert.ok(m, id + ' shipped SPACE button present');
  return m[0];
}
function check(doc) {
  // exactly two applications, in their two pages only
  assert.equal((doc.match(/class="rk-space-btn"/g) || []).length, 2, 'max 2 SPACE applications');
  const fin = doc.slice(doc.indexOf('id="page-financiers"'), doc.indexOf('id="page-lastinv"'));
  const cl = doc.slice(doc.indexOf('id="page-clients"'), doc.indexOf('id="page-products"'));
  assert.ok(fin.includes('id="finAddBtn"') && !fin.includes('id="clLastInvBtn"'), 'financier button on Financiers page');
  assert.ok(cl.includes('id="clLastInvBtn"') && !cl.includes('id="finAddBtn"'), 'last-invoice button on Clients page');
  const bFin = shippedButton(doc, 'finAddBtn'), bCl = shippedButton(doc, 'clLastInvBtn');
  assert.match(bFin, /data-act-click="76"/); assert.match(bFin, /<strong>➕ إضافة ممول<\/strong>/);
  assert.match(bCl, /data-act-click="19"/); assert.match(bCl, /<strong>🔍 آخر فاتورة للعميل<\/strong>/);
  for (const b of [bFin, bCl]) {
    assert.equal((b.match(/rk-space-circle/g) || []).length, 2, 'two glow circles');
    assert.ok(b.includes('rk-space-stars-in'), 'stars container');
    assert.ok(!/SPACE|Orbitron/.test(b), 'Arabic label only, no SPACE text');
  }
  // CSS: supplied colours, offline (no font import), a11y
  const css = doc.slice(doc.indexOf('/* Uiverse SPACE'), doc.indexOf('/* 1.3.21: floating'));
  assert.ok(css.length > 500, 'SPACE css block present');
  assert.match(css, /background:linear-gradient\(#161a25,#161a25\) padding-box,linear-gradient\(135deg,#f5434f,#631e29 55%,#f5434f\) border-box/);
  assert.match(css, /border-radius:999px/);
  assert.match(css, /\.rk-space-btn\{[^}]*align-self:center;flex:none/, 'never stretched by flex row (financiers)');
  assert.match(css, /font-family:'Cairo',sans-serif/);
  assert.ok(!/@import|Orbitron|backdrop-filter|letter-spacing/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')),
    'no external font / backdrop-filter / Arabic-breaking letter-spacing');
  assert.match(css, /\.rk-space-btn:hover\{[^}]*box-shadow:0 0 28px rgba\(245,67,79,\.6\)/);
  assert.match(css, /\.rk-space-btn:active\{transform:scale\(\.97\)/);
  assert.match(css, /\.rk-space-btn:focus-visible\{outline:3px solid #2dd885;outline-offset:3px\}/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.rk-space-btn\{transition:none\}/);
  assert.match(css, /\.rk-space-stars-in\{[^}]*animation:rkSpaceStars/);

  // behavioral: shipped handlers through shipped dispatcher
  const actStart = doc.indexOf('const _ACT_FNS=[');
  const actEnd = doc.indexOf('\n];', actStart) + 3;
  const dispStart = doc.indexOf('function _actDispatchInner');
  const dispEnd = doc.indexOf('function _installDelegation', dispStart);
  const dom = new MiniDOM(`<!doctype html><html dir="rtl"><body>
    <button id="sb-clients"></button>${bCl}${bFin}</body></html>`);
  const { window } = dom;
  const calls = [];
  window.go = (name, btn) => calls.push('go:' + name + ':' + (btn && btn.id));
  window.openFinModal = () => calls.push('openFinModal');
  window.licLocked = () => false; window.licRefreshUI = () => {};
  window.eval(doc.slice(actStart, actEnd) + '\nlet _ACT_ALLOW={};\n' + doc.slice(dispStart, dispEnd));
  const fire = el => window.eval('_actDispatchInner')('click',
    { target: el, preventDefault() {}, stopPropagation() {} });
  // click the inner <strong> (decoration must not swallow the press)
  fire(window.document.querySelector('#clLastInvBtn strong'));
  fire(window.document.querySelector('#finAddBtn strong'));
  assert.deepEqual(calls, ['go:lastinv:sb-clients', 'openFinModal'],
    'pressing each SPACE button runs its original handler');
  return true;
}

test('SPACE button: exactly 2 applications, Arabic labels, shipped handlers fire', () => {
  assert.equal(check(html), true);
});

test('SPACE button negative controls: third use / broken handler / external font all fail', () => {
  const third = html.replace('</body>', '<button class="rk-space-btn" id="x"><strong>زائد</strong></button></body>');
  assert.throws(() => check(third), /max 2/, 'third application must fail');
  const broken = html.replace('id="finAddBtn" data-act-click="76"', 'id="finAddBtn" data-act-click="77"');
  assert.throws(() => check(broken), undefined, 'wrong financier handler must fail');
  const broken2 = html.replace('id="clLastInvBtn" data-act-click="19"', 'id="clLastInvBtn" data-act-click="20"');
  assert.throws(() => check(broken2), undefined, 'wrong last-invoice handler must fail');
  const font = html.replace(".rk-space-btn{position:relative",
    "@import url(https://fonts.googleapis.com/css2?family=Orbitron);.rk-space-btn{position:relative");
  assert.throws(() => check(font), /external font/, 'Orbitron import must fail');
  const renamed = html.replace('<strong>➕ إضافة ممول</strong>', '<strong>SPACE</strong>');
  assert.throws(() => check(renamed), undefined, 'SPACE label must fail');
});
