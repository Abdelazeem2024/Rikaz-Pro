// rikaz213 (held 1.3.48, NO version): C/D residues + A quick win.
// قاعدة اليقين أو التأكد + وكيل اليقين: shipped JS extracted and run with
// worked numbers; every fix has an in-test negative control (reintroducing
// the defect must change the result). RIKAZ213_INDEX=<mutant> must FAIL.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(process.env.RIKAZ213_INDEX
  || path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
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
    if (ch === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (ch === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 1; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inS = ch; continue; }
    if (ch === '{') d++; else if (ch === '}' && --d === 0) return src.slice(st, i + 1); }
  throw new Error(name);
}
const H = new Function(['isoDate', 'numStrict', 'n2', 'retNet', 'retCash', 'adjNet',
  'localDayStr', 'esc'].map(n => fnSrc(html, n)).join('\n')
  + ';return{isoDate,numStrict,n2,retNet,retCash,adjNet,localDayStr,esc};')();
const { isoDate, n2, retNet, retCash, adjNet, esc } = H;
const fmt = v => n2(v).toFixed(2);
const coreSeg = seg('/*B25-CORE-START*/', '/*B25-CORE-END*/');
const buildCore = src => new Function('n2', 'isoDate', 'retNet', 'retCash', 'adjNet', 'acctToday',
  src + ';return{acctClientLedger,acctPerfLedger,acctInvoiceLiveRemain,acctDocDelegate,'
  + 'acctDelegateLabel,acctReturnAllocations,acctSameId,acctKey,acctId,acctInPeriod,acctDocSort};')
  (n2, isoDate, retNet, retCash, adjNet, () => '2026-01-31');
const C = buildCore(coreSeg);
const book = o => Object.assign({
  clients: [{ id: 1, name: 'عميل', delegateId: 7, route: 'خط أ' }],
  delegates: [{ id: 7, name: 'سامي', commRate: 10 }, { id: 8, name: 'كريم', commRate: 10 }],
  products: [], invoices: [], returns: [], collections: [], adjustments: [],
  openings: [], expenses: [], commissionPayments: [], custodyMoves: [],
  purchases: [], purchaseReturns: [] }, o);
const inv = (id, over = {}) => Object.assign({ id, num: id, date: '2026-01-05',
  clientId: 1, delegateId: 7, route: 'خط أ', net: 300, paid: 0, items: [] }, over);

// ── (1) unreadable flag separate from future ─────────────────────────
test('1) unreadable invoice: own flag, excluded, never future/آجل', () => {
  const b = book({ invoices: [
    inv(1, { net: 100 }), inv(2, { date: '2026-02-30', net: 600 }),
    inv(3, { date: '2026-02-01', net: 200 })] });
  const live = C.acctInvoiceLiveRemain(b, '2026-01-31');
  assert.equal(live.get('2').unreadable, true);
  assert.ok(!live.get('2').future, 'unreadable is not future');
  assert.equal(live.get('3').future, true);
  assert.ok(!live.get('3').unreadable);
  const closing = C.acctClientLedger(b, { to: '2026-01-31' }).rows[0].closing;
  assert.equal(closing, 100, '600 unreadable + 200 future excluded');
  // badge surfaces pinned in shipped list/dashboard/CSV code
  assert.ok((html.match(/مستثناة — تاريخ غير مقروء/g) || []).length >= 4);
  // negative control: conflated flag returns
  const mut = buildCore(coreSeg.replace("unreadable:true});", "future:true});"));
  assert.ok(!mut.acctInvoiceLiveRemain(b, '2026-01-31').get('2').unreadable,
    'mutant dresses unreadable as future again');
});

// ── (1) all-clients statement note + WhatsApp lines; (4) mine() ──────
function buildStatement(src, rec) {
  const els = {};
  const mkEl = id => els[id] || (els[id] = { id, value: rec.values[id] || '',
    innerHTML: '', style: {}, textContent: '' });
  const document = { getElementById: mkEl };
  const deps = {
    document, C: rec.C, acctId: C.acctId, acctSameId: C.acctSameId, acctKey: C.acctKey,
    n2, esc, fmt, isoDate, retNet, adjNet,
    acctLoadBook: async () => rec.book,
    acctClientLedger: C.acctClientLedger, acctDocDelegate: C.acctDocDelegate,
    acctReturnAllocations: C.acctReturnAllocations, acctInPeriod: C.acctInPeriod,
    acctDocSort: C.acctDocSort,
    _repPeriod: () => ({ from: '2026-01-01', to: '2026-01-31' }),
    _repVal: id => rec.values[id] || '',
    _rangeRefusal: () => false, _repCols: () => new Set(),
    stmHeadHtml: t => '<h>' + t + '</h>', _clientRowsTable: () => '<table></table>',
    _ledgerCards: () => '', _frozenNamed: () => '', _orphanNamed: () => '',
    dTxt: d => String(d || ''), waPeriodLabel: () => 'يناير',
    waSnapSet: (id, snap) => { rec.snap = snap; },
    excludedDateDocsNote: new Function('isoDate', 'acctSameId',
      fnSrc(html, 'unreadableDatesNote') + fnSrc(html, 'excludedDateDocsNote')
      + ';return excludedDateDocsNote;')(isoDate, C.acctSameId),
    stmBreakdown: new Function('n2', fnSrc(html, 'stmBreakdown') + ';return stmBreakdown;')(n2),
    stmWaLines: new Function('n2', 'stmCountTxt',
      fnSrc(html, 'stmWaLines') + ';return stmWaLines;')(n2, c => c == null ? '' : ' (عدد ' + c + ')'),
    custDisplayName: n => n, remLabel: () => '', showToast: t => rec.toasts.push(t),
    acctSplitExact: (amt, ws) => ws.map(() => 0), acctCondition: () => 'ok', fmtQty: v => String(v),
    stmDocLabel: t => ({ invoice: 'فاتورة بيع', return: 'فاتورة مرتجع', collection: 'سداد' }[t] || ''),
  };
  const names = Object.keys(deps);
  const fn = new Function(...names, src + ';return showStatement;')(...names.map(k => deps[k]));
  return { fn, els };
}
test('1) all-clients statement + WA lines name the unreadable exclusion', async () => {
  const b = book({ invoices: [inv(1, { net: 100 }), inv(2, { date: '2026-02-30', net: 600 })] });
  const rec = { book: b, C: { settings: {}, clients: b.clients, delegates: b.delegates },
    values: { stmType: 'all', stmClId: '', stmDl: '' }, toasts: [] };
  const { fn, els } = buildStatement(fnSrc(html, 'showStatement'), rec);
  await fn();
  assert.match(els.stmContent.innerHTML, /مستندات بتاريخ غير مقروء مستثناة من الرصيد: 1 — فاتورة 2/);
  const noteLine = rec.snap.lines.find(l => l.note);
  assert.ok(noteLine && /فاتورة 2/.test(noteLine.label), 'WA note line present');
  const waText = new Function('waBalanceText',
    fnSrc(html, 'waReportText') + ';return waReportText;')(
    (l, v, f) => l + ': ' + f(v));
  const txt = waText({ title: 'كشف', lines: rec.snap.lines }, fmt);
  assert.match(txt, /مستندات بتاريخ غير مقروء/);
  assert.ok(!/غير مقروء[^\n]*جنيه/.test(txt), 'note carries no invented amount');
  // negative control: note dropped from all-clients
  const mutSrc = fnSrc(html, 'showStatement')
    .replace("const _exclAll=typeof excludedDateDocsNote==='function'?excludedDateDocsNote(book):'';",
      "const _exclAll='';");
  assert.notEqual(mutSrc, fnSrc(html, 'showStatement'));
  const rec2 = { ...rec, snap: null };
  const m = buildStatement(mutSrc, rec2);
  await m.fn();
  assert.ok(!m.els.stmContent.innerHTML.includes('غير مقروء'), 'mutant silent again');
});
test('4) statement mine(): allocation source + frozen-none respected', async () => {
  // client now delegate 8; sale+linked return belong to 7; frozen-none
  // invoice belongs to nobody; delegate-7 statement = 1000-400 = 600.
  const b = book({
    clients: [{ id: 1, name: 'عميل', delegateId: 8, route: 'خط أ' }],
    invoices: [inv(1, { net: 1000, items: [{ prodName: 'صنف أ', qty: 1, price: 1000, total: 1000 }] }),
      inv(2, { delegateId: null, delegateFrozenNone: true, net: 500,
        items: [{ prodName: 'صنف مجمد', qty: 1, price: 500, total: 500 }] })],
    returns: [{ id: 1, num: 1, date: '2026-01-10', clientId: 1, delegateId: 8,
      invoiceId: 1, total: 400, cashRefunded: 0,
      items: [{ prodName: 'صنف أ', qty: 1, price: 400, total: 400, invoiceId: 1 }] }] });
  const rec = { book: b, C: { settings: {}, clients: b.clients, delegates: b.delegates },
    values: { stmType: 'detail', stmClId: '1', stmDl: '7' }, toasts: [] };
  const { fn, els } = buildStatement(fnSrc(html, 'showStatement'), rec);
  await fn();
  assert.match(els.stmContent.innerHTML, /صنف أ/);
  assert.ok(!els.stmContent.innerHTML.includes('صنف مجمد'),
    'frozen-none invoice not pulled to client delegate');
  assert.match(els.stmContent.innerHTML, /600\.00/, 'closing 1000-400');
  // split return: 300 to delegate 7 + 100 to delegate 8; the 7-statement
  // shows the whole return plus the named excluded share, footing 700.
  const bSplit = book({
    clients: [{ id: 1, name: 'عميل', delegateId: 8, route: 'خط أ' }],
    invoices: [inv(1, { net: 1000, items: [{ prodName: 'صنف أ', qty: 1, price: 1000, total: 1000 }] }),
      inv(2, { delegateId: 8, net: 500, items: [{ prodName: 'صنف ب', qty: 1, price: 500, total: 500 }] })],
    returns: [{ id: 1, num: 1, date: '2026-01-10', clientId: 1, delegateId: 8,
      total: 400, cashRefunded: 0,
      items: [{ prodName: 'صنف أ', qty: 1, price: 300, total: 300, invoiceId: 1 },
        { prodName: 'صنف ب', qty: 1, price: 100, total: 100, invoiceId: 2 }] }] });
  const recS = { book: bSplit, C: { settings: {}, clients: bSplit.clients, delegates: bSplit.delegates },
    values: { stmType: 'detail', stmClId: '1', stmDl: '7' }, toasts: [] };
  const sp = buildStatement(fnSrc(html, 'showStatement'), recS);
  await sp.fn();
  assert.match(sp.els.stmContent.innerHTML, /جزء المرتجع المنسوب لمندوب آخر/);
  assert.match(sp.els.stmContent.innerHTML, /700\.00/, '1000 - 300 share');
  // negative control: old mine() (return delegate / frozen fallback)
  const mutSrc = fnSrc(html, 'showStatement')
    .replace('_retShare(r)!==null', 'acctSameId(r.delegateId,stmDid)')
    .replace('acctDocDelegate(r,cl?cl.delegateId:null)', 'r.delegateId||(cl?cl.delegateId:null)');
  assert.notEqual(mutSrc, fnSrc(html, 'showStatement'), 'mutation applied');
  const m = buildStatement(mutSrc, { ...rec, snap: null });
  await m.fn();
  assert.ok(!m.els.stmContent.innerHTML.includes('فاتورة مرتجع'),
    'mutant drops the allocation-source return again');
});

// ── (2) perf: opening-allocated + settlements per delegate, overpay ──
test('2) perf names opening/settlement allocations; overpay clamped', () => {
  const opening = { id: 1, clientId: 1, openingType: 'client', amount: 1000,
    date: '2025-12-01', delegateId: 7 };
  const b = book({ openings: [opening],
    invoices: [inv(1, { net: 500, paid: 0 }), inv(2, { net: 100, paid: 150 })],
    collections: [{ id: 1, date: '2026-01-10', clientId: 1, delegateId: 7, amount: 1200 }],
    adjustments: [{ id: 1, date: '2026-01-11', clientId: 1, delegateId: 7,
      kind: 'deduct', amount: 200, reason: 'تسوية' }] });
  const r = C.acctPerfLedger(b, '2026-01-01', '2026-01-31').rows.find(x => x.delegateId === 7);
  // collection 1200: opening 1000 named, period invoice 200 paid.
  // settlement 200: remaining period capacity (500-200 + 100-100) -> 200 settled.
  // overpay 50 on inv2: clamped, named credit, remaining never negative.
  assert.equal(r.openingPaid, 1000);
  assert.equal(r.paid, 200 + 100, 'collection 200 + clamped paid-on-invoice 100');
  assert.equal(r.settled, 200);
  assert.equal(r.overpayCredit, 50);
  assert.equal(r.sales, 600); assert.equal(r.remaining, 600 - 300 - 200);
  assert.ok(r.remaining >= 0);
  // route rows carry the same named fields (route filter foots)
  assert.equal(r.routes[0].openingPaid, 1000);
  assert.equal(r.routes[0].overpayCredit, 50);
  // collection reversal takes the opening allocation back
  const b2 = book({ openings: [opening],
    invoices: [inv(1, { net: 500 })],
    collections: [{ id: 1, date: '2026-01-10', clientId: 1, delegateId: 7, amount: 1200 },
      { id: 2, date: '2026-01-12', clientId: 1, delegateId: 7, amount: -1200 }] });
  const r2 = C.acctPerfLedger(b2, '2026-01-01', '2026-01-31').rows.find(x => x.delegateId === 7);
  assert.deepEqual([r2.openingPaid, r2.paid, r2.remaining], [0, 0, 500]);
  // negative controls: clamp removed / opening naming removed
  const mutClamp = buildCore(coreSeg.replace(
    "add(docDid(inv),docRoute(inv),inv.date,'paid',n2(n2(inv.paid)-_over));",
    "add(docDid(inv),docRoute(inv),inv.date,'paid',n2(inv.paid));"));
  const rm = mutClamp.acctPerfLedger(b, '2026-01-01', '2026-01-31').rows.find(x => x.delegateId === 7);
  assert.equal(rm.paid, 350, 'mutant counts overpay as paid');
  const mutOpen = buildCore(coreSeg.replace("?'openingPaid':'openingSettled')", "?'priorPaid':'priorSettled')"));
  assert.equal(mutOpen.acctPerfLedger(b, '2026-01-01', '2026-01-31')
    .rows.find(x => x.delegateId === 7).openingPaid, 0, 'mutant loses opening name');
});
test('2/3) perf + delegate reports: named lines + accumulated label', async () => {
  const opening = { id: 1, clientId: 1, openingType: 'client', amount: 1000,
    date: '2025-12-01', delegateId: 7 };
  const b = book({ openings: [opening], invoices: [inv(1, { net: 500 })],
    collections: [{ id: 1, date: '2026-01-10', clientId: 1, delegateId: 7, amount: 1200 }],
    adjustments: [{ id: 1, date: '2026-01-11', clientId: 1, delegateId: 7,
      kind: 'deduct', amount: 100, reason: 'x' }] });
  const els = {}; let snap = null;
  const deps = { document: { getElementById: id => els[id] || (els[id] = { innerHTML: '' }) },
    _repPeriod: () => ({ from: '2026-01-01', to: '2026-01-31' }), _repVal: () => '',
    _rangeRefusal: () => false, acctLoadBook: async () => b,
    acctPerfLedger: C.acctPerfLedger, acctId: C.acctId, acctSameId: C.acctSameId,
    n2, esc, fmt, periodTxt: () => 'يناير', waPeriodLabel: () => 'يناير',
    waSnapSet: (id, s) => { snap = s; } };
  const names = Object.keys(deps);
  await new Function(...names, fnSrc(html, 'genPerfRep') + ';return genPerfRep;')
    (...names.map(k => deps[k]))();
  assert.match(els.rPerfOut.innerHTML, /سامي — تحصيل مخصص للرصيد الافتتاحي: 1000\.00/);
  assert.match(els.rPerfOut.innerHTML, /تسويات مخصصة لمبيعات الفترة: 100\.00/);
  assert.ok(snap.lines.some(l => /سامي — تحصيل مخصص للرصيد الافتتاحي/.test(l.label) && l.value === 1000));
  assert.ok(snap.lines.some(l => /تسويات مخصصة لمبيعات الفترة/.test(l.label) && l.value === 100));
  // (3) genDlRep label screen + WA
  const row = { name: 'سامي', sales: 500, returnsGross: 0, paidNet: 200, comm: 20,
    commRate: 10, commRates: [10] };
  const shown = { sales: 500, returnsGross: 0, paidNet: 200, comm: 20,
    paidCommissionAll: 5, payable: 15 };
  const deps2 = { ...deps, acctDelegateLedger: () => ({ rows: [row] }),
    acctSumLedgerRows: () => shown };
  const names2 = Object.keys(deps2);
  await new Function(...names2, fnSrc(html, 'genDlRep') + ';return genDlRep;')
    (...names2.map(k => deps2[k]))();
  assert.match(els.rDlOut.innerHTML, /متبقي العمولة المتراكم حتى نهاية الفترة: 15\.00/);
  assert.ok(snap.lines.some(l => l.label === 'متبقي العمولة المتراكم حتى نهاية الفترة' && l.value === 15));
  // negative control: old short label
  const mut = fnSrc(html, 'genDlRep').split('متبقي العمولة المتراكم حتى نهاية الفترة').join('متبقي العمولة');
  await new Function(...names2, mut + ';return genDlRep;')(...names2.map(k => deps2[k]))();
  assert.ok(!els.rDlOut.innerHTML.includes('المتراكم'), 'mutant label back');
});

// ── (4) import openings stamp + attributed label ─────────────────────
test('4) import stamps client openings; label names client-delegate', () => {
  const B1 = new Function(seg('/*B1-CORE-START*/', '/*B1-CORE-END*/')
    + ';return{b1NormalizeLegacy};')();
  const data = { clients: [{ id: 1, delegateId: 7 }, { id: 2, delegateId: null }],
    products: [], invoices: [], returns: [], collections: [], adjustments: [],
    finTransactions: [], finSettlements: [],
    openings: [
      { id: 1, openingType: 'client', clientId: 1, amount: 1000, date: '2026-01-01' },
      { id: 2, openingType: 'client', clientId: 2, amount: 500, date: '2026-01-01' },
      { id: 3, openingType: 'supplier', supplierId: 9, amount: 700, date: '2026-01-01' },
      { id: 4, openingType: 'client', clientId: 1, delegateId: 8, amount: 50, date: '2026-01-01' }] };
  B1.b1NormalizeLegacy(data);
  assert.equal(data.openings[0].delegateId, 7, 'opening stamped');
  assert.equal(data.openings[1].delegateFrozenNone, true);
  assert.ok(!data.openings[2].delegateId && !data.openings[2].delegateFrozenNone,
    'supplier opening untouched');
  assert.equal(data.openings[3].delegateId, 8, 'stamped opening untouched');
  // label
  const dl = [{ id: 7, name: 'سامي' }];
  assert.equal(C.acctDelegateLabel({ delegateId: null }, { delegateId: 7 }, dl),
    'سامي (منسوب لمندوب العميل)');
  assert.equal(C.acctDelegateLabel({ delegateId: null, delegateFrozenNone: true },
    { delegateId: 7 }, dl), 'بلا مندوب');
  assert.equal(C.acctDelegateLabel({ delegateId: 7 }, { delegateId: 8 }, dl), 'سامي');
  // negative control: openings out of stamp list
  const mut = new Function(seg('/*B1-CORE-START*/', '/*B1-CORE-END*/')
    .replace("'adjustments','openings']", "'adjustments']")
    + ';return{b1NormalizeLegacy};')();
  const d2 = JSON.parse(JSON.stringify(data));
  delete d2.openings[0].delegateId;
  mut.b1NormalizeLegacy(d2);
  assert.ok(!d2.openings[0].delegateId, 'mutant opening unstamped');
});

// ── (5) CSV reversal status/kind + WA reversal guard ─────────────────
test('5) CSV: reversal عكسي not زيادة, kind Arabic, unreadable named', async () => {
  const stores = {
    invoices: [
      inv(1, { net: 100, paid: 150, kind: 'reversal', reversalOf: 2 }),
      inv(2, { net: 100, paid: 0 }),
      inv(3, { date: '2026-02-30', net: 600, paid: 0, delegateId: null })],
    adjustments: [{ id: 1, num: 1, date: '2026-01-06', clientId: 1, delegateId: 7,
      amount: -50, kind: 'reversal', reversalOrigKind: 'increase', reason: 'عكس' }] };
  let captured = '';
  const deps = { C: { settings: { invPrefix: 'INV' }, clients: book({}).clients,
      delegates: book({}).delegates },
    idb: { objectStoreNames: { contains: () => true } },
    idbAll: async st => stores[st] || [],
    acctSameId: C.acctSameId, acctKey: C.acctKey, isoDate, n2, retNet,
    acctDelegateLabel: C.acctDelegateLabel,
    acctCsvSafe: new Function(fnSrc(html, 'acctCsvSafe') + ';return acctCsvSafe;')(),
    acctCsvMoney: new Function('n2', fnSrc(html, 'acctCsvMoney') + ';return acctCsvMoney;')(n2),
    acctCsvItems: () => '', acctXlsxBase64: () => '', clRemain: () => 0,
    td: () => '2026-01-31', b1CsvReportName: b => b+' 2026-01-31_120000.csv', showToast: () => {},
    invoke: async (cmd, args) => { captured = args.content;
      return { path: '/tmp/x.csv', sha256: 'a'.repeat(64) }; } };
  const names = Object.keys(deps);
  const run = src => new Function(...names, src + ';return exportCSV;')
    (...names.map(k => deps[k]));
  await run(fnSrc(html, 'exportCSV'))('invoices');
  assert.match(captured, /"عكسي"/);
  assert.ok(!/"زيادة عن الفاتورة"/.test(captured), 'reversal overpay is not زيادة');
  assert.match(captured, /ملغاة بعكسي/);
  assert.match(captured, /مستثناة — تاريخ غير مقروء/);
  assert.match(captured, /سامي \(منسوب لمندوب العميل\)/, 'attributed delegate in CSV');
  assert.ok(!captured.includes('"reversal"'), 'kind value Arabic');
  await run(fnSrc(html, 'exportCSV'))('adjustments');
  assert.match(captured, /عكسي — زيادة/);
  // negative control: status chain without reversal
  const mut = fnSrc(html, 'exportCSV').replace(":i.kind==='reversal'?'عكسي':", ':');
  await run(mut)('invoices');
  assert.match(captured, /زيادة عن الفاتورة/, 'mutant reversal reads زيادة again');
  // WA guard direct entry
  const toasts = [];
  const wa = new Function('showToast', 'C', fnSrc(html, 'waShareInvoice')
    + ';return waShareInvoice;')(t => toasts.push(t),
    { settings: {}, clients: [], delegates: [] });
  assert.equal(await wa({ kind: 'reversal', num: 1, net: -100, paid: 0 }), false);
  assert.match(toasts[0], /المستند العكسي لا يُرسل كفاتورة بيع/);
});

// ── (6) assistant glued entries + negative guards ────────────────────
test('6) glued questions answer numbers; dates/phones/products safe', () => {
  const A = new Function(seg('/*B8-CORE-START*/', '/*B8-CORE-END*/')
    + ';return{asstAnswer,asstAnswerCtx,asstNorm};')();
  const data = { today: '2026-12-31', todaySales: 100, todayInvoices: 1,
    yesterdaySales: 0, yesterdayInvoices: 0, expensesToday: 0, expensesTotal: 0,
    totalDebt: 1450.50, topDebtor: { name: 'أحمد', remain: 1250.50 },
    periods: { month: { sales: 9000, count: 9, returns: 700, retCount: 2, collections: 5000, expenses: 0 },
      prevMonth: { sales: 8000, count: 8, returns: 600, retCount: 1, collections: 4000, expenses: 0 } },
    delegatePeriods: {}, delegateSales: [],
    invoices: [{ id: 1, num: 1, prefix: 'INV', net: 1000, paid: 250, remainNow: 750,
      client: 'أحمد', date: '2026-12-01', delegate: 'سامي' }],
    returnsRows: [], collectionsRows: [], expensesRows: [],
    clients: [{ id: 1, name: 'أحمد', phone: '01001234567', route: '', remain: 1250.50 },
      { id: 2, name: 'محمد', phone: '', route: '', remain: 200 }],
    products: [{ name: 'يوريا46', price: 800, stockDerived: 24, minStock: 5 },
      { name: 'كالسيوم', price: 100, stockDerived: 10, minStock: 5 }],
    delegates: [{ id: 7, name: 'سامي' }] };
  for (const q of ['رقم فاتورة1', 'فاتورة رقم1', 'فاتورة INV-1', 'INV-1'])
    assert.match(A.asstAnswer(q, data), /1,000\.00/, q + ': ' + A.asstAnswer(q, data));
  assert.match(A.asstAnswer('مبيعات ديسمبر2026', data), /ديسمبر 2026.*1,000\.00/,
    A.asstAnswer('مبيعات ديسمبر2026', data));
  assert.match(A.asstAnswer('كلالعملاء', data), /العملاء \(2 عميل\)/);
  assert.match(A.asstAnswer('مرتجعاتالشهر', data), /700\.00/,
    A.asstAnswer('مرتجعاتالشهر', data));
  // negative guards: phone stays one token, date slash intact, product glued
  assert.equal(A.asstNorm('01001234567'), '01001234567');
  assert.equal(A.asstNorm('1/12/2026'), '1/12/2026');
  assert.match(A.asstAnswer('موبايل أحمد', data), /01001234567/);
  assert.match(A.asstAnswer('يوريا46', data), /24|800/, A.asstAnswer('يوريا46', data));
  assert.match(A.asstAnswer('سعر يوريا 46', data), /800/, A.asstAnswer('سعر يوريا 46', data));
  // negative control: split removed -> glued invoice fails
  const mut = new Function(seg('/*B8-CORE-START*/', '/*B8-CORE-END*/')
    .replace(".replace(/(\\p{L})(\\d)/gu,'$1 $2').replace(/(\\d)(\\p{L})/gu,'$1 $2')", '')
    + ';return{asstAnswer};')();
  assert.ok(!/1,000\.00/.test(mut.asstAnswer('فاتورة رقم1', data)),
    'mutant glued invoice unanswered');
});

// ── (7) restore refresh: stale ok:false, outputs cleared, db info ────
test('7) refresh returns false on failure; restore clears stale outputs', async () => {
  // acctRefreshStockDerived return value (212 harness shape)
  const buildRefresh = src => new Function('rec', `
    let DATA_VER = 0;
    const C = rec.C;
    const invoke = (...a) => rec.invoke(...a);
    const acctToday = () => '2026-01-31';
    const acctKey = v => String(v), acctId = v => v, n2 = v => Number(v) || 0;
    const acctLoadBook = () => rec.loadBook();
    const acctInventory = () => rec.inventory();
    const showToast = () => {}; const notifyPush = () => {};
    const notifyResolve = () => {}; const lowStockRefresh = () => {};
    ${src}
    return { acctRefreshStockDerived, stale: () => _stockDerivedStale };`);
  const refreshSrc = seg('let _stockDerived=null', 'const acctRefreshAvgCosts');
  const recOk = { C: { settings: {}, products: [{ id: 10, name: 'x' }] },
    invoke: async () => ({ byProduct: [{ prodId: 10, qty: 3 }], totalQty: 3, problems: [] }),
    loadBook: async () => ({}), inventory: () => ({ byProduct: new Map(), problems: [] }) };
  assert.equal(await buildRefresh(refreshSrc)(recOk).acctRefreshStockDerived(), true);
  const recBad = { ...recOk, invoke: async () => { throw new Error('rust down'); },
    loadBook: async () => { throw new Error('db down'); } };
  const RB = buildRefresh(refreshSrc)(recBad);
  assert.equal(await RB.acctRefreshStockDerived(), false, 'failure returns false');
  assert.match(RB.stale().reason, /db down/);
  // restore-refresh with stale stock + pre-restore outputs on screen
  const els = { stmContent: { innerHTML: 'OLD STM' }, liContent: { innerHTML: 'OLD LI' },
    rDlOut: { innerHTML: 'OLD REP' }, stmResult: { style: { display: '' } },
    liResult: { style: { display: '' } } };
  let dbInfoCalls = 0;
  const buildRestore = src => new Function(
    'document', 'currentPageName', 'acctRefreshStockDerived', '_stockDerivedStale',
    'pageRenderActs', 'updateDbInfo', '_waSnap',
    src + ';return refreshCurrentPageAfterRestore;')(
    { getElementById: id => els[id] || null }, () => 'statement',
    async () => false, { reason: 'db down' },
    () => ({ statement: () => {} }),
    async () => { dbInfoCalls++; return 'فواتير: 1'; },
    { stmContent: { lines: [] } });
  const res = await buildRestore(fnSrc(html, 'refreshCurrentPageAfterRestore'))();
  assert.equal(res.ok, false);
  assert.match(res.error, /المخزون غير محدّث بعد الاستعادة: db down/);
  assert.equal(els.stmContent.innerHTML, '', 'statement output cleared');
  assert.equal(els.liContent.innerHTML, '', 'last-invoice output cleared');
  assert.equal(els.rDlOut.innerHTML, '', 'report output cleared');
  assert.equal(els.stmResult.style.display, 'none');
  assert.equal(dbInfoCalls, 1, 'updateDbInfo awaited');
  // negative control: stale check removed -> ok:true lies
  const mut = fnSrc(html, 'refreshCurrentPageAfterRestore')
    .replace('if(_stockOk===false||_stale)', 'if(false)');
  els.stmContent.innerHTML = 'OLD';
  const resM = await buildRestore(mut)();
  assert.equal(resM.ok, true, 'mutant reports clean success over stale stock');
});

// ── (8) editLog comparisons ──────────────────────────────────────────
test('8) editLog: route/commRate/prefix/unit/itemType compared', () => {
  const build = src => new Function('acctSameId', 'n2', 'fmt',
    src + ';return invEditChanges;')(C.acctSameId, n2, fmt);
  const oldInv = { clientId: 1, delegateId: 7, date: '2026-01-01', route: 'خط أ',
    commRate: 10, prefix: 'INV', net: 100, paid: 0,
    items: [{ lineId: 'L1', prodId: 10, prodName: 'كالسيوم', qty: 1, price: 100,
      unit: 'شيكارة', itemType: 'مغذي' }] };
  const newInv = { ...oldInv, route: 'خط ب', commRate: 12, prefix: 'ABC',
    items: [{ ...oldInv.items[0], unit: 'كيلو', itemType: 'مبيد' }] };
  const ch = build(fnSrc(html, 'invEditChanges'))(oldInv, newInv, '', '');
  const fields = ch.map(c => c.field);
  for (const f of ['خط السير', 'نسبة العمولة', 'بادئة الفاتورة'])
    assert.ok(fields.includes(f), f + ' in ' + fields.join(','));
  assert.ok(fields.some(f => f.startsWith('وحدة بند')), fields.join(','));
  assert.ok(fields.some(f => f.startsWith('نوع بند')), fields.join(','));
  assert.deepEqual(build(fnSrc(html, 'invEditChanges'))(oldInv, oldInv, '', []), [],
    'no change, no log');
  const mut = fnSrc(html, 'invEditChanges')
    .replace("if(String(oldInv.route||'')!==String(newInv.route||''))", 'if(false)');
  assert.ok(!build(mut)(oldInv, newInv, '', '').some(c => c.field === 'خط السير'),
    'mutant route edit silent');
});

// ── (9) WA after-save retry ──────────────────────────────────────────
test('9) waAfterSave failure deletes opened key, retry opens', async () => {
  const build = src => new Function('C', 'waShareInvoiceById', 'showToast', 'rec',
    'const _waAfterSaveOpened=new Set();' + src
    + ';return {waAfterSaveMaybe,opened:_waAfterSaveOpened};');
  const rec = { calls: 0 };
  const deps = [{ settings: { waAfterSave: true } },
    async () => { rec.calls++; if (rec.calls === 1) throw new Error('wa down'); },
    () => {}, rec];
  const W = build(fnSrc(html, 'waAfterSaveMaybe'))(...deps);
  assert.equal(await W.waAfterSaveMaybe(5, true), false);
  assert.equal(await W.waAfterSaveMaybe(5, true), true, 'retry possible');
  assert.equal(rec.calls, 2);
  assert.equal(await W.waAfterSaveMaybe(5, true), false, 'opened once after success');
  assert.equal(rec.calls, 2);
  const mut = fnSrc(html, 'waAfterSaveMaybe').replace('_waAfterSaveOpened.delete(key);', '');
  rec.calls = 0;
  const WM = build(mut)(...deps);
  assert.equal(await WM.waAfterSaveMaybe(5, true), false);
  assert.equal(await WM.waAfterSaveMaybe(5, true), false, 'mutant retry blocked');
  assert.equal(rec.calls, 1);
});

// ── (10) book cache dropped at import + backup start ─────────────────
test('10) _bookCacheDrop at import and backup entry points', () => {
  for (const fn of ['importData', 'importText', 'buildBackupData', 'prepareBackupMeta']) {
    const at = html.indexOf('async function ' + fn + '(');
    assert.ok(at >= 0, fn);
    assert.match(html.slice(at, at + 400), /_bookCacheDrop\(\)/, fn + ' drops cache at start');
  }
});
