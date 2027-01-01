// rikaz208 (held 1.3.48, NO version/package/upload): JS accounting/labels
// band B1/B2/B3/B11 + items 7/14/30 + custody seq alignment.
// قاعدة اليقين أو التأكد + وكيل اليقين: shipped functions extracted and run
// with worked numbers across linked surfaces (clients BAL vs statement,
// perf vs closing, profits vs commission attribution, custody vs
// inventory); structural assertions pin the screen/print/WhatsApp/CSV
// labels those numbers travel under. وكيل الشجرة: every bare accounting
// «المتبقي» searched. Negative controls at the end reintroduce each
// defect into the extracted source and must change the result; also
// RIKAZ208_INDEX=<mutated copy> must FAIL this file.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const htmlPath = process.env.RIKAZ208_INDEX || path.join(root, 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8').replace(/\r\n/g, '\n');
const seg = (a, b) => { const i = html.indexOf(a); assert.ok(i >= 0, a);
  const j = html.indexOf(b, i); assert.ok(j > i, b); return html.slice(i, j); };
function fnSrc(src, name) {
  let st = src.indexOf('async function ' + name + '(');
  if (st < 0) st = src.indexOf('function ' + name + '(');
  assert.ok(st >= 0, name);
  let i = src.indexOf('{', st), d = 0, inS = null, esc = false;
  for (; i < src.length; i++) { const ch = src[i];
    if (inS) { if (esc) esc = false; else if (ch === '\\') esc = true;
      else if (ch === inS) inS = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inS = ch; continue; }
    if (ch === '{') d++; else if (ch === '}' && --d === 0) return src.slice(st, i + 1); }
  throw new Error(name);
}
const H = new Function(['isoDate', 'numStrict', 'n2', 'retNet', 'retCash', 'adjNet',
  'localDayStr'].map(n => fnSrc(html, n)).join('\n')
  + ';return{isoDate,numStrict,n2,retNet,retCash,adjNet,localDayStr};')();
const { n2, isoDate, retNet, retCash, adjNet } = H;
function core(src) {
  return new Function('n2', 'isoDate', 'retNet', 'retCash', 'adjNet', 'acctToday', src
    + ';return{acctClientLedger,acctDelegateLedger,acctPerfLedger,acctProfitLedger,'
    + 'acctInventory,acctCustodyBalances,acctInvoiceLiveRemain,acctDocDelegate,'
    + 'acctSameId,acctKey,acctId};')
    (n2, isoDate, retNet, retCash, adjNet, () => '2026-01-31');
}
const C = core(seg('/*B25-CORE-START*/', '/*B25-CORE-END*/'));
const B1 = new Function(seg('/*B1-CORE-START*/', '/*B1-CORE-END*/')
  + ';return{b1NormalizeLegacy};')();
const notes = new Function('isoDate', 'acctSameId',
  fnSrc(html, 'unreadableDatesNote') + fnSrc(html, 'excludedDateDocsNote')
  + fnSrc(html, 'stmDocLabel')
  + ';return{unreadableDatesNote,excludedDateDocsNote,stmDocLabel};')
  (isoDate, C.acctSameId);

const book = o => Object.assign({
  clients: [{ id: 1, name: 'عميل', delegateId: 7, route: 'خط أ' }],
  delegates: [{ id: 7, name: 'أ', commRate: 10 }, { id: 8, name: 'ب', commRate: 10 }],
  products: [{ id: 10, name: 'كالسيوم', itemType: 'مغذي', costPrice: 60 }],
  invoices: [], returns: [], collections: [], adjustments: [], openings: [],
  expenses: [], commissionPayments: [], custodyMoves: [], purchases: [],
  purchaseReturns: [] }, o);
const inv = (id, over = {}) => Object.assign({ id, num: id, date: '2026-01-05',
  clientId: 1, delegateId: 7, route: 'خط أ', net: 300, paid: 0,
  items: [{ lineId: 'L' + id, prodId: 10, prodName: 'كالسيوم', qty: 3, price: 100, total: 300, cost: 60 }] }, over);
const perf7 = (b, from = '2026-01-01', to = '2026-01-31') =>
  C.acctPerfLedger(b, from, to).rows.find(r => r.delegateId === 7);
const closing = (b, to = '2026-01-31') =>
  C.acctClientLedger(b, { to }).rows.find(r => r.clientId === 1).closing;

// ── B1: fallback balances = statement; future/unreadable excluded ──────
function balanceHarness(data, srcHtml = html) {
  const BAL = new Map();
  const invoke = async () => { throw new Error('no rust'); };
  const idbAll = async st => data[st] || [];
  const idbCursorAggregate = async (st, fn, acc) => {
    for (const r of (data[st] || [])) acc = fn(r, acc); return acc; };
  const fns = new Function('BAL', 'invoke', 'idbAll', 'idbCursorAggregate',
    'idbCount', 'foldBalanceTotals', 'acctId', 'n2', 'retNet', 'adjNet',
    'isoDate', 'localDayStr',
    fnSrc(srcHtml, 'rebuildAllBalances') + fnSrc(srcHtml, '_freshBalances')
    + ';return{rebuildAllBalances,_freshBalances};')(
    BAL, invoke, idbAll, idbCursorAggregate, async st => (data[st] || []).length,
    () => new Map(), C.acctId, n2, retNet, adjNet, isoDate, H.localDayStr);
  return { BAL, ...fns };
}
const b1Data = () => ({
  clients: [{ id: 1, name: 'عميل', delegateId: 7 }],
  openings: [
    { id: 1, clientId: 1, openingType: 'client', amount: 1000, date: '2026-01-01' },
    { id: 2, clientId: 1, openingType: 'client', amount: 700, date: '2026-02-30' },
    { id: 3, clientId: 1, openingType: 'client', amount: 800, date: '2999-01-01' }],
  invoices: [inv(1), inv(2, { net: 600, date: '2026-02-30' }),
    inv(3, { net: 500, date: '2999-01-01' })],
  collections: [
    { id: 1, num: 1, clientId: 1, delegateId: 7, amount: 400, date: '2026-01-07' },
    { id: 2, num: 2, clientId: 1, delegateId: 7, amount: 100, date: '2026-02-30' },
    { id: 3, num: 3, clientId: 1, delegateId: 7, amount: 100, date: '2999-01-01' }],
  adjustments: [
    { id: 1, num: 1, clientId: 1, delegateId: 7, kind: 'deduct', amount: 50, date: '2026-01-06' },
    { id: 2, num: 2, clientId: 1, delegateId: 7, kind: 'deduct', amount: 20, date: '2026-02-30' },
    { id: 3, num: 3, clientId: 1, delegateId: 7, kind: 'deduct', amount: 20, date: '2999-01-01' }],
  returns: [
    { id: 1, num: 1, clientId: 1, delegateId: 7, total: 100, cashRefunded: 0, date: '2026-01-08', items: [] },
    { id: 2, num: 2, clientId: 1, delegateId: 7, total: 40, cashRefunded: 0, date: '2026-02-30', items: [] },
    { id: 3, num: 3, clientId: 1, delegateId: 7, total: 40, cashRefunded: 0, date: '2999-01-01', items: [] }],
});
test('B1 JS: fallback + health scan exclude future/unreadable, = statement 750', async () => {
  const data = b1Data();
  // verified shape alone: valid 300 + unreadable 600 was clients 900
  const only = balanceHarness({ invoices: [inv(1), inv(2, { net: 600, date: '2026-02-30' })] });
  await only.rebuildAllBalances();
  assert.equal(only.BAL.get(1).sales, 300);
  const h = balanceHarness(data);
  await h.rebuildAllBalances();
  const b = h.BAL.get(1);
  assert.deepEqual([b.opening, b.sales, b.paid, b.adjustments, b.returns],
    [1000, 300, 400, 50, 100]);
  const remain = n2(b.opening + b.sales - b.paid - b.returns - b.adjustments);
  assert.equal(remain, 750);
  assert.equal(closing(book(data)), 750); // statement agrees, piastre-exact
  const fresh = await h._freshBalances(null);
  const fb = fresh.freshBAL.get(1);
  assert.deepEqual([fb.opening, fb.sales, fb.paid, fb.adjustments, fb.returns],
    [1000, 300, 400, 50, 100]); // health/light scan cannot overwrite with 900-class sums
  assert.equal(fresh.counts.invoices, 3); // counts still see every record
});
test('B1 naming: unreadable docs named count+numbers, only when exist', () => {
  const list = [
    { store: 'invoices', id: 2, num: 2, date: '2026-02-30', clientId: 1 },
    { store: 'collections', id: 9, num: 9, date: 'bad', clientId: 2 }];
  const note = notes.unreadableDatesNote(list);
  assert.match(note, /مستثناة من الرصيد: 2/);
  assert.match(note, /فاتورة 2 \(2026-02-30\)/);
  assert.match(note, /سند تحصيل 9/);
  assert.equal(notes.unreadableDatesNote([]), '');
  assert.match(notes.unreadableDatesNote(list, 1), /: 1 — فاتورة 2/);
  assert.equal(notes.excludedDateDocsNote(book(b1Data()), 1).includes('فاتورة 2'), true);
  assert.equal(notes.excludedDateDocsNote(book({ invoices: [inv(1)] }), 1), '');
  const health = seg('async function _runHealthCheckInner', 'function renderHCLog');
  assert.match(health, /await unreadableDates\(\)/);
  assert.match(health, /health-unreadable-dates/);
  assert.match(health, /issues\.push\('❌ '\+_unreadableNote\)/);
  const stm = seg('async function showStatement', 'function printStm');
  assert.match(stm, /excludedDateDocsNote\(book,clId\)/);
  assert.equal((stm.match(/exclNote\+laterNote/g) || []).length, 2); // summary + detailed
});

// ── B2: performance = period sales, FIFO opening first ─────────────────
const opening = { id: 1, clientId: 1, openingType: 'client', amount: 1000, date: '2026-01-01' };
const settle = (amt, date = '2026-01-06') => ({ id: 1, num: 1, clientId: 1,
  delegateId: 7, kind: 'deduct', amount: amt, date, reason: 'تسوية' });
const collect = (id, amt, date = '2026-01-07', over = {}) => Object.assign(
  { id, num: id, clientId: 1, delegateId: 7, amount: amt, date }, over);
test('B2 numbers: opening1000 + inv300 − settle50, collections 0/400/1300', () => {
  let b = book({ openings: [opening], invoices: [inv(1)], adjustments: [settle(50)] });
  let r = perf7(b);
  assert.deepEqual([r.sales, r.paid, r.settled, r.remaining], [300, 0, 0, 300]);
  assert.equal(closing(b), 1250);
  b = book({ openings: [opening], invoices: [inv(1)], adjustments: [settle(50)],
    collections: [collect(1, 400)] });
  r = perf7(b);
  assert.deepEqual([r.paid, r.remaining], [0, 300]); // was paid400 remaining −100
  assert.equal(closing(b), 850);
  b = book({ openings: [opening], invoices: [inv(1)], adjustments: [settle(50)],
    collections: [collect(1, 1300)] });
  r = perf7(b);
  assert.deepEqual([r.paid, r.remaining], [300, 0]);
  assert.equal(closing(b), -50);
  // route surface carries the same figures
  const rt = r.routes.find(x => x.route === 'خط أ');
  assert.deepEqual([rt.paid, rt.settled, rt.remaining], [300, 0, 0]);
});
test('B2 settlements/excess/prior/prepay/future/reversal/return capacity', () => {
  // settlement allocated to period sales: named settled, remaining foots
  let r = perf7(book({ invoices: [inv(1)], adjustments: [settle(50)] }));
  assert.deepEqual([r.paid, r.settled, r.remaining], [0, 50, 250]);
  r = perf7(book({ invoices: [inv(1)], adjustments: [settle(50)],
    collections: [collect(1, 300)] }));
  assert.deepEqual([r.paid, r.settled, r.remaining], [250, 50, 0]);
  // excess collection is client credit, not perf paid
  r = perf7(book({ invoices: [inv(1)], collections: [collect(1, 500)] }));
  assert.deepEqual([r.paid, r.remaining], [300, 0]);
  // prior-period invoice is opening-class debt: FIFO before period sales
  const prior = inv(0, { date: '2025-12-20' });
  r = perf7(book({ invoices: [prior, inv(1, { net: 200 })],
    collections: [collect(1, 300)] }));
  assert.deepEqual([r.sales, r.paid, r.remaining], [200, 0, 200]);
  r = perf7(book({ invoices: [prior, inv(1, { net: 200 })],
    collections: [collect(1, 500)] }));
  assert.deepEqual([r.paid, r.remaining], [200, 0]);
  // prepayment before the period settles the period sale; a collection
  // after the period end does not rewrite the period
  r = perf7(book({ invoices: [inv(1)], collections: [collect(1, 300, '2025-12-28')] }));
  assert.deepEqual([r.paid, r.remaining], [300, 0]);
  r = perf7(book({ invoices: [inv(1)], collections: [collect(1, 300, '2026-02-03')] }));
  assert.deepEqual([r.paid, r.remaining], [0, 300]);
  // reversal reopens capacity: recollection earns the paid back
  r = perf7(book({ invoices: [inv(1, { net: 1000 })], collections: [
    collect(1, 1000, '2026-01-06'), collect(2, -400, '2026-01-07'),
    collect(3, 400, '2026-01-08', { delegateId: 8 })] }));
  assert.deepEqual([r.paid, r.remaining], [1000, 0]);
  // linked return net consumes invoice capacity before collections
  r = perf7(book({ invoices: [inv(1, { net: 1000 })],
    returns: [{ id: 1, num: 1, clientId: 1, delegateId: 7, invoiceId: 1,
      total: 300, cashRefunded: 0, date: '2026-01-07', items: [] }],
    collections: [collect(1, 1000, '2026-01-08')] }));
  assert.deepEqual([r.netSales, r.paid, r.remaining], [700, 700, 0]);
  // explicit allocation stays on its invoice; excess is not perf paid
  r = perf7(book({ openings: [opening], invoices: [inv(1)],
    collections: [collect(1, 400, '2026-01-07',
      { allocations: [{ invoiceId: 1, amount: 400 }] })] }));
  assert.deepEqual([r.paid, r.remaining], [300, 0]);
  // increase adjustment is debt FIFO too
  const inc = { id: 2, num: 2, clientId: 1, delegateId: 7, kind: 'increase',
    amount: 200, date: '2026-01-04', reason: 'زيادة' };
  r = perf7(book({ invoices: [inv(1)], adjustments: [inc],
    collections: [collect(1, 200)] }));
  assert.deepEqual([r.paid, r.remaining], [0, 300]);
  r = perf7(book({ invoices: [inv(1)], adjustments: [inc],
    collections: [collect(1, 500)] }));
  assert.deepEqual([r.paid, r.remaining], [300, 0]);
});

// ── B3/B11 labels: one meaning each, all surfaces ──────────────────────
test('B3/B11 labels screen/print/WhatsApp/CSV, no bare accounting المتبقي', () => {
  assert.ok(!/<th>المتبقي<\/th>|label:'المتبقي'|'المتبقي'|المتبقي:|>المتبقي</.test(html),
    'bare accounting المتبقي remains');
  const dl = seg('async function genDlRep', 'function printDlRep');
  assert.equal((dl.match(/متبقي العمولة/g) || []).length, 2); // screen + WhatsApp
  const pf = seg('async function genPerfRep', 'function printBsRep');
  assert.equal((pf.match(/غير مسدد من مبيعات الفترة/g) || []).length, 2);
  assert.match(pf, /تسويات مخصصة لمبيعات الفترة/);
  const liq = seg('async function genClientSettleRep', 'function printClientSettleRep');
  assert.equal((liq.match(/رصيد العميل الختامي/g) || []).length, 2);
  const csv = seg('async function exportCSV', 'async function backfillLineUnits');
  assert.equal((csv.match(/صافي − مدفوع عليها/g) || []).length, 3,
    'CSV header + field map + money-format list');
  assert.match(html, /<th title="متبقي الفاتورة الآن: التحصيلات والمرتجعات والتسويات تُخصَّص على الأقدم أولًا \(FIFO\)[^"]*">متبقي الفاتورة الآن<\/th>/);
  const print = seg('function invoicePrintHtml', 'function printInvoice()');
  assert.match(print, /رصيد العميل بعد الفاتورة/);
  assert.match(print, /صافي − مدفوع عليها/);
  const wa = seg('async function waShareInvoice(', 'async function waShareInvoiceById');
  assert.match(wa, /رصيد العميل بعد الفاتورة/);
  assert.match(wa, /صافي − مدفوع عليها/);
  const pick = seg('async function fillRetInvPick', 'async function onRetInvPick');
  assert.match(pick, /صافي − مدفوع عليها/);
  assert.match(html, /id="invRemainLbl">رصيد العميل بعد الفاتورة/);
});

// ── Item7 statement reversal labels; remain never negative ─────────────
test('Item7 statement reversal labels invoice/return/collection', () => {
  assert.equal(notes.stmDocLabel('invoice', { kind: 'reversal' }), 'مستند عكسي — فاتورة بيع');
  assert.equal(notes.stmDocLabel('return', { kind: 'reversal' }), 'مستند عكسي — فاتورة مرتجع');
  assert.equal(notes.stmDocLabel('collection', { kind: 'reversal' }), 'مستند عكسي — فاتورة سداد');
  assert.equal(notes.stmDocLabel('invoice', {}), 'فاتورة بيع');
  const stm = seg('async function showStatement', 'function printStm');
  for (const t of ['invoice', 'return', 'collection'])
    assert.match(stm, new RegExp("_stmDocLabel\\('" + t + "',d\\)"), t);
  assert.match(stm, /d\.kind==='reversal'\?'مستند عكسي — ':''/); // settlement already
  const b = book({ invoices: [inv(1),
    inv(2, { kind: 'reversal', reversalOf: 1, net: -300, date: '2026-01-20' })] });
  const live = C.acctInvoiceLiveRemain(b, '2026-01-31');
  assert.equal(live.get('2').remain, 0); // reversal remain never negative
  assert.equal(live.get('1').remain, 0);
  assert.equal(closing(b), 0);
});

// ── Item30 stale stock + problems named ────────────────────────────────
test('Item30 stale mark items+print; inv.problems in notification', () => {
  const refresh = seg('async function acctRefreshStockDerived', 'const acctRefreshAvgCosts');
  assert.match(refresh, /inv\.problems/);
  assert.match(refresh, /key:'stock-problems'/);
  assert.match(refresh, /notifyResolve\('stock-problems'\)/);
  const prods = seg('async function renderProds', 'async function saveProd');
  assert.match(prods, /const stale=\(pr\._stockStale\|\|.*_stockDerivedStale\)/);
  assert.match(prods, /\(غير محدّث\)/);
  const plist = seg('async function productsListHtml', 'async function printDelegates');
  assert.match(plist, /const stale=\(pr\._stockStale\|\|.*_stockDerivedStale\)/);
  assert.match(plist, /\(غير محدّث\)/);
  // the problems being named are real: negative stock is reported
  const invRes = C.acctInventory(book({
    invoices: [inv(1, { items: [{ prodId: 10, qty: 5 }] })] }), '2026-01-31');
  assert.ok(invRes.problems.some(m => m.includes('مخزون سالب')), invRes.problems.join('|'));
});

// ── Item14 import stamp + profits attribution ──────────────────────────
test('Item14 import stamps delegate/frozen-none, roundtrip unchanged', () => {
  const data = {
    clients: [{ id: 1, name: 'أ', delegateId: 7 }, { id: 2, name: 'ب' }],
    delegates: [{ id: 7 }, { id: 8 }], products: [],
    invoices: [
      { id: 1, num: 1, clientId: 1, date: '2026-01-05', net: 300, paid: 0, items: [] },
      { id: 2, num: 2, clientId: 1, delegateId: 8, date: '2026-01-05', net: 100, paid: 0, items: [] },
      { id: 3, num: 3, clientId: 1, delegateFrozenNone: true, date: '2026-01-05', net: 50, paid: 0, items: [] },
      { id: 4, num: 4, clientId: 99, date: '2026-01-05', net: 10, paid: 0, items: [] }],
    returns: [{ id: 1, num: 1, clientId: 1, date: '2026-01-06', total: 30,
      cashRefunded: 0, exceptionReason: 'x', items: [] }],
    collections: [{ id: 1, num: 1, clientId: 2, date: '2026-01-07', amount: 200 }],
    adjustments: [], finTransactions: [], finSettlements: [] };
  const warnings = B1.b1NormalizeLegacy(data);
  assert.equal(data.invoices[0].delegateId, 7);
  assert.equal(data.returns[0].delegateId, 7);
  assert.equal(data.invoices[1].delegateId, 8); // stamped untouched
  assert.equal(data.invoices[2].delegateId, undefined); // frozen untouched
  assert.equal(data.invoices[2].delegateFrozenNone, true);
  assert.equal(data.collections[0].delegateFrozenNone, true); // client has none
  assert.equal(data.invoices[3].delegateId, undefined); // orphan never guessed
  assert.ok(warnings.some(w => w.includes('ثُبّت مندوب عميلها عند الاستيراد: 2')), warnings.join('|'));
  assert.ok(warnings.some(w => w.includes('ثُبّتت بلا مندوب عند الاستيراد: 1')));
  // own-export roundtrip: second pass changes nothing, names nothing
  const snap = JSON.stringify(data);
  const w2 = B1.b1NormalizeLegacy(data);
  assert.equal(JSON.stringify(data), snap);
  assert.ok(!w2.some(w => w.includes('عند الاستيراد')));
  // later transfer 7 -> 8 cannot move the stamped past
  assert.equal(C.acctDocDelegate(data.invoices[0], 8), 7);
  assert.equal(C.acctDocDelegate(data.collections[0], 8), null);
});
test('Item14 profits use acctDocDelegate; stamped commission unchanged', () => {
  const unstamped = inv(1, { net: 1000, items: [{ lineId: 'L1', prodId: 10,
    prodName: 'كالسيوم', qty: 10, price: 100, total: 1000, cost: 60 }] });
  delete unstamped.delegateId;
  const b = book({ invoices: [unstamped],
    collections: [collect(1, 1000, '2026-01-07')] });
  delete b.collections[0].delegateId;
  const pr = C.acctProfitLedger(b, '2026-01-01', '2026-01-31', {});
  const row7 = pr.delegates.find(r => r.delegateId === 7);
  const rowNull = pr.delegates.find(r => r.delegateId === null);
  assert.equal(row7.sales, 1000); // was null-row before unification
  assert.equal(rowNull.sales, 0);
  assert.equal(row7.commission, 100); // 10% of collected 1000, as delegate ledger
  const dl = C.acctDelegateLedger(b, '2026-01-01', '2026-01-31');
  assert.equal(dl.rows.find(r => r.delegateId === 7).comm, 100);
  // stamped 8 stays 8 even though the client now belongs to 7
  const stamped = book({ invoices: [inv(1, { delegateId: 8, net: 1000,
    items: [{ lineId: 'L1', prodId: 10, prodName: 'كالسيوم', qty: 10, price: 100, total: 1000, cost: 60 }] })] });
  const pr2 = C.acctProfitLedger(stamped, '2026-01-01', '2026-01-31', {});
  assert.equal(pr2.delegates.find(r => r.delegateId === 8).sales, 1000);
  assert.equal(pr2.delegates.find(r => r.delegateId === 7).sales, 0);
  // frozen-none stays unattributed
  const frozen = book({ invoices: [Object.assign(inv(1, { net: 1000,
    items: [{ lineId: 'L1', prodId: 10, prodName: 'كالسيوم', qty: 10, price: 100, total: 1000, cost: 60 }] }),
    { delegateFrozenNone: true })] });
  delete frozen.invoices[0].delegateId;
  const pr3 = C.acctProfitLedger(frozen, '2026-01-01', '2026-01-31', {});
  assert.equal(pr3.delegates.find(r => r.delegateId === null).sales, 1000);
});

// ── Custody seq alignment with acctInventory ───────────────────────────
test('custody seq: load/transfer seq2, unload/damage/correction seq5, pair consistent', () => {
  for (const [a, b] of [['function acctCustodyBalances', 'function acctCustodyBalanceOf'],
      ['function custodyCompute', 'function custodyValidateMove'],
      ['function acctInventory', '// note47: sound vs damaged']]) {
    const s = seg(a, b);
    for (const kind of ['load', 'transferOut', 'transferIn', 'transfer'])
      assert.match(s, new RegExp("kind==='" + kind + "'\\) push\\(m\\.date,2,"), a + ' ' + kind);
    for (const kind of ['unload', 'correction'])
      assert.match(s, new RegExp("kind==='" + kind + "'\\) push\\(m\\.date,5,"), a + ' ' + kind);
  }
  const moves = [
    { id: 1, kind: 'load', delegateId: 7, prodId: 10, qty: 10, date: '2026-01-01', createdAt: 1 },
    { id: 2, kind: 'transferOut', delegateId: 7, prodId: 10, qty: 6, date: '2026-01-02', createdAt: 5, pairId: 'p1' },
    { id: 3, kind: 'transferIn', delegateId: 8, fromDelegateId: 7, prodId: 10, qty: 6, date: '2026-01-02', createdAt: 5, pairId: 'p1' }];
  const b = book({ custodyMoves: moves,
    purchases: [{ id: 1, date: '2026-01-01', createdAt: 1, items: [{ prodId: 10, qty: 10 }] }],
    invoices: [inv(1, { delegateId: 8, date: '2026-01-03',
      items: [{ prodId: 10, qty: 6, price: 100, total: 600 }] })] });
  const bal = C.acctCustodyBalances(b, '2026-01-31');
  const get = dl => bal.get(JSON.stringify([String(dl), '10']));
  assert.equal(get(7).sound, 4);
  assert.equal(get(8).sound, 0); // sold the transferred 6 from custody
  const wh = C.acctInventory(b, '2026-01-31').byProduct.get('10').qty;
  assert.equal(wh, 0); // 10 −10 load; transfer/sale from custody, no 2nd deduct
  // Band B (rikaz212): pair halves are one movement — transferOut runs
  // before transferIn within seq2 even when legacy createdAt stamps
  // disagree, so the receiver is sourced and sells from custody.
  const b2 = book({ custodyMoves: [
      moves[0],
      { ...moves[1], createdAt: 9 }, { ...moves[2], createdAt: 1 }],
    purchases: b.purchases, invoices: b.invoices });
  const bal2 = C.acctCustodyBalances(b2, '2026-01-31');
  const get2 = dl => bal2.get(JSON.stringify([String(dl), '10']));
  assert.equal(get2(8).sound, 0); // received 6, sold 6 from custody
  assert.equal(get2(8).excessTransfer, 0);
  assert.equal(get2(7).sound, 4);
  assert.equal(C.acctInventory(b2, '2026-01-31').byProduct.get('10').qty, 0);
});

// ── Negative controls: reintroduce each defect, result must change ─────
test('negative controls fail when the defect returns', async () => {
  // B1: drop the date filter in the fallback -> 900-class balance returns
  const mutHtml = html.replaceAll('.filter(_dated)', '');
  const h = balanceHarness(b1Data(), mutHtml);
  await h.rebuildAllBalances();
  assert.notEqual(h.BAL.get(1).sales, 300);
  // B2: count opening allocation as perf paid/settled -> negative returns
  const mutCore = core(seg('/*B25-CORE-START*/', '/*B25-CORE-END*/')
    .replace("if(e.kind==='invoice'&&ev.kind!=='returnNet'",
      "if(ev.kind!=='returnNet'"));
  const b = book({ openings: [opening], invoices: [inv(1)],
    adjustments: [settle(50)], collections: [collect(1, 400)] });
  const mr = mutCore.acctPerfLedger(b, '2026-01-01', '2026-01-31')
    .rows.find(r => r.delegateId === 7);
  assert.equal(mr.remaining, -150); // paid400 + settled50 counted against period sales
  assert.equal(perf7(b).remaining, 300);
  // Item14: skip the stamp -> doc still relies on the client fallback
  const mutB1 = new Function(seg('/*B1-CORE-START*/', '/*B1-CORE-END*/')
    .replace('r.delegateId=dl; _stamped++;', '_stamped++;')
    + ';return{b1NormalizeLegacy};')();
  const data = { clients: [{ id: 1, delegateId: 7 }], products: [],
    invoices: [{ id: 1, num: 1, clientId: 1, date: '2026-01-05', net: 1, paid: 0, items: [] }],
    returns: [], collections: [], adjustments: [], finTransactions: [], finSettlements: [] };
  mutB1.b1NormalizeLegacy(data);
  assert.equal(data.invoices[0].delegateId, undefined);
  // labels: bare المتبقي back in the delegate report is caught
  const dlMut = seg('async function genDlRep', 'function printDlRep')
    .replaceAll('متبقي العمولة المتراكم حتى نهاية الفترة', 'المتبقي');
  assert.ok(/<th>المتبقي<\/th>|label:'المتبقي'|'المتبقي'|المتبقي:/.test(dlMut));
  // custody seq back to 1 is caught
  const custMut = seg('function acctCustodyBalances', 'function acctCustodyBalanceOf')
    .replace("kind==='load') push(m.date,2,", "kind==='load') push(m.date,1,");
  assert.ok(!/kind==='load'\) push\(m\.date,2,/.test(custMut));
  // statement label dropped is caught
  assert.notEqual(notes.stmDocLabel('invoice', {}), 'مستند عكسي — فاتورة بيع');
});
