// Rikaz 1.3.48 — «بصمة الجهاز» is the fresh hardware fingerprint ONLY.
// Root: licEvaluate fell back to rec.installId when the hardware read was
// pending/failed; the panel displayed/copied that 32-hex install id as the
// device fingerprint, so a PERM code was generated bound to the wrong value
// (legacy warning). Behaviour proof lives in cases N08 + R030E; this gate
// pins the class in the shipped text so the fallback cannot return quietly.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');
const seg = (a, b) => {
  const i = html.indexOf(a), j = html.indexOf(b, i);
  assert.ok(i >= 0 && j > i, 'segment ' + a);
  return html.slice(i, j);
};

test('version bumped to 1.3.49 on package + APP_VERSION', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, '1.3.49');
  assert.ok(html.includes("const APP_VERSION = '1.3.49';"));
});

test('licHwValue is fresh-hardware only: no installId, no stored bound value', () => {
  const fn = seg('function licHwValue(){', 'function licHwState()')
    .split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n'); // code only, not comments
  assert.match(fn, /LICHW && LICHW\.ok/);
  assert.ok(!fn.includes('installId'), fn);
  assert.ok(!fn.includes('LICREC.hw'), fn);
  assert.match(fn, /return '';/);
});

test('licEvaluate fingerprint never falls back to installId; legacy match never displayed', () => {
  assert.ok(!html.includes('licHwValue()||rec.installId'));
  assert.ok(!html.includes('fingerprint:(licHwValue()||'));
  const ev = seg('function licEvaluate(){', 'function licLocked()');
  assert.match(ev, /fingerprint:licHwValue\(\), hwState:licHwState\(\)/);
  assert.match(ev, /if\(s\.legacyInstallId\) s\.fingerprint=licHwValue\(\);/);
  assert.ok(!/else if\(matched\) s\.fingerprint=matched;[\s\S]{0,40}legacy/.test(ev));
});

test('copy/prepare await a fresh hardware read and never read the input value', () => {
  const fresh = seg('async function licFreshHwFp(cid){', 'async function licCopyFp(cid){');
  assert.match(fresh, /await licHwRead\(\)/);
  assert.match(fresh, /const fp=licHwValue\(\);/);
  assert.match(fresh, /لم يُنسخ شيء/);
  const copy = seg('async function licCopyFp(cid){', 'async function licPrepareMsg(cid){');
  const prep = seg('async function licPrepareMsg(cid){', 'async function licActivate(cid){');
  for (const fn of [copy, prep]) {
    assert.match(fn, /await licFreshHwFp\(cid\)/);
    assert.match(fn, /hw-unavailable/);
    assert.ok(!/\.value\)\|\|licHwValue/.test(fn), fn);
    assert.ok(!fn.includes('installId'), fn);
  }
});

test('panel shows loading/unavailable explicitly and disables copy/prepare without hw', () => {
  const panel = seg('function renderLicensePanel(cid){', 'function licClipboardAdapters(cid){');
  assert.match(panel, /جاري قراءة بصمة العتاد…/);
  assert.match(panel, /بصمة العتاد غير متاحة الآن/);
  assert.equal((panel.match(/s\.fingerprint\?'':' disabled'/g) || []).length, 2);
  const src = seg('function licHwSourceText(){', 'function licHwMismatch()');
  assert.match(src, /جاري قراءة بصمة عتاد الجهاز/);
  assert.match(src, /تعذّرت قراءة بصمة عتاد الجهاز/);
  assert.ok(!src.includes('معرّف التثبيت'), src);
  // source line is prominent, not small print
  assert.match(html, /\.lic-fp-src\{font-size:\.92rem;font-weight:800/);
});

test('every completed hardware read refreshes the licence UI in all modes', () => {
  const once = seg('async function licHwReadOnce(){', 'function licHwValue(){');
  assert.match(once, /if\(LICREC && typeof document!=='undefined' && document\.body\) licRefreshUI\(\);/);
  const refresh = seg('function licRefreshUI(){', 'function licMsg(cid');
  assert.match(refresh, /s\.hwState\|\|''/);
  assert.match(html, /function licOpenModal\(\)\{[^}]*licHwRead\(\)/);
  assert.match(html, /function licOpenSettings\(\)\{ try\{ licHwRead\(\)/);
});

test('no surface labels installId as the fingerprint (settings/login/notices/export audit)', () => {
  // The only fingerprint display/copy surfaces are the licence panel
  // (settings + login share renderLicensePanel) and licPrepareMessage.
  assert.equal((html.match(/بصمة الجهاز \(انسخها/g) || []).length, 1);
  assert.equal((html.match(/licPrepareMessage\(fp,APP_VERSION\)/g) || []).length, 1);
  assert.ok(!/بصمة الجهاز: '\+String\(LICREC/.test(html));
  assert.ok(!html.includes("value=\"${esc(LICREC.installId)}"));
});
