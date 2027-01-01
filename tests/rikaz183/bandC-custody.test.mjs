// Rikaz 1.1.84 Band C — delegate car custody (عهدة المندوب), guidance-only.
// Hand numbers: load 20 calcium, sell 10 -> 10 in car; return 2 -> 12.
// Report order (owner): header, NEW loaded today FIRST, long separator,
// OLD already in car, total. Reconciliation per item:
// old + newLoadedToday - (todaySales - todayReturns) = totalInCar.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const rust = fs.readFileSync(path.join(root, 'src-tauri', 'src', 'main.rs'), 'utf8').replace(/\r\n/g,'\n');
const backend = fs.readFileSync(path.join(root, 'tests', 'import-regression', 'lib', 'backend.mjs'), 'utf8').replace(/\r\n/g,'\n');
const seg = (a, b) => html.split(a)[1].split(b)[0];
const C = new Function(seg('/*CUSTODY-CORE-START*/', '/*CUSTODY-CORE-END*/') +
  ';return{custodyCompute,custodyReportText,custodyValidateMove,custodyMoveSignedQty,CUSTODY_SEP};')();
const B1 = new Function(seg('/*B1-CORE-START*/', '/*B1-CORE-END*/') +
  ';return{B1_STORES,B1_EXTRA_STORES,b1ValidateBackup,b1DocErrors,b1Diff,b1EncryptBackup,b1DecryptBackup};')();
const A = new Function(seg('/*B8-CORE-START*/', '/*B8-CORE-END*/') + ';return{asstAnswer};')();
const clone = v => JSON.parse(JSON.stringify(v));

const products = [{ id: 100, name: 'كالسيوم', unit: 'عبوة' }, { id: 101, name: 'سماد ورقي', unit: 'لتر' }];
const load = (qty, date, over = {}) => Object.assign(
  { id: 'm' + qty + date, kind: 'load', delegateId: 5, prodId: 100, prodName: 'كالسيوم', unit: 'عبوة', qty, date }, over);
const inv = (qty, date, over = {}) => Object.assign(
  { id: 'i' + qty + date, num: 1, delegateId: 5, clientId: 7, date, net: qty * 50, paid: 0, items: [{ prodId: 100, prodName: 'كالسيوم', unit: 'عبوة', qty, price: 50, total: qty * 50 }] }, over);
const ret = (qty, date, over = {}) => Object.assign(
  { id: 'r' + qty + date, num: 1, delegateId: 5, clientId: 7, date, total: qty * 50, cashRefunded: 0, items: [{ prodId: 100, prodName: 'كالسيوم', unit: 'عبوة', qty, price: 50, total: qty * 50 }] }, over);
const calc = (moves, invoices, returns, cutoff = '2026-12-22') =>
  C.custodyCompute({ moves, invoices, returns, products, delegateId: 5, delegateName: 'أحمد', cutoff });

test('hand numbers: 20 loaded - 10 sold = 10; return +2 = 12', () => {
  let c = calc([load(20, '2026-12-22')], [inv(10, '2026-12-22')], []);
  assert.equal(c.rows.length, 1);
  assert.equal(c.rows[0].qty, 10);
  assert.equal(c.loadedToday[0].qty, 20);
  c = calc([load(20, '2026-12-22')], [inv(10, '2026-12-22')], [ret(2, '2026-12-22')]);
  assert.equal(c.rows[0].qty, 12);
});

test('report order + separator + reconciliation (old + new - today net = total)', () => {
  // old stock: loaded 8 yesterday, sold 3 yesterday -> 5 old at day start.
  // today: load 20 new, sell 10, return 2 -> total 5+20-8=17.
  const c = calc(
    [load(8, '2026-12-21'), load(20, '2026-12-22')],
    [inv(3, '2026-12-21'), inv(10, '2026-12-22')],
    [ret(2, '2026-12-22')]);
  const r = c.rows[0];
  assert.equal(r.loadedToday, 20);
  assert.equal(r.oldRemaining, 5);
  assert.equal(r.todaySales, 10); assert.equal(r.todayReturns, 2); assert.equal(r.todayNetOut, 8);
  assert.equal(r.qty, 17);
  assert.equal(r.oldRemaining + r.loadedToday - r.todayNetOut, r.qty, 'reconciles per item');
  assert.deepEqual(c.loadedToday.map(x => x.qty), [20]);
  assert.deepEqual(c.oldRows.map(x => x.qty), [5]);

  const text = C.custodyReportText({ delegateName: 'أحمد', date: '2026-12-22', time: '10:00',
    loadedToday: c.loadedToday, oldRows: c.oldRows, rows: c.rows, warnings: c.warnings });
  const iHead = text.indexOf('المندوب: أحمد');
  const iNew = text.indexOf('البضاعة الجديدة المحمّلة اليوم');
  const iDed = text.indexOf('خصم من العهدة اليوم (بدون فاتورة)');
  const iTot = text.indexOf('اللي في العربية دلوقتي');
  assert.ok(iHead >= 0 && iHead < iNew && iNew < iDed && iDed < iTot,
    'owner 2026-12-26 order: header < new < deduct < in-car\n' + text);
  assert.ok(!text.includes('البضاعة القديمة') && !text.includes('تسويات اليوم'),
    'only the three owner sections');
  assert.ok(!/جنيه|عمولة|رصيد/.test(text), 'no prices/balances/commission in WhatsApp text');

  // screen/print builder: same order, full-width separator element between sections
  const fn = html.slice(html.indexOf('function custodyReportHtml'), html.indexOf('async function custodyRenderPage'));
  const sNew = fn.indexOf('البضاعة الجديدة المحمّلة اليوم');
  const sDed = fn.indexOf('خصم من العهدة اليوم (بدون فاتورة)');
  const sTot = fn.indexOf('اللي في العربية دلوقتي');
  assert.ok(sNew >= 0 && sNew < sDed && sDed < sTot, 'screen/print owner order');
  assert.ok(!fn.includes('البضاعة القديمة') && !fn.includes('تسويات اليوم'),
    'screen/print only the three owner sections');
  assert.match(html, /<th>الصنف<\/th><th>الكمية<\/th>/, 'columns item/qty');
  assert.match(html, /openPrintWin\(document\.getElementById\('custRepOut'\)\.innerHTML,'report'/,
    'print reuses the same rendered report (same order) via existing print sizes');
});

test('edit/delete invoice or return recalculates (derived, nothing stored)', () => {
  const moves = [load(20, '2026-12-20')];
  assert.equal(calc(moves, [inv(10, '2026-12-22')], []).rows[0].qty, 10);
  assert.equal(calc(moves, [inv(14, '2026-12-22')], []).rows[0].qty, 6, 'edited qty');
  assert.equal(calc(moves, [], []).rows[0].qty, 20, 'invoice deleted');
  assert.equal(calc(moves, [inv(10, '2026-12-22')], [ret(2, '2026-12-22')]).rows[0].qty, 12);
  assert.equal(calc(moves, [inv(10, '2026-12-22')], []).rows[0].qty, 10, 'return deleted');
  // another delegate's invoice never touches this custody
  assert.equal(calc(moves, [inv(10, '2026-12-22', { delegateId: 9 })], []).rows[0].qty, 20);
  // date cutoff: tomorrow's sale/load excluded from today's report
  const c = calc([load(20, '2026-12-20'), load(5, '2026-12-23')], [inv(10, '2026-12-23')], []);
  assert.equal(c.rows[0].qty, 20);
  assert.equal(c.loadedToday.length, 0);
});

test('owner: negative custody never created/displayed (load 5, sell 10 => custody 0)', () => {
  const c = calc([load(5, '2026-12-22')], [inv(10, '2026-12-22')], []);
  assert.equal(c.rows[0].qty, 0);
  assert.equal(c.rows[0].negative, false);
  assert.ok(!c.warnings.some(w => w.includes('عهدة سالبة')), c.warnings.join(' | '));
});

test('moves ledger: unload/damage/loss/correction/transfer signs + validation', () => {
  const moves = [load(20, '2026-12-20'),
    load(3, '2026-12-21', { id: 'u', kind: 'unload' }),
    load(1, '2026-12-21', { id: 'd', kind: 'damage', note: 'عبوة مكسورة' }),
    load(1, '2026-12-21', { id: 'l', kind: 'loss', note: 'فقد في الطريق' }),
    load(-2, '2026-12-21', { id: 'c', kind: 'correction', note: 'عدّ فعلي' }),
    load(4, '2026-12-21', { id: 't', kind: 'transferOut', toDelegateId: 9 })];
  assert.equal(calc(moves, [], []).rows[0].qty, 20 - 3 - 1 - 1 - 2 - 4);
  const ctx = { delegateIds: [5, 9], productIds: [100] };
  assert.deepEqual(C.custodyValidateMove({ kind: 'load', delegateId: 5, prodId: 100, qty: 20, date: '2026-12-22' }, ctx), []);
  assert.ok(C.custodyValidateMove({ kind: 'load', delegateId: 5, prodId: 999, qty: 1, date: '2026-12-22' }, ctx).length, 'unregistered item refused');
  assert.deepEqual(C.custodyValidateMove({ kind: 'damage', delegateId: 5, prodId: 100, qty: 1, date: '2026-12-22' }, ctx), [], 'damage note optional (owner 2026-12-25)');
  assert.ok(C.custodyValidateMove({ kind: 'transfer', delegateId: 5, toDelegateId: 5, prodId: 100, qty: 1, date: '2026-12-22' }, ctx).length, 'transfer to self refused');
  assert.ok(C.custodyValidateMove({ kind: 'load', delegateId: 5, prodId: 100, qty: -1, date: '2026-12-22' }, ctx).length, 'negative load refused');
});

test('assistant answers custody per delegate, new today first', () => {
  const data = { clients: [], products: [], delegates: [{ name: 'أحمد' }],
    custody: [{ name: 'أحمد', loadedToday: [{ name: 'كالسيوم', qty: 20, unit: 'عبوة' }],
      rows: [{ name: 'كالسيوم', qty: 12, unit: 'عبوة' }], warnings: [] }] };
  const ans = A.asstAnswer('عهدة أحمد إيه؟', data);
  assert.ok(ans.indexOf('الجديد المحمّل النهارده') < ans.indexOf('اللي في العربية'), ans);
  assert.match(ans, /كالسيوم 20/); assert.match(ans, /كالسيوم 12/);
  assert.match(A.asstAnswer('السلام عليكم', data), /وعليكم السلام/);
});

// ── complete export/import: manual + auto + encrypted, explicitly ──
function completeFile(version = 13) {
  const data = { app: 'Rikaz Pro', version, appVersion: '1.1.84', exportDate: '2026-12-22T00:00:00Z',
    completeSecrets: true,
    settings: { company: 'شركة العهدة', backupKey: 'a'.repeat(64) },
    clients: [{ id: 7, name: 'عميل', delegateId: 5 }],
    products: [{ id: 100, name: 'كالسيوم', unit: 'عبوة', price: 50 }],
    delegates: [{ id: 5, name: 'أحمد', phone: '01012345678', commRate: 3 }],
    invoices: [inv(10, '2026-12-22')], returns: [ret(2, '2026-12-22')],
    adjustments: [], financiers: [], finTransactions: [], finSettlements: [],
    suppliers: [], purchases: [], purchaseReturns: [], expenses: [], expenseItems: [],
    collections: [], supplierPayments: [], commissionPayments: [], openings: [],
    custodyMoves: [
      { id: 'cust-seed-1', kind: 'load', delegateId: 5, prodId: 100, prodName: 'كالسيوم', unit: 'عبوة',
        qty: 20, date: '2026-12-22', note: 'تحميل صباحي مميز', createdAt: 123 },
      { id: 'cust-seed-2', kind: 'damage', delegateId: 5, prodId: 100, prodName: 'كالسيوم', unit: 'عبوة',
        qty: 1, date: '2026-12-22', note: 'عبوة مكسورة مميزة', createdAt: 124 }],
    reminders: [{ id: 'rem-seed-1', text: 'اتصل بالمورد', at: 1798761600000, done: false, firedAt: null, createdAt: 123 }],
    extraStores: { license: [], drafts: [], priceHistory: [] },
    localState: {}, quarantine: { rows: [], stores: {} } };
  data.counts = {};
  for (const st of B1.B1_STORES) data.counts[st] = data[st].length;
  for (const st of B1.B1_EXTRA_STORES) data.counts['extra:' + st] = 0;
  return data;
}

test('export/import round-trip: custodyMoves in complete file, field-by-field', () => {
  assert.ok(B1.B1_STORES.includes('custodyMoves'));
  const file = completeFile(13);
  assert.deepEqual(B1.b1ValidateBackup(clone(file), { encrypted: true }).errors, []);
  const back = clone(file); // JSON file round trip
  assert.deepEqual(B1.b1Diff(file.custodyMoves, back.custodyMoves, 'custodyMoves'), []);
  assert.equal(back.custodyMoves[0].note, 'تحميل صباحي مميز');
  assert.equal(back.counts.custodyMoves, 2);
  // custody report recomputes identically from the restored file
  const c = C.custodyCompute({ moves: back.custodyMoves, invoices: back.invoices, returns: back.returns,
    products: back.products, delegateId: 5, delegateName: 'أحمد', cutoff: '2026-12-22' });
  assert.equal(c.rows[0].qty, 20 - 1 - 10 + 2);
  // v13 file missing custodyMoves is partial -> refused; v12 file without it is legacy -> accepted
  const partial = completeFile(13); delete partial.custodyMoves; delete partial.counts.custodyMoves;
  assert.ok(B1.b1ValidateBackup(partial, { encrypted: true }).errors.some(e => e.includes('custodyMoves')));
  const legacy = completeFile(12); delete legacy.custodyMoves; delete legacy.counts.custodyMoves;
  assert.deepEqual(B1.b1ValidateBackup(legacy, { encrypted: true }).errors, [], 'pre-custody file still restores');
  // corrupt custody rows hard-fail import
  const bad = completeFile(13); bad.custodyMoves[0].qty = -20;
  assert.ok(B1.b1ValidateBackup(bad, { encrypted: true }).errors.length > 0);
  assert.ok(B1.b1DocErrors('custody', { kind: 'load', delegateId: 5, prodId: 100, qty: 0 }).length > 0);
});

test('encrypted complete export round-trip carries custodyMoves', async () => {
  const data = completeFile(13);
  const env = await B1.b1EncryptBackup(data, 'كلمة سر العهدة');
  assert.ok(!JSON.stringify(env).includes('تحميل صباحي مميز'), 'no plaintext custody in envelope');
  const back = await B1.b1DecryptBackup(clone(env), 'كلمة سر العهدة');
  assert.deepEqual(B1.b1Diff(data.custodyMoves, back.custodyMoves, 'custodyMoves'), []);
  assert.deepEqual(B1.b1ValidateBackup(back, { encrypted: true }).errors, []);
});

test('manual + auto + encrypted all build from the one BACKUP_STORES list incl custody', () => {
  assert.match(html, /BACKUP_STORES = \[[^\]]*'custodyMoves','reminders'\]/);
  assert.match(html, /for\(const st of BACKUP_STORES\)\{ data\[st\]=await readStore\(st\)/,
    'buildBackupData reads custodyMoves');
  assert.match(html, /async function exportData\(\)\{ return _exportData\(false\); \}/);
  // B9 streamed: manual plain+encrypted and auto all go through
  // prepareBackupMeta({includeSecrets:true}) -> the one complete builder
  assert.ok((html.match(/prepareBackupMeta\(\{includeSecrets:true/g) || []).length >= 2,
    'manual+auto share complete streamed builder (owner 2026-12-24)');
  assert.match(html, /buildBackupData\(\s*Object\.assign\(\{\},opts\|\|\{\},\{skipIntegrity:true\}\)\)/,
    'prepareBackupMeta is the one builder entry');
  assert.match(html, /BACKUP_FORMAT_VERSION = 13/);
  assert.match(html, /custodyMoves:'حركة عهدة'/, 'labelled in import summary');
  assert.match(html, /if\(st==='custodyMoves'&&fileVer<13\) continue;/, 'legacy import keeps device custody');
  assert.ok(rust.includes('"custodyMoves"'), 'Rust store allowlist');
  assert.ok(backend.includes("'custodyMoves'"), 'import-regression backend mirror');
});

test('wiring: page, big report button, CSP data-fn only, guidance-only', () => {
  assert.ok(html.includes('id="page-custody"') && html.includes('id="sb-custody"'));
  assert.match(html, /data-fn-click="custodyOpenReport"[^>]*>📋 تقرير العهد</, 'big top report button');
  assert.ok(!html.includes('>إرشادية فقط<')); // owner 2026-12-28: no filler
  const page = html.slice(html.indexOf('id="page-custody"'), html.indexOf('id="page-expenses"'));
  assert.ok(!/ on(click|input|change|focus|blur|mousedown)=/.test(page), 'no inline handlers (CSP)');
  for (const fn of ['custodyGo', 'custodySave', 'custodyGenReport', 'custodyPrintReport', 'custodyWaReport'])
    assert.ok(html.includes("'" + fn + "'"), fn + ' in allowlist');
  assert.match(html, /custRepOut:\['custRepDl','custRepDate'\]/, 'print/WA stamp guard');
  assert.match(html, /waSnapSet\('custRepOut'/, 'WhatsApp snapshot from generator');
  assert.match(html, /phone:dl\?dl\.phone:''/, 'WhatsApp to delegate phone');
  // custody code writes only custodyMoves
  const ui = html.slice(html.indexOf('// ── عهدة المندوب: UI'), html.indexOf('/*B8-CORE-START*/'));
  const stores = [...ui.matchAll(/store:'(\w+)'/g)].map(m => m[1]);
  assert.ok(stores.length > 0 && stores.every(st => st === 'custodyMoves'), 'writes: ' + stores.join(','));
  assert.ok(!/idbPut\('(invoices|returns|products|delegates)'/.test(ui));
});
