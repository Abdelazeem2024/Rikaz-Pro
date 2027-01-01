// Uiverse activation toggle (owner 2027-01-01) — behavioral guard.
// Simulation first (real Chromium screenshots): as supplied, in RTL the knob
// starts right and translateX(+) pushed it OUTSIDE the track; direction:ltr
// on .toggle-cont fixes it. This guard runs the shipped enhancement code in
// tests/mini-dom.mjs (zero-dependency: CI unit gate runs before npm ci,
// node_modules is gitignored — jsdom import broke run #228): wrap, click
// on/off, handler/id preservation, dynamic toggle,
// report-column checkboxes untouched. Negative control: without the
// direction:ltr rule the RTL defect returns (asserted on shipped CSS).
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MiniDOM } from '../mini-dom.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function toggleScript() {
  const i = html.indexOf('Uiverse toggle enhancement');
  assert.ok(i > 0, 'enhancement present');
  // enhancement lives inside the ONE main script (copy-dist externalizes it);
  // extract from its comment to the IIFE close.
  const start = html.lastIndexOf('/* Uiverse toggle enhancement', i);
  const end = html.indexOf('})();', i) + '})();'.length;
  return html.slice(start, end);
}

test('css: direction:ltr present (RTL knob-outside-track defect cannot return)', () => {
  const cssStart = html.indexOf('.toggle-cont{');
  assert.ok(cssStart > 0);
  const css = html.slice(cssStart, html.indexOf('\n', cssStart));
  assert.match(css, /direction:ltr/);
  // negative control: the as-supplied rule had no direction -> defect shape
  assert.doesNotMatch('.toggle-cont{--primary:#54a8fc;position:relative}', /direction:ltr/);
  assert.match(html, /\.toggle-cont:has\(\.toggle-input:checked\) \.toggle-label \.cont-icon\{[^}]*translateX/);
});

test('every activation toggle in shipped markup is .ab-check (9 static + dynamic ptBw = 10, incl. email-daily + WhatsApp-after-save)', () => {
  const ids = [...html.matchAll(/<label class="ab-check"[^>]*><input type="checkbox" id="([A-Za-z]+)"/g)].map(m => m[1]);
  assert.deepEqual(ids.sort(), ['abEnabled', 'prLogo', 'prWatermark', 'profEstimateLegacy', 'ptBw', 'setAutoUpdate', 'setEmailDaily', 'setSalawat', 'setSalawatSound','setWaAfterSave'].sort());
});

test('behavior: wrap preserves node/id/checked, click toggles, change fires, dynamic enhanced, chk-month untouched', async () => {
  const dom = new MiniDOM(`<!doctype html><html dir="rtl"><body>
    <label class="ab-check"><input type="checkbox" id="setAutoUpdate" data-fn-change="autoUpdateToggle"> التحديث التلقائي</label>
    <label class="ab-check"><input type="checkbox" id="abEnabled" checked> تصدير تلقائي يومي</label>
    <label class="chk-month"><input type="checkbox" class="repCol" value="route"> خط السير</label>
    <div id="dyn"></div></body></html>`);
  const { window } = dom; const { document } = window;
  const before = document.getElementById('setAutoUpdate');
  const events = [];
  document.addEventListener('change', e => events.push(e.target.id + '=' + e.target.checked));
  window.eval(toggleScript());
  await new Promise(r => setTimeout(r, 30));

  assert.equal(document.querySelectorAll('.toggle-cont').length, 2, 'two activation toggles wrapped');
  assert.equal(document.getElementById('setAutoUpdate'), before, 'same input node moved, not recreated');
  assert.equal(before.dataset.fnChange, 'autoUpdateToggle', 'handler hook preserved');
  assert.equal(document.getElementById('abEnabled').checked, true, 'checked state preserved');
  assert.equal(document.querySelector('.chk-month .toggle-cont'), null, 'report-column checkbox untouched');
  assert.equal(document.querySelectorAll('.toggle-cont .sparkle').length, 48, '24 sparkles x2');

  before.closest('label').click();
  assert.equal(before.checked, true, 'click label -> on');
  before.closest('label').click();
  assert.equal(before.checked, false, 'click label -> off');
  assert.deepEqual(events, ['setAutoUpdate=true', 'setAutoUpdate=false']);

  // idempotent: re-enhance does not double-wrap
  window.rkEnhanceToggles(document);
  assert.equal(document.querySelectorAll('.toggle-cont').length, 2);

  // ptBw lives in the print IFRAME (separate document): shipped render()
  // must enhance that document and prCss must carry the toggle CSS.
  assert.match(html, /rkEnhanceToggles\(d\)/, 'render enhances print iframe document');
  const prCssAt = html.indexOf('function prCss');
  assert.ok(html.indexOf('.toggle-cont{', prCssAt) > prCssAt, 'toggle CSS inside prCss');
  const frame = new MiniDOM('<!doctype html><html dir="rtl"><body><div class="ptoolbar"><label class="ab-check"><input type="checkbox" id="ptBw"> أبيض وأسود</label></div></body></html>');
  window.rkEnhanceToggles(frame.window.document);
  assert.equal(frame.window.document.querySelectorAll('.toggle-cont').length, 1, 'ptBw wrapped in iframe doc');
  frame.window.document.getElementById('ptBw').closest('label').click();
  assert.equal(frame.window.document.getElementById('ptBw').checked, true, 'ptBw click toggles');
});
