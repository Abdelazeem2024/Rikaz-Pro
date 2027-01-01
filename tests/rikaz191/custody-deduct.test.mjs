// Rikaz 1.1.91 — owner 2026-12-23: custody deduction without invoice.
// Hand scenario: warehouse opening 100; load car 20 (custody 20, stock 100);
// sell 10 (custody 10, stock 90); damage 2 (custody 8, stock STILL 90 —
// damaged never restocks sellable); sound return 3 (custody 5, stock 93).
// Edit damage 2->4: custody 3, stock 93. Delete return: custody 6, stock 90.
import test from 'node:test';
import { APP_VERSION } from '../app-version.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const seg = (a, b) => html.split(a)[1].split(b)[0];
const C = new Function(seg('/*CUSTODY-CORE-START*/', '/*CUSTODY-CORE-END*/') +
  ';return{custodyCompute,custodyReportText,custodyValidateMove};')();
const A = new Function(seg('/*B8-CORE-START*/', '/*B8-CORE-END*/') + ';return{asstAnswer};')();
const B1 = new Function(seg('/*B1-CORE-START*/', '/*B1-CORE-END*/') +
  ';return{B1_STORES,b1Diff};')();
// acctInventory extracted verbatim with its three helpers stubbed identically
const invFn = html.slice(html.indexOf('function acctInventory'), html.indexOf('function acctPayMethod'));
const acctInventory = new Function('n2', 'isoDate', 'acctKey', 'acctId',
  invFn + ';return acctInventory;')(
  v => Math.round((Number(v) || 0) * 100) / 100,
  v => v ? String(v).slice(0, 10) : null,
  v => String(v), v => v);
const products = [{ id: 100, name: 'كالسيوم', unit: 'عبوة' }];
const D = '2026-12-23';
const moves = [
  { id: 'l', kind: 'load', delegateId: 5, prodId: 100, prodName: 'كالسيوم', unit: 'عبوة', qty: 20, date: D },
  { id: 'd', kind: 'damage', delegateId: 5, prodId: 100, prodName: 'كالسيوم', unit: 'عبوة', qty: 2, date: D, note: 'عبوة مكسورة' },
  { id: 'u', kind: 'unload', delegateId: 5, prodId: 100, prodName: 'كالسيوم', unit: 'عبوة', qty: 3, date: D, note: 'سليم' }];
const invoice = { id: 'i', num: 1, delegateId: 5, clientId: 7, date: D, net: 500, paid: 0,
  items: [{ prodId: 100, prodName: 'كالسيوم', unit: 'عبوة', qty: 10, price: 50, total: 500 }] };
const book = mv => ({ openings: [{ openingType: 'inventory', prodId: 100, qty: 100, date: '2026-12-01' }],
  purchases: [], purchaseReturns: [], invoices: [invoice], returns: [], custodyMoves: mv });
const stock = mv => acctInventory(book(mv), null).byProduct.get('100').qty;
const cust = mv => C.custodyCompute({ moves: mv, invoices: [invoice], returns: [], products,
  delegateId: 5, delegateName: 'أحمد', cutoff: D });

test('hand scenario: damage deducts custody only, sound return restocks warehouse', () => {
  assert.equal(stock([moves[0]]), 80, 'owner: load -20, sale from custody no 2nd deduct');
  assert.equal(cust([moves[0]]).rows[0].qty, 10);
  assert.equal(stock(moves.slice(0, 2)), 80, 'damage 2: never restocks');
  assert.equal(cust(moves.slice(0, 2)).rows[0].qty, 8);
  assert.equal(stock(moves), 83, 'sound return 3 restocks warehouse');
  assert.equal(cust(moves).rows[0].qty, 5);
  // edit damage 2->4 and delete return: both derived, recalculate exactly
  const edited = moves.map(m => m.id === 'd' ? { ...m, qty: 4 } : m);
  assert.equal(cust(edited).rows[0].qty, 3); assert.equal(stock(edited), 83);
  const deleted = edited.filter(m => m.id !== 'u');
  assert.equal(cust(deleted).rows[0].qty, 6); assert.equal(stock(deleted), 80);
  // as-of before the deduction date: no restock yet
  assert.equal(acctInventory(book(moves), '2026-12-22').byProduct.get('100').qty, 100);
});

test('report: separate named deduction section, screen + WhatsApp, equation foots', () => {
  const c = cust(moves);
  assert.deepEqual(c.deductions.map(d => [d.kind, d.qty]), [['damage', 2], ['unload', 3]]);
  const r = c.rows[0];
  assert.equal(r.oldRemaining + r.loadedToday - r.todayNetOut + r.todayOther, r.qty, 'identity');
  const text = C.custodyReportText({ delegateName: 'أحمد', date: D, loadedToday: c.loadedToday,
    oldRows: c.oldRows, deductions: c.deductions, rows: c.rows, warnings: c.warnings });
  assert.match(text, /خصم من العهدة اليوم \(بدون فاتورة\):/);
  assert.match(text, /تلف — كالسيوم — 2 عبوة — عبوة مكسورة/);
  assert.match(text, /إرجاع للمخزن — كالسيوم — 3 عبوة/);
  // owner 2026-12-26: only new-loaded, deduct-today, in-car — in this order
  assert.ok(text.indexOf('البضاعة الجديدة المحمّلة اليوم') < text.indexOf('خصم من العهدة اليوم') &&
    text.indexOf('خصم من العهدة اليوم') < text.indexOf('اللي في العربية دلوقتي'), 'section order');
  assert.ok(!text.includes('البضاعة القديمة') && !text.includes('تسويات اليوم'), 'only the three sections');
  const fn = html.slice(html.indexOf('function custodyReportHtml'), html.indexOf('async function custodyRenderPage'));
  assert.match(fn, /خصم من العهدة اليوم \(بدون فاتورة\)/, 'screen/print same section');
  assert.match(html, /deductions:comp\.deductions/, 'WhatsApp snapshot carries deductions');
});

test('owner: over-deduction floors custody at 0, no negative displayed; validation', () => {
  const over = [...moves, { id: 'x', kind: 'damage', delegateId: 5, prodId: 100,
    prodName: 'كالسيوم', unit: 'عبوة', qty: 9, date: D, note: 'تلف إضافي' }];
  const c = cust(over);
  assert.equal(c.rows[0].qty, 0);
  assert.ok(!c.warnings.some(w => w.includes('عهدة سالبة')));
  assert.ok(!html.includes('عهدة سالبة'), 'negative custody never displayed (owner)');
  // owner 2026-12-28: negative warning lines are filler in the report —
  // screen/print/PDF/WhatsApp show the negative quantity only, no warning
  // lines; the internal warning/toast at entry stays.
  const negText = C.custodyReportText({ delegateName: 'أحمد', date: D,
    loadedToday: c.loadedToday, deductions: c.deductions, rows: c.rows, warnings: c.warnings });
  assert.match(negText, /كالسيوم — 0 عبوة/, 'custody floored at zero');
  assert.ok(!negText.includes('عهدة سالبة') && !negText.includes('راجع التحميل'), 'no warning filler in WhatsApp text');
  const repFn = html.slice(html.indexOf('function custodyReportHtml'), html.indexOf('async function custodyRenderPage'));
  assert.ok(!repFn.includes('warnings'), 'no warnings block in report HTML/print/PDF');
  const ctx = { delegateIds: [5], productIds: [100], today: D };
  for (const k of ['damage','loss','correction']) assert.deepEqual(C.custodyValidateMove({ kind: k, delegateId: 5, prodId: 100, qty: 1, date: D }, ctx), [], k+' note optional (owner 2026-12-25)');
  assert.ok(html.includes('ملاحظة / سبب (اختياري)'), 'note labelled optional');
  assert.deepEqual(C.custodyValidateMove({ kind: 'unload', delegateId: 5, prodId: 100, qty: 1, date: D }, ctx), []);
});

test('UI: deduction entry defaults to تلف, explicit short labels, smart search reused', () => {
  assert.match(html, /data-fn-click="custodyDeductGo"[^>]*>➖ خصم من العهدة بدون فاتورة \(تلف \/ إرجاع للمخزن\)</);
  assert.match(html, /function custodyDeductGo\(\)\{[\s\S]{0,300}kind\.value='damage'/, 'default تلف');
  assert.ok(html.includes("'custodyDeductGo'"), 'allowlisted for CSP');
  assert.ok(html.includes('<option value="damage">تلف — لا يرجع للمخزن</option>'));
  assert.ok(html.includes('<option value="unload">إرجاع للمخزن — سليم</option>'));
  assert.ok(html.includes('id="custProdSearch"'), 'smart item search');
  assert.match(html, /acctRefreshStockDerived\(\)/, 'stock refreshed after save/delete');
});

test('assistant answers custody incl. today deduction; export round-trip', () => {
  const c = cust(moves);
  const ans = A.asstAnswer('عهدة أحمد ايه والتلف النهارده؟', { custody: [{ name: 'أحمد',
    rows: c.rows, loadedToday: c.loadedToday, deductions: c.deductions, warnings: [] }] });
  assert.match(ans, /خصم النهارده بدون فاتورة/);
  assert.match(ans, /تلف — لا يرجع للمخزن كالسيوم 2/);
  assert.match(ans, /إرجاع للمخزن — سليم كالسيوم 3/);
  assert.ok(B1.B1_STORES.includes('custodyMoves'));
  const back = JSON.parse(JSON.stringify(moves));
  assert.deepEqual(B1.b1Diff(moves, back, 'custodyMoves'), [], 'field-by-field round trip');
  assert.equal(cust(back).rows[0].qty, 5);
  assert.equal(stock(back), 83, 'restored file restocks identically');
});

test('version consistent, small edition only', () => {
  assert.ok(html.includes("APP_VERSION = '"+APP_VERSION+"'"));
  const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8').replace(/\r\n/g,'\n'));
  assert.equal(conf.version, APP_VERSION);
  assert.equal(conf.bundle.windows.webviewInstallMode.type, 'downloadBootstrapper');
});

test('owner 2026-12-26: every non-invoice deduction today is named in section 2', () => {
  const all = [
    { id: 'l', kind: 'load', delegateId: 5, prodId: 100, prodName: 'كالسيوم', unit: 'عبوة', qty: 50, date: D },
    { id: 'u', kind: 'unload', delegateId: 5, prodId: 100, prodName: 'كالسيوم', unit: 'عبوة', qty: 3, date: D },
    { id: 'd', kind: 'damage', delegateId: 5, prodId: 100, prodName: 'كالسيوم', unit: 'عبوة', qty: 2, date: D },
    { id: 'x', kind: 'loss', delegateId: 5, prodId: 100, prodName: 'كالسيوم', unit: 'عبوة', qty: 4, date: D },
    { id: 'c', kind: 'correction', delegateId: 5, prodId: 100, prodName: 'كالسيوم', unit: 'عبوة', qty: -1, date: D },
    { id: 't', kind: 'transferOut', delegateId: 5, toDelegateId: 6, prodId: 100, prodName: 'كالسيوم', unit: 'عبوة', qty: 5, date: D },
  ];
  const c = cust(all);
  assert.deepEqual(c.deductions.map(d => [d.kind, d.qty]).sort(),
    [['correction', 1], ['damage', 2], ['loss', 4], ['transferOut', 5], ['unload', 3]],
    'unload+damage+loss+correction+transfer-out all named, none vanishes');
  assert.equal(c.rows[0].qty, 50 - 10 - 3 - 2 - 4 - 1 - 5, 'car now = 25 after invoice 10');
});
