// Uiverse lock + loading SVG + smart search (owner 2027-01-01) — behavioral guard.
// Simulation first (real Chromium, real clicks, screenshots in
// your_files/rikaz-uiverse-2027-01-01): lock opens purple + shackle, two
// instances independent; loading SVG animates (translate changes); search
// heart as supplied was black #010201, owner ordered WHITE and clear.
// This guard runs the shipped lock enhancement in jsdom and asserts the
// shipped search/loading markup+CSS. Negative controls included.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from '../import-regression/node_modules/jsdom/lib/api.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const loadingHtml = fs.readFileSync(path.join(root, 'loading.html'), 'utf8');
const loadingCss = fs.readFileSync(path.join(root, 'loading.css'), 'utf8');

function lockScript() {
  const i = html.indexOf('Uiverse lock enhancement');
  assert.ok(i > 0, 'lock enhancement present');
  const start = html.lastIndexOf('/* Uiverse lock enhancement', i);
  const end = html.indexOf('})();', i) + '})();'.length;
  return html.slice(start, end);
}

test('lock behavior: show/hide password, unique ids, node preserved, reset on reopen', async () => {
  const dom = new JSDOM(`<!doctype html><html dir="rtl"><body>
    <div id="loginScreen"><input type="password" id="loginPass" data-act-keydown="0"></div>
    <div class="modal-overlay" id="pwGateModal"><input class="fc" type="password" id="pwGate1"></div>
    </body></html>`, { runScripts: 'dangerously', url: 'http://localhost/' });
  const { window } = dom; const { document } = window;
  const login = document.getElementById('loginPass');
  login.value = '1234';
  window.eval(lockScript());
  assert.equal(document.getElementById('loginPass'), login, 'same node moved');
  assert.equal(login.dataset.actKeydown, '0', 'handler hook preserved');
  assert.equal(login.value, '1234', 'value preserved');
  const ids = [...document.querySelectorAll('.rk-lock')].map(e => e.id);
  assert.deepEqual(ids.sort(), ['rkLock-loginPass', 'rkLock-pwGate1'], 'unique lock ids');
  // negative control shape: copied markup reusing id="lock" drives both
  assert.ok(!html.includes('id="lock"'), 'no shared supplied id');

  document.querySelector('label[for="rkLock-loginPass"]').click();
  assert.equal(login.type, 'text', 'lock open -> password visible');
  assert.equal(document.getElementById('pwGate1').type, 'password', 'gate untouched');
  document.querySelector('label[for="rkLock-loginPass"]').click();
  assert.equal(login.type, 'password', 'lock closed -> hidden again');

  const gate = document.getElementById('pwGate1'); gate.value = '1234';
  document.querySelector('label[for="rkLock-pwGate1"]').click();
  assert.equal(gate.type, 'text');
  // reopening the gate resets to hidden (visible password never survives)
  document.getElementById('pwGateModal').classList.add('open');
  await new Promise(r => setTimeout(r, 30));
  assert.equal(gate.type, 'password', 'reset on gate reopen');
  assert.equal(document.getElementById('rkLock-pwGate1').checked, false);
  // lock CSS: supplied purple + shackle swing
  assert.match(html, /\.rk-lock-wrap:has\(\.rk-lock:checked\) \.rk-lock-label\{background-color:rgb\(167,71,245\)\}/);
  assert.match(html, /\.rk-lock-wrap:has\(\.rk-lock:checked\) \.rk-shackle\{transform:rotateY\(150deg\)/);
});

test('loading SVG: splash + loading window, animated, CSP-clean, no duplicate ids', () => {
  for (const [name, doc] of [['index', html], ['loading', loadingHtml]]) {
    assert.equal((doc.match(/class="rk-load-svg"/g) || []).length, 1, name + ' one loading svg');
    assert.ok(!doc.includes('id="particles"') && !doc.includes('id="animatedStop"'), name + ' duplicate supplied ids gone');
    assert.equal((doc.match(/class="rk-particles"/g) || []).length, 3, name + ' 3 particles as class');
  }
  assert.ok(!/<style/i.test(loadingHtml) && !/<script/i.test(loadingHtml) && !/style=/i.test(loadingHtml),
    'loading.html CSP: no inline style/script (supplied style= became classes)');
  assert.match(loadingCss, /@keyframes rk-bounce/);
  assert.match(html, /@keyframes rk-bounce/);
  assert.match(html, /\.rk-bounce\{animation:rk-bounce 4s/);
  // negative control: supplied inline style would break the CSP guard
  assert.ok(/style=/i.test('<stop style="stop-color:#fff">'));
});

test('smart search top: white clear heart, original input/handlers/drop preserved', () => {
  const at = html.indexOf('class="rk-search"');
  assert.ok(at > 0 && at < html.indexOf('class="app-body"'), 'search is in the topbar, above app body');
  const seg = html.slice(at, html.indexOf('</div>\n      <button class="btn-logout"', at));
  assert.match(seg, /id="globalSearch"[^>]*placeholder="بحث ذكي\.\.\."/);
  assert.match(seg, /data-act-input="6" data-act-focus="7" data-act-blur="8"/, 'handlers untouched');
  assert.match(seg, /id="globalDrop" class="ss-drop"/, 'dropdown inside wrapper');
  assert.match(seg, /rk-s-glow/); assert.match(seg, /rk-s-filter/); assert.match(seg, /rk-s-icon/);
  // white heart, dark clear text — never the supplied black heart
  assert.match(html, /\.rk-search #globalSearch\{[^}]*background:#ffffff;color:#10231a/);
  assert.ok(!html.includes('background-color:#010201') && !html.includes('background:#010201'),
    'black heart gone');
  // negative control shape
  assert.match('.input{background-color:#010201}', /#010201/);
});

test('verifier round: shipped markup anchors + viewBox + animation classes (mutation-proof)', () => {
  // shipped tree markup, not only the synthetic DOM above
  for (const id of ['loginPass', 'pwGate1', 'pwGateModal', 'globalSearch', 'globalDrop'])
    assert.equal((html.match(new RegExp('id="' + id + '"', 'g')) || []).length, 1, id + ' exactly once in shipped html');
  for (const [name, doc] of [['index', html], ['loading', loadingHtml]]) {
    assert.match(doc, /class="rk-load-svg"[^>]*viewBox="0 0 200 200"|viewBox="0 0 200 200" class="rk-load-svg"/, name + ' viewBox scales 200->150/170');
    assert.equal((doc.match(/class="rk-bounce"/g) || []).length, 1, name + ' bounce class');
    assert.equal((doc.match(/class="rk-bounce2"/g) || []).length, 1, name + ' bounce2 class');
    for (const g of ['rkGrad1', 'rkGrad2', 'rkGrad3'])
      assert.equal((doc.match(new RegExp('id="' + g + '"', 'g')) || []).length, 1, name + ' ' + g + ' unique');
  }
  assert.match(html, /\.rk-particles\{animation:rk-partciles/);
  assert.match(html, /\.rk-animated-stop\{animation:rk-umbral/);
  assert.match(loadingCss, /\.rk-particles\{animation:rk-partciles/);
  assert.match(html, /@media\(max-width:900px\)\{\.rk-search\{width:160px\}/, 'narrow topbar search shrinks');
  // globalDrop inside rk-search-main, before the logout button
  const main = html.indexOf('class="rk-search-main"'), drop = html.indexOf('id="globalDrop"');
  assert.ok(main > 0 && drop > main && drop < html.indexOf('btn-logout', main), 'drop inside search wrapper');
  // REAL negative controls: reintroduce each defect into a copy, check must fail
  const checkLoading = doc => {
    assert.match(doc, /viewBox="0 0 200 200"/);
    assert.equal((doc.match(/class="rk-bounce"/g) || []).length, 1);
    assert.equal((doc.match(/id="rkGrad1"/g) || []).length, 1);
    assert.ok(!/style=/i.test(doc));
  };
  checkLoading(loadingHtml);
  assert.throws(() => checkLoading(loadingHtml.replace(' viewBox="0 0 200 200"', '')), 'no viewBox must fail');
  assert.throws(() => checkLoading(loadingHtml.replace('class="rk-bounce"', 'class="x"')), 'dead bounce must fail');
  assert.throws(() => checkLoading(loadingHtml.replace('id="rkGrad2"', 'id="rkGrad1"')), 'duplicate gradient id must fail');
  assert.throws(() => checkLoading(loadingHtml.replace('<h1>', '<h1 style="color:red">')), 'inline style must fail');
  const checkSearch = doc => assert.match(doc, /\.rk-search #globalSearch\{[^}]*background:#ffffff/);
  checkSearch(html);
  assert.throws(() => checkSearch(html.replace('background:#ffffff;color:#10231a', 'background:#010201;color:#fff')),
    'black heart must fail');
});

test('verifier round: reopen-while-open resets synchronously (no mutation needed)', async () => {
  const dom = new JSDOM(`<!doctype html><html dir="rtl"><body>
    <div id="loginScreen"><input type="password" id="loginPass"></div>
    <div class="modal-overlay open" id="pwGateModal"><input type="password" id="pwGate1"></div>
    </body></html>`, { runScripts: 'dangerously', url: 'http://localhost/' });
  const { window } = dom; const { document } = window;
  const calls = [];
  window.pwGateOpen = mode => calls.push('open:' + mode);
  window.closeModal = id => calls.push('close:' + id);
  window.eval(lockScript());
  const gate = document.getElementById('pwGate1'); gate.value = '1234';
  document.querySelector('label[for="rkLock-pwGate1"]').click();
  assert.equal(gate.type, 'text', 'visible before change-password reopen');
  window.pwGateOpen('set'); // gate already open: class mutation may never fire
  assert.equal(gate.type, 'password', 'synchronous reset on pwGateOpen');
  assert.equal(document.getElementById('rkLock-pwGate1').checked, false);
  assert.equal(document.getElementById('rkLock-pwGate1').getAttribute('aria-label'), 'إظهار كلمة المرور', 'aria reset');
  assert.deepEqual(calls, ['open:set'], 'original pwGateOpen still called');
  document.querySelector('label[for="rkLock-pwGate1"]').click();
  assert.equal(gate.type, 'text');
  window.closeModal('pwGateModal');
  assert.equal(gate.type, 'password', 'reset on close too, value type never left visible');
  assert.deepEqual(calls, ['open:set', 'close:pwGateModal']);
});
