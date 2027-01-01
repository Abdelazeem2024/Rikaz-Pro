// rikaz211 FINAL held closure (1.3.48, NO version/package/upload/build).
// وكيل اليقين العدائي المستقل: attacks B1-B11 + items 7/14/28/29/30 with
// edge cases the implementing bands (207-210) did not use: today/tomorrow
// boundaries, designated paid-on-invoice, collector != seller, invalid
// delegate stamps, duplicate invoice lines, debt follow-up hijack, pair-leg
// orphan, gate boundaries, export/import twice. Breaks found here were
// root-fixed held (211 comments in index.html); negative controls at the
// end reintroduce each 211 defect into extracted source and must change
// the result. RIKAZ211_INDEX=<mutated copy> must FAIL this file.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(process.env.RIKAZ211_INDEX
  || path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const rs = fs.readFileSync(path.join(root, 'src-tauri', 'src', 'main.rs'), 'utf8');
const seg = (a, b) => { const i = html.indexOf(a); assert.ok(i >= 0, a);
  const j = html.indexOf(b, i); assert.ok(j > i, b); return html.slice(i, j); };
function fnSrc(name) {
  let st = html.indexOf('async function ' + name + '(');
  if (st < 0) st = html.indexOf('function ' + name + '(');
  assert.ok(st >= 0, name);
  let i = html.indexOf('{', st), d = 0, inS = null, esc = false;
  for (; i < html.length; i++) { const ch = html[i];
    if (inS) { if (esc) esc = false; else if (ch === '\\') esc = true;
      else if (ch === inS) inS = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inS = ch; continue; }
    if (ch === '{') d++; else if (ch === '}' && --d === 0) return html.slice(st, i + 1); }
  throw new Error(name);
}
const H = new Function(['isoDate', 'numStrict', 'n2', 'retNet', 'retCash', 'adjNet',
  'localDayStr'].map(fnSrc).join('\n')
  + ';return{isoDate,numStrict,n2,retNet,retCash,adjNet,localDayStr};')();
const { n2, isoDate, retNet, retCash, adjNet } = H;
const C = new Function('n2', 'isoDate', 'retNet', 'retCash', 'adjNet', 'acctToday',
  seg('/*B25-CORE-START*/', '/*B25-CORE-END*/')
  + ';return{acctClientLedger,acctPerfLedger,acctProfitLedger,acctInventory,'
  + 'acctCustodyBalances,acctInvoiceLiveRemain,acctDocDelegate,acctSameId,acctKey,acctId};')
  (n2, isoDate, retNet, retCash, adjNet, () => '2026-01-31');
const B1 = new Function(seg('/*B1-CORE-START*/', '/*B1-CORE-END*/')
  + ';return{b1NormalizeLegacy,b1ValidateBackup,b1ImportMemoryGate,B1_STORES};')();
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
const perf = (b, dl = 7) =>
  C.acctPerfLedger(b, '2026-01-01', '2026-01-31').rows.find(r => r.delegateId === dl);
const closing = b => C.acctClientLedger(b, { to: '2026-01-31' })
  .rows.find(r => r.clientId === 1).closing;
const opening = { id: 1, clientId: 1, openingType: 'client', amount: 1000, date: '2026-01-01' };

// ── B1 boundaries: today in, tomorrow/Arabic-future/unreadable out ─────
test('B1 attack: today counted, tomorrow + Arabic future + 30-Feb excluded, named', () => {
  const b = book({ invoices: [
    inv(1, { date: '2026-01-31', net: 100 }),
    inv(2, { date: '2026-02-01', net: 200 }),
    inv(3, { date: '٢٠٢٦-٠٢-٠٢', net: 400 }),
    inv(4, { date: '2026-02-30', net: 800 }),
    inv(5, { date: '31-01-2026', net: 50 })] });
  assert.equal(closing(b), 150); // 100 today + 50 DD-MM today; never 1550
  const notes = new Function('isoDate', 'acctSameId',
    fnSrc('unreadableDatesNote') + fnSrc('excludedDateDocsNote')
    + ';return{unreadableDatesNote,excludedDateDocsNote};')(isoDate, C.acctSameId);
  const note = notes.excludedDateDocsNote(b, 1);
  assert.match(note, /فاتورة 4/); // unreadable named on the statement
  assert.equal(notes.unreadableDatesNote([]), '');
});

// ── B2 attacks: designated paid, collector!=seller, cash refund ────────
test('B2 attack: paid-on-invoice designated; collection FIFO; routes foot', () => {
  // paid 300 ON the invoice settles that invoice even with opening 1000
  let r = perf(book({ openings: [opening], invoices: [inv(1, { paid: 300 })] }));
  assert.deepEqual([r.paid, r.remaining], [300, 0]);
  assert.equal(closing(book({ openings: [opening], invoices: [inv(1, { paid: 300 })] })), 1000);
  // paid 100 on invoice + unallocated collection 200: collection FIFO to
  // opening first, so perf paid stays 100, remaining 200 (not 0)
  r = perf(book({ openings: [opening], invoices: [inv(1, { paid: 100 })],
    collections: [{ id: 1, clientId: 1, delegateId: 7, amount: 200, date: '2026-01-07' }] }));
  assert.deepEqual([r.paid, r.remaining], [100, 200]);
  // collected by delegate 8: perf follows the SALE (7), commission the collector
  const b = book({ invoices: [inv(1)],
    collections: [{ id: 1, clientId: 1, delegateId: 8, amount: 300, date: '2026-01-07' }] });
  assert.deepEqual([perf(b, 7).paid, perf(b, 7).remaining], [300, 0]);
  assert.deepEqual([perf(b, 8).sales, perf(b, 8).paid], [0, 0]);
  // cash-refunded return: netSales 200, paid 200, remaining 0 — foots
  r = perf(book({ invoices: [inv(1, { paid: 300 })],
    returns: [{ id: 1, clientId: 1, delegateId: 7, invoiceId: 1, total: 100,
      cashRefunded: 100, date: '2026-01-07', items: [] }] }));
  assert.deepEqual([r.netSales, r.paid, r.remaining], [200, 200, 0]);
  // settlement by another delegate still settles the period sale, named
  r = perf(book({ invoices: [inv(1)],
    adjustments: [{ id: 1, clientId: 1, delegateId: 8, kind: 'deduct', amount: 50, date: '2026-01-06' }] }));
  assert.deepEqual([r.settled, r.remaining], [50, 250]);
  // routes foot to the row, piastre-exact
  const b2 = book({ openings: [opening], invoices: [inv(1)],
    adjustments: [{ id: 1, clientId: 1, delegateId: 7, kind: 'deduct', amount: 50, date: '2026-01-06' }],
    collections: [{ id: 1, clientId: 1, delegateId: 7, amount: 1300, date: '2026-01-07' }] });
  const row = perf(b2);
  for (const k of ['sales', 'paid', 'settled', 'remaining'])
    assert.equal(row.routes.reduce((s, x) => n2(s + x[k]), 0), row[k], k);
});

// ── B3/B11: liquidation closing is closing, not sales-paid ─────────────
test('B3/B11 attack: closing label carries opening; no bare المتبقي anywhere', () => {
  const b = book({ openings: [opening], invoices: [inv(1)] });
  assert.equal(closing(b), 1300); // sales-paid would be 300 under a closing label
  const liq = seg('async function genClientSettleRep', 'function printClientSettleRep');
  assert.match(liq, /fmt\(r\.closing\)/);
  assert.ok(!/<th>المتبقي<\/th>|label:'المتبقي'|'المتبقي'|المتبقي:|>المتبقي</.test(html));
});

// ── B4 attack: debt follow-up not hijacked by bare-clients list ────────
test('B4 attack: «طب والعملاء كلهم؟» after debt = total; bare list still lists', () => {
  const A = new Function(seg('/*B8-CORE-START*/', '/*B8-CORE-END*/')
    + ';return{asstAnswer,asstAnswerCtx};')();
  const data = { today: '2027-01-01', todaySales: 100, todayInvoices: 1,
    yesterdaySales: 50, yesterdayInvoices: 1, expensesToday: 5, expensesTotal: 500,
    totalDebt: 1450.50, topDebtor: { name: 'أحمد', remain: 1250.50 },
    periods: {}, delegatePeriods: {}, delegateSales: [], invoices: [],
    returnsRows: [], collectionsRows: [], expensesRows: [],
    clients: [{ id: 1, name: 'أحمد', phone: '0100', route: '', remain: 1250.50 },
              { id: 2, name: 'محمد', phone: '', route: '', remain: 200 }],
    products: [{ name: 'كالسيوم', price: 100, stockDerived: 24, minStock: 5 }],
    delegates: [{ id: 7, name: 'سامي' }] };
  let r = A.asstAnswerCtx('مديونية أحمد كام؟', data, {});
  assert.match(r.text, /1,250\.50/);
  r = A.asstAnswerCtx('طب والعملاء كلهم؟', data, r.ctx);
  assert.match(r.text, /إجمالي مديونيات العملاء.*1,450\.50/, r.text);
  // without debt context the bare entry still lists clients
  assert.match(A.asstAnswer('العملاء كلهم', data), /العملاء \(2 عميل\)/);
  // profits synonyms refused exactly, never a price
  for (const q of ['ربح النهارده', 'تكلفة الكالسيوم', 'سعر شراء الكالسيوم',
      'اشترينا الكالسيوم بكام', 'هامش ربح الكالسيوم'])
    assert.equal(A.asstAnswer(q, data), 'غير مصرح لي أن أتكلم فيها', q);
});

// ── B5 attack: stock-refresh failure + unknown page reported ───────────
test('B5 attack: refresh failure named, unknown page not ok', async () => {
  const mk = (pageId, stockFn, acts) => new Function('document', '_asstPage',
    'acctRefreshStockDerived', 'pageRenderActs',
    fnSrc('currentPageName') + fnSrc('refreshCurrentPageAfterRestore')
    + ';return{refreshCurrentPageAfterRestore};')(
    { querySelector: () => pageId ? { id: pageId } : null }, 'settings',
    stockFn, () => acts);
  let r = await mk('page-dashboard', async () => { throw new Error('stock boom'); },
    { dashboard: async () => {} }).refreshCurrentPageAfterRestore();
  assert.equal(r.ok, false); assert.match(r.error, /stock boom/);
  r = await mk('page-nope', async () => {}, {}).refreshCurrentPageAfterRestore();
  assert.equal(r.ok, false);
  r = await mk(null, async () => {}, { settings: async () => {} })
    .refreshCurrentPageAfterRestore();
  assert.deepEqual(r, { ok: true, page: 'settings' }); // fallback page renders
});

// ── B6 attack: pair leg orphan + duplicate-id restore refusal ──────────
test('B6 attack: custody pair leg revalidated; kinds mirror complete', () => {
  const restore = seg('async function _trashRestoreDoc', 'async function trashRestoreInvoice');
  assert.match(restore, /صنف الطرف الآخر من التحويل مش موجود/);
  assert.match(restore, /مندوب الطرف الآخر من التحويل مش موجود/);
  assert.match(restore, /في .* بنفس المعرّف قائم — لا استرجاع فوقه/);
  // every trash kind exists in both mirrors (JS registry + B1 validator)
  const kinds = [...seg('const _TRASH_KINDS', 'function _trashDocOf')
    .matchAll(/(?:^|[{,]\s*)(\w+):\{store:/gm)].map(m => m[1]);
  assert.equal(kinds.length, 13, kinds.join(','));
  for (const k of kinds) assert.ok(html.includes("'" + k + "'"), k);
});

// ── B7 attack: duplicate lines, ref/payMethod, masked cost, >50 ────────
test('B7 attack: duplicate lines in order; cost masked; export/import twice', () => {
  const E = new Function('acctSameId', 'n2', 'fmt',
    fnSrc('invEditChanges') + fnSrc('invEditLogText')
    + ';return{invEditChanges,invEditLogText};')
    (C.acctSameId, n2, v => Number(v || 0).toFixed(2));
  const oldInv = { clientId: 1, delegateId: 7, date: '2026-01-01', net: 500, paid: 0,
    refNum: 'A', payMethod: 'cash',
    items: [{ prodId: 10, prodName: 'x', qty: 2, price: 100, cost: 60 },
            { prodId: 10, prodName: 'x', qty: 3, price: 100, cost: 60 }] };
  const newInv = { ...oldInv, net: 700, refNum: 'B', payMethod: 'bank',
    items: [{ prodId: 10, prodName: 'x', qty: 2, price: 100, cost: 60 },
            { prodId: 10, prodName: 'x', qty: 5, price: 100, cost: 90 }] };
  const ch = E.invEditChanges(oldInv, newInv, '', '');
  assert.deepEqual(ch.map(c => c.field),
    ['بند: x', 'تكلفة بند: x', 'صافي الفاتورة', 'رقم الفاتورة اليدوي', 'طريقة الدفع']);
  assert.equal(ch[0].before, 'كمية 3 × سعر 100.00');
  assert.equal(ch[0].after, 'كمية 5 × سعر 100.00');
  assert.ok(!JSON.stringify(ch).includes('90'), 'cost value never in the log');
  // >50 changes: capped WITH a named remainder, never silently dropped
  const many = { ...oldInv, items: Array.from({ length: 60 }, (_, i) =>
    ({ lineId: 'L' + i, prodId: 10, prodName: 'x' + i, qty: 1, price: 100 })) };
  const many2 = { ...many, items: many.items.map(it => ({ ...it, qty: 2 })) };
  const ch2 = E.invEditChanges(many, many2, '', '');
  assert.equal(ch2.length, 50);
  assert.match(ch2[49].after, /تغيير إضافي/);
  // literal export/import twice: editLog identical, validator clean
  const data = { app: 'Rikaz Pro', version: 13, settings: {}, extraStores: {},
    clients: [{ id: 1, name: 'محمد' }], delegates: [{ id: 7, name: 'سامي' }],
    products: [{ id: 10, name: 'كالسيوم' }],
    invoices: [{ ...newInv, id: 1, num: 1, editLog: [{ at: '2026-01-02T10:00:00.000Z', changes: ch }] }] };
  for (const st of B1.B1_STORES) if (!data[st]) data[st] = [];
  const twice = JSON.parse(JSON.stringify(JSON.parse(JSON.stringify(data))));
  assert.deepEqual(twice.invoices[0].editLog, data.invoices[0].editLog);
  assert.deepEqual(B1.b1ValidateBackup(twice, { encrypted: false })
    .errors.filter(e => /سجل تعديل/.test(e)), []);
});

// ── B8 attack: toggle flip mid-session, second invoice opens ───────────
test('B8 attack: OFF->ON->OFF honoured per invoice, once each', async () => {
  const opened = [];
  const settings = { waAfterSave: false };
  const fns = new Function('C', 'waShareInvoiceById', 'showToast',
    'const _waAfterSaveOpened=new Set();' + fnSrc('waAfterSaveMaybe')
    + ';return{waAfterSaveMaybe};')({ settings },
    async id => { opened.push(id); }, () => {});
  assert.equal(await fns.waAfterSaveMaybe(1, true), false);
  settings.waAfterSave = true;
  assert.equal(await fns.waAfterSaveMaybe(2, true), true);
  assert.equal(await fns.waAfterSaveMaybe(2, true), false); // rapid repeat
  assert.equal(await fns.waAfterSaveMaybe(3, true), true);  // next invoice
  settings.waAfterSave = false;
  assert.equal(await fns.waAfterSaveMaybe(4, true), false);
  assert.deepEqual(opened, [2, 3]);
});

// ── B9 attack: gate boundaries + import-without-section ────────────────
test('B9 attack: 75% boundary, warn band, fallback RAM, partial file refused', () => {
  const gate = B1.b1ImportMemoryGate;
  assert.equal(gate(53 * 1024 * 1024, 4).reject, false); // owner 50k file
  assert.equal(gate(53 * 1024 * 1024, 4).msg, '');
  const warn = gate(150 * 1024 * 1024, 4); // est ~2.3GB: warn, may continue
  assert.equal(warn.reject, false); assert.match(warn.msg, /هل تريد المتابعة/);
  const rej = gate(512 * 1024 * 1024, 4);
  assert.equal(rej.reject, true); assert.match(rej.msg, /رُفض قبل قراءته/);
  // estimate exactly at 75% of 4GB is not refused; one byte over is
  const ram = 4 * 1024 * 1024 * 1024;
  const atCap = Math.floor((ram * 0.75 - 256 * 1024 * 1024) / 14);
  assert.equal(gate(atCap, 4).reject, false);
  assert.equal(gate(atCap + 1024 * 1024, 4).reject, true);
  // complete-format file missing a section: refused by name, zero writes;
  // explicit empty section is a different, named thing (never silent wipe)
  const partial = { app: 'Rikaz Pro', version: 13, settings: {}, extraStores: {},
    clients: [], delegates: [], products: [], invoices: [] };
  const errs = B1.b1ValidateBackup(partial, { encrypted: false }).errors;
  assert.ok(errs.some(e => /ناقص/.test(e)), errs.join('|'));
  // staged order pinned: stage+free -> pre-import backup -> one commit
  const imp = seg('async function importText(', 'async function abDefaultDir');
  const iStage = imp.indexOf('idbStageBegin()');
  const iBackup = imp.indexOf('writePreImportBackup()');
  const iCommit = imp.indexOf('idbStageCommit(_stageToken');
  assert.ok(iStage > 0 && iBackup > iStage && iCommit > iBackup,
    'stage -> backup -> commit');
  assert.match(imp, /idbStageAbort\(_stageToken\)/);
});

// ── B10 attack: correction-negative, single transfer, damaged sourced ──
test('B10 attack: no-source correction, transfer leg, damaged in custody', () => {
  const wh = b => { const r = [...C.acctInventory(b, '2026-01-31').byProduct.values()]
    .find(x => String(x.prodId) === '10'); return r ? r.qty : 0; };
  const purch = [{ id: 'p1', date: '2026-01-01', createdAt: 1, items: [{ prodId: 10, qty: 10 }] }];
  // correction -5 creates NO custody source: sale 3 + sound return 1 = wh 8
  let b = book({ purchases: purch,
    custodyMoves: [{ id: 'm1', kind: 'correction', delegateId: 7, prodId: 10, qty: -5, date: '2026-01-02', createdAt: 2 }],
    invoices: [inv(1, { date: '2026-01-03', items: [{ prodId: 10, qty: 3 }] })],
    returns: [{ id: 'r1', clientId: 1, delegateId: 7, date: '2026-01-04', createdAt: 3,
      items: [{ prodId: 10, qty: 1, condition: 'ok' }] }] });
  assert.equal(wh(b), 8);
  // single-leg transfer 7->8 sources the RECEIVER: his sale leaves wh at 5
  b = book({ purchases: purch,
    custodyMoves: [
      { id: 'm1', kind: 'load', delegateId: 7, prodId: 10, qty: 5, date: '2026-01-02', createdAt: 2 },
      { id: 'm2', kind: 'transfer', delegateId: 7, toDelegateId: 8, prodId: 10, qty: 5, date: '2026-01-03', createdAt: 3 }],
    invoices: [inv(1, { delegateId: 8, date: '2026-01-04', items: [{ prodId: 10, qty: 5 }] })] });
  assert.equal(wh(b), 5);
  // damaged return with source: custody damaged 2, warehouse untouched at 5
  b = book({ purchases: purch,
    custodyMoves: [{ id: 'm1', kind: 'load', delegateId: 7, prodId: 10, qty: 5, date: '2026-01-02', createdAt: 2 }],
    returns: [{ id: 'r1', clientId: 1, delegateId: 7, date: '2026-01-03', createdAt: 3,
      items: [{ prodId: 10, qty: 2, condition: 'damaged' }] }] });
  assert.equal(wh(b), 5);
  const cust = [...C.acctCustodyBalances(b, '2026-01-31').values()][0];
  assert.deepEqual([cust.sound, cust.damaged], [5, 2]);
  // Rust mirror still sources only from real custody (4 insert sites)
  const stock = rs.slice(rs.indexOf('fn kv_stock_events_conn'), rs.indexOf('fn fmt_js_num'));
  assert.equal((stock.match(/cust_src\.insert\(/g) || []).length, 4);
});

// ── Item7 attack: reversal of return/collection, remain never negative ─
test('Item7 attack: reversal labels + live remain clamped, closing exact', () => {
  const notes = new Function('isoDate', 'acctSameId', fnSrc('stmDocLabel')
    + ';return{stmDocLabel};')(isoDate, C.acctSameId);
  assert.equal(notes.stmDocLabel('return', { kind: 'reversal' }), 'مستند عكسي — فاتورة مرتجع');
  assert.equal(notes.stmDocLabel('collection', { kind: 'reversal' }), 'مستند عكسي — فاتورة سداد');
  const b = book({ invoices: [inv(1),
    inv(2, { kind: 'reversal', reversalOf: 1, net: -300, date: '2026-01-20', items: [] })],
    collections: [{ id: 1, clientId: 1, delegateId: 7, amount: 300, date: '2026-01-06' },
      { id: 2, clientId: 1, delegateId: 7, amount: -300, kind: 'reversal',
        reversalOf: 1, date: '2026-01-21' }] });
  const live = C.acctInvoiceLiveRemain(b, '2026-01-31');
  assert.equal(live.get('2').remain, 0);
  assert.equal(closing(b), 0); // 300-300 invoice, 300-300 collection
});

// ── Item14 attack: invalid stamps, adjustments, roundtrip twice ────────
test('Item14 attack: invalid delegateId stamped; adjustment stamped; twice stable', () => {
  for (const dv of [0, -1, 7.5]) {
    const data = { clients: [{ id: 1, delegateId: 7 }], delegates: [{ id: 7 }],
      products: [], invoices: [{ id: 1, num: 1, clientId: 1, delegateId: dv,
        date: '2026-01-05', net: 100, paid: 0, items: [] }],
      returns: [], collections: [], adjustments: [], finTransactions: [], finSettlements: [] };
    B1.b1NormalizeLegacy(data);
    assert.equal(data.invoices[0].delegateId, 7, 'dv=' + dv);
  }
  const data = { clients: [{ id: 1, delegateId: 7 }, { id: 2 }],
    delegates: [{ id: 7 }], products: [], invoices: [], returns: [], collections: [],
    adjustments: [
      { id: 1, num: 1, clientId: 1, kind: 'deduct', amount: 50, date: '2026-01-06' },
      { id: 2, num: 2, clientId: 2, kind: 'deduct', amount: 20, date: '2026-01-06' },
      { id: 3, num: 3, clientId: null, category: 'otherIncome', amount: 10, date: '2026-01-06' }],
    finTransactions: [], finSettlements: [] };
  B1.b1NormalizeLegacy(data);
  assert.equal(data.adjustments[0].delegateId, 7);
  assert.equal(data.adjustments[1].delegateFrozenNone, true);
  assert.equal(data.adjustments[2].delegateId, undefined); // no client: never guessed
  const snap = JSON.stringify(data);
  const w2 = B1.b1NormalizeLegacy(JSON.parse(snap));
  assert.ok(!w2.some(w => w.includes('عند الاستيراد')), 'second import names nothing');
  // frozen + stamped both present: stamp wins on the ONE attribution
  assert.equal(C.acctDocDelegate({ delegateId: 8, delegateFrozenNone: true }, 7), 8);
  // valid-but-absent delegate preserved (history), never rewritten to client
  const orphan = { clients: [{ id: 1, delegateId: 7 }], products: [],
    invoices: [{ id: 1, clientId: 1, delegateId: 99, date: '2026-01-05', net: 1, paid: 0, items: [] }],
    returns: [], collections: [], adjustments: [], finTransactions: [], finSettlements: [] };
  B1.b1NormalizeLegacy(orphan);
  assert.equal(orphan.invoices[0].delegateId, 99);
});

// ── Item28 attack: window judgement shapes (Rust unit is the proof) ────
test('Item28 attack: refusal bounded to window, per named store', () => {
  const dash = rs.slice(rs.indexOf('fn kv_dashboard_conn'), rs.indexOf('fn kv_dashboard(state'));
  assert.match(dash, /GROUP BY store, doc_date/);
  assert.match(dash, /raw_in_window/); assert.match(dash, /norm_in_window/);
  assert.ok(!dash.includes("doc_date GLOB '*[^0-9-]*'"), 'unbounded branch gone');
  assert.match(rs, /fn dashboard_odd_date_refusal_bounded_to_window/);
  assert.match(rs, /fn balance_totals_exclude_future_and_unreadable_dates/);
  assert.match(rs, /fn stock_custody_source_rule_matches_acct_inventory/);
  // ci-preflight root fixes held: Debug derive + no production unwrap()
  assert.match(rs, /#\[derive\(Debug, serde::Serialize\)\]\s*\nstruct EmailSendResult/);
  assert.ok(!rs.slice(0, rs.indexOf('#[cfg(test)]')).includes('.unwrap()'),
    'no unwrap() in production Rust');
});

// ── Item29 attack: needed stores = full book numbers, all doc kinds ────
test('Item29 attack: profits numbers identical needed-only vs full; missing throws', async () => {
  const full = book({ openings: [opening], invoices: [inv(1, { paid: 100 })],
    returns: [{ id: 1, clientId: 1, delegateId: 7, invoiceId: 1, total: 100,
      cashRefunded: 0, date: '2026-01-07',
      items: [{ prodId: 10, prodName: 'كالسيوم', qty: 1, price: 100, total: 100, cost: 60 }] }],
    collections: [{ id: 1, clientId: 1, delegateId: 7, amount: 200, date: '2026-01-08' }],
    adjustments: [{ id: 1, clientId: 1, delegateId: 7, kind: 'deduct', amount: 50, date: '2026-01-09' }],
    expenses: [{ id: 1, date: '2026-01-10', amount: 30, itemName: 'نقل' }],
    commissionPayments: [{ id: 1, delegateId: 7, amount: 10, date: '2026-01-11' }],
    purchases: [{ id: 1, date: '2026-01-02', items: [{ prodId: 10, qty: 99 }] }],
    custodyMoves: [{ id: 1, kind: 'load', delegateId: 7, prodId: 10, qty: 5, date: '2026-01-02' }] });
  const storesSrc = /const PROFITS_STORES=\[[^\]]*\];/.exec(html)[0];
  const mk = failStore => new Function('_bookCache', 'C', 'idbAll', 'acctBookNorm',
    '_bookCacheDrop', storesSrc + 'const PROFITS_RELEASE_DOCS=20000;'
    + fnSrc('profitsLoadBook') + ';return{PROFITS_STORES,profitsLoadBook};')(
    null, { clients: full.clients, products: full.products,
      delegates: full.delegates, settings: {} },
    async st => { if (st === failStore) throw new Error('db gone');
      return full[st] || []; },
    b => b, () => {});
  const needed = await mk(null).profitsLoadBook();
  assert.equal(needed.purchases, undefined);
  assert.equal(needed.custodyMoves, undefined);
  const a = C.acctProfitLedger(full, '2026-01-01', '2026-01-31', {});
  const b2 = C.acctProfitLedger(needed, '2026-01-01', '2026-01-31', {});
  assert.deepEqual(
    [b2.sales, b2.gross, b2.net, b2.commission, b2.expenses],
    [a.sales, a.gross, a.net, a.commission, a.expenses]);
  await assert.rejects(() => mk('expenses').profitsLoadBook(),
    /تعذّر قراءة مخزن expenses/);
});

// ── Item30 attack: problems named, stale marked, resolve on success ────
test('Item30 attack: negative stock problem named; stale mark both surfaces', () => {
  const res = C.acctInventory(book({
    invoices: [inv(1, { items: [{ prodId: 10, qty: 5 }] })] }), '2026-01-31');
  assert.ok(res.problems.some(m => m.includes('مخزون سالب')), res.problems.join('|'));
  const refresh = seg('async function acctRefreshStockDerived', 'const acctRefreshAvgCosts');
  assert.match(refresh, /key:'stock-problems'/);
  assert.match(refresh, /notifyResolve\('stock-problems'\)/);
  assert.match(refresh, /_stockStale/);
  for (const [a, b] of [['async function renderProds', 'async function saveProd'],
      ['async function productsListHtml', 'async function printDelegates']]) {
    const s = seg(a, b);
    assert.match(s, /غير محدّث/, a);
  }
});

// ── Negative controls: each 211 defect reintroduced must change result ─
test('negative controls: 211 defects return -> results change', () => {
  // B4: debt-context guard removed -> follow-up hijacked by the list again
  const mut = seg('/*B8-CORE-START*/', '/*B8-CORE-END*/')
    .replace("&&ctx.topic!=='debt'", '');
  assert.ok(!mut.includes("ctx.topic!=='debt'"), 'mutation applied');
  const A = new Function(mut + ';return{asstAnswerCtx};')();
  const data = { today: '2027-01-01', totalDebt: 1450.50,
    topDebtor: { name: 'أحمد', remain: 1250.50 }, periods: {}, invoices: [],
    clients: [{ id: 1, name: 'أحمد', remain: 1250.50 },
              { id: 2, name: 'محمد', remain: 200 }],
    products: [], delegates: [] };
  let r = A.asstAnswerCtx('مديونية أحمد كام؟', data, {});
  r = A.asstAnswerCtx('طب والعملاء كلهم؟', data, r.ctx);
  assert.ok(!r.text.includes('1,450.50'), 'mutant loses the total: ' + r.text);
  // Item14: invalid-stamp guard removed -> delegateId 0 survives
  const mutB1 = new Function(seg('/*B1-CORE-START*/', '/*B1-CORE-END*/')
    .replace('&&b1IdOk(r.delegateId)) continue;', ') continue;')
    + ';return{b1NormalizeLegacy};')();
  const d2 = { clients: [{ id: 1, delegateId: 7 }], products: [],
    invoices: [{ id: 1, clientId: 1, delegateId: 0, date: '2026-01-05', net: 1, paid: 0, items: [] }],
    returns: [], collections: [], adjustments: [], finTransactions: [], finSettlements: [] };
  mutB1.b1NormalizeLegacy(d2);
  assert.equal(d2.invoices[0].delegateId, 0, 'mutant keeps invalid stamp');
  // B7: queue matching reverted to Map -> duplicate-line change hidden
  const mutE = new Function('acctSameId', 'n2', 'fmt',
    fnSrc('invEditChanges').replace('const q=queues.get(lineKey(it));',
      'const q=queues.get(lineKey(it)); if(q&&q.length>1)q.splice(0,q.length-1);')
    + ';return invEditChanges;')(C.acctSameId, n2, v => Number(v || 0).toFixed(2));
  const ch = mutE({ clientId: 1, delegateId: 7, date: '2026-01-01', net: 500, paid: 0,
      items: [{ prodId: 10, prodName: 'x', qty: 2, price: 100 },
              { prodId: 10, prodName: 'x', qty: 3, price: 100 }] },
    { clientId: 1, delegateId: 7, date: '2026-01-01', net: 500, paid: 0,
      items: [{ prodId: 10, prodName: 'x', qty: 9, price: 100 },
              { prodId: 10, prodName: 'x', qty: 3, price: 100 }] }, '', '');
  assert.ok(!ch.some(c => c.before === 'كمية 2 × سعر 100.00'),
    'mutant misattributes the duplicate line');
});
