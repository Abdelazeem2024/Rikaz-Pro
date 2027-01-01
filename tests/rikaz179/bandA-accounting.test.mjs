// Band A (1.1.80): shared accounting matrix surfaces, owner scope = NO shop
// profit page, NO item cost; expenses standalone page + report + export/import.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const rust = fs.readFileSync(path.join(root, 'src-tauri', 'src', 'main.rs'), 'utf8').replace(/\r\n/g,'\n');
const n2 = v => { const x = Number(v); if (!Number.isFinite(x)) return 0;
  return Math.sign(x) * Math.round((Math.abs(x) + Number.EPSILON) * 100) / 100; };
const isoDate = v => { if (!v) return null; const s = String(v).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return (d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3])
    ? s.slice(0, 10) : null; };
const retNet = r => { const t = n2(r && r.total);
  return n2(t - Math.min(Math.max(n2(r && r.cashRefunded), 0), t)); };
const adjNet = a => { const v = n2(a && a.amount); if (!a) return 0;
  if (a.kind === 'reversal') return a.reversalOrigKind === 'increase' ? v : n2(-v);
  return a.kind === 'increase' ? n2(-v) : v; };
const coreSrc = html.split('/*B25-CORE-START*/')[1].split('/*B25-CORE-END*/')[0];
const C = new Function('n2', 'isoDate', 'retNet', 'adjNet', coreSrc + `;return{
  acctId,acctSameId,acctValidateDoc,acctLastSale,acctConsumptionProblems,acctRefundable,
  acctCommission,acctFifoOpen,acctPeriodLedger,acctExpensesReport,acctSupplierLedger,
  acctInventory,acctCashLedger,acctEditGuardProblems,acctBookProblems,acctBookNorm,
  acctClientLedger,acctDelegateLedger,acctCommissionTotal,acctProductLedger,acctAging,
  acctFinancierLedger,acctLegacyStockPreview,acctReversalDoc,acctSplitExact,acctCondition};`)
  (n2, isoDate, retNet, adjNet);
const b1Src = html.split('/*B1-CORE-START*/')[1].split('/*B1-CORE-END*/')[0];
const B1 = new Function(b1Src +
  ';return{B1_STORES,b1ValidateBackup,b1Diff,b1Counters};')();
const clone = v => JSON.parse(JSON.stringify(v));
const line = (prodId, qty, price, x = {}) => ({ prodId, prodName: 'P' + prodId, qty, price,
  total: n2(qty * price), ...x });
const inv = (id, clientId, date, items, paid = 0, x = {}) => ({ id, num: id, clientId, date,
  items, paid, net: n2(items.reduce((s, i) => s + n2(i.total), 0)), ...x });
const ret = (id, clientId, date, items, cashRefunded = 0, x = {}) => ({ id, num: id, clientId,
  date, items, cashRefunded, total: n2(items.reduce((s, i) => s + n2(i.total), 0)), ...x });

function workday() {
  return {
    clients: [{ id: 1, name: 'عميل عادي', delegateId: 10, route: 'خط أ' },
      { id: '2', name: 'مجمّد مدين', delegateId: 10, blacklisted: true },
      { id: 3, name: 'مجمّد دائن', delegateId: 10, blacklisted: true }],
    delegates: [{ id: 10, name: 'مندوب', commRate: 10 }],
    products: [{ id: 100, name: 'مغذي أ', itemType: 'مغذي', stock: 0 },
      { id: 101, name: 'حشري ب', itemType: 'حشري وفطري', stock: 0 }],
    suppliers: [{ id: 20, name: 'مورد' }],
    financiers: [{ id: 30, name: 'ممول', code: 'FIN-0001' }],
    invoices: [
      inv(1, 1, '2026-01-05', [line(100, 5, 300, { itemType: 'مغذي' })], 600,
        { delegateId: 10, commRate: 10, route: 'خط أ', payMethod: 'cash' }),
      inv(2, 1, '2026-01-06', [line(777, 1, 50)], 0,
        { delegateId: 10, commRate: 10, route: 'خط أ' }),
      inv(3, '2', '2026-01-05', [line(101, 10, 100, { itemType: 'حشري وفطري' })], 0,
        { delegateId: 10, commRate: 10 }),
      inv(4, 3, '2026-01-05', [line(101, 2, 100, { itemType: 'حشري وفطري' })], 500,
        { delegateId: 10, commRate: 10, payMethod: 'cash' }),
      inv(5, 999, '2026-01-05', [line(100, 7, 100, { itemType: 'مغذي' })], 100,
        { delegateId: 888, commRate: 10 })],
    returns: [ret(1, 1, '2026-01-06',
      [line(100, 2, 300, { itemType: 'مغذي', condition: 'ok', invoiceId: 1, itemIndex: 0 })],
      200, { delegateId: 10, commRate: 10, route: 'خط أ', payMethod: 'cash' })],
    adjustments: [
      { id: 1, clientId: 1, date: '2026-01-07', amount: 50, kind: 'deduct',
        category: 'discount', reason: 'خصم' },
      { id: 2, clientId: 1, date: '2026-01-07', amount: 100, kind: 'increase',
        category: 'otherIncome', reason: 'دخل آخر على ذمة العميل' },
      { id: 3, date: '2026-01-08', amount: 250, kind: 'increase', category: 'otherIncome',
        method: 'bank', reason: 'دخل آخر بنك' },
      { id: 4, date: '2026-01-08', amount: 70, kind: 'increase', category: 'otherIncome',
        method: 'noncash', reason: 'دخل آخر غير نقدي' },
      { id: 5, date: '2026-01-08', amount: 30, kind: 'increase', category: 'otherIncome',
        method: 'cash', reason: 'دخل آخر نقدي' }],
    collections: [{ id: 1, num: 1, clientId: 1, delegateId: 10, date: '2026-01-07',
      amount: 400, method: 'cash', route: 'خط أ' }],
    expenseItems: [{ id: 77, name: 'وقود مميز جدًا', customMark: 'EXP-CUSTOM-77' },
      { id: 78, name: 'إيجار' }],
    expenses: [
      { id: 'exp-distinct', expenseItemId: 77, itemName: 'وقود مميز جدًا', amount: 123.45,
        date: '2026-01-09', method: 'cash', note: 'مصروف مميز للتصدير', docId: 'doc-exp-1',
        docNum: 41, customField: 'حقل-مميز-123' },
      { id: 'exp-rent', expenseItemId: 78, itemName: 'إيجار', amount: 500,
        date: '2026-01-09', method: 'bank' }],
    purchases: [
      { id: 1, num: 1, supplierId: 20, date: '2026-01-03', kind: 'purchase', paid: 500,
        payMethod: 'bank', net: 2000, items: [line(100, 20, 100, { itemType: 'مغذي' })] },
      { id: 2, num: 2, supplierId: 999, date: '2026-01-03', kind: 'purchase', paid: 0,
        net: 400, items: [line(101, 4, 100, { itemType: 'حشري وفطري' })] }],
    purchaseReturns: [{ id: 1, num: 1, supplierId: 20, date: '2026-01-04', total: 200,
      cashRefunded: 50, payMethod: 'cash', items: [line(100, 2, 100)] }],
    supplierPayments: [{ id: 1, supplierId: 20, date: '2026-01-09', amount: 300, method: 'cash' }],
    commissionPayments: [{ id: 1, delegateId: 10, date: '2026-01-10', amount: 20, method: 'cash' }],
    openings: [
      { id: 1, openingType: 'client', clientId: 1, date: '2025-12-31', amount: 300 },
      { id: 2, openingType: 'cash', date: '2025-12-31', amount: 1000, method: 'cash' }],
    finTransactions: [
      { id: 1, finId: 30, date: '2026-01-02', type: 'deposit', amount: 5000, method: 'cash' },
      { id: 2, finId: 30, date: '2026-01-15', type: 'profit_paid', amount: 100, method: 'cash' },
      { id: 3, finId: 30, date: '2026-03-05', type: 'profit_paid', amount: 450, method: 'cash' },
      { id: 4, finId: 999, date: '2026-01-02', type: 'deposit', amount: 900, method: 'bank' }],
    finSettlements: [
      { id: 1, finId: 30, periodFrom: '2026-01-01', periodTo: '2026-01-31', profitDue: 300 },
      { id: 2, finId: 30, periodFrom: '2026-02-01', periodTo: '2026-02-28', profitDue: 200 }],
    settings: {},
  };
}

test('workday: client/delegate/product/aging/cash/expenses surfaces agree', () => {
  const book = workday();
  const jan = { from: '2026-01-01', to: '2026-01-31' };
  const hist = C.acctClientLedger(book, { ...jan, bl: 'history' });
  const cur = C.acctClientLedger(book, { ...jan, bl: 'current' });
  const c1 = hist.rows.find(r => C.acctSameId(r.clientId, 1));
  // 300 opening +1550 sales -400 retDeducted -1000 paid -(-50 adjNet) = 500
  assert.equal(c1.opening, 300); assert.equal(c1.sales, 1550);
  assert.equal(c1.returnsGross, 600); assert.equal(c1.retDeducted, 400);
  assert.equal(c1.cashRefund, 200); assert.equal(c1.paidOnInvoices, 600);
  assert.equal(c1.collections, 400); assert.equal(c1.paid, 1000);
  assert.equal(c1.adjNet, -50); assert.equal(c1.closing, 500);
  assert.equal(c1.netSales, 950);
  assert.equal(hist.total.closing, 1800, 'history includes frozen + orphan');
  assert.equal(cur.total.closing, 1100, 'current excludes frozen, includes orphan');
  assert.equal(cur.frozen.debit, 1000); assert.equal(cur.frozen.credit, 300);
  assert.equal(hist.orphanRows.length, 1);
  assert.equal(hist.orphanRows[0].closing, 600);
  for (const r of hist.rows)
    assert.equal(n2(r.opening + r.movement), r.closing, 'row foots ' + r.name);

  const dl = C.acctDelegateLedger(book, jan.from, jan.to);
  const d10 = dl.rows.find(r => C.acctSameId(r.delegateId, 10));
  // 1.1.90: collection400 covers client1 opening300 first, 100 to invoice;
  // parts paid600+100-cash200 = base500 x 10% (cap 1500-600-50+100=950)
  assert.equal(d10.comm, 50, 'retained collected 500 x 10%');
  assert.equal(d10.commFrozenExcluded, 50, 'frozen creditor incl. overpayment named/excluded');
  assert.equal(d10.paidCommission, 20); assert.equal(d10.payable, 30);
  assert.ok(dl.rows.some(r => r.orphan && C.acctSameId(r.delegateId, 888)), 'orphan delegate row');
  assert.ok(dl.rows.some(r => r.delegateId === null), 'no-delegate row always present');
  assert.equal(C.acctCommissionTotal(book, jan.from, jan.to).payable,
    n2(dl.rows.reduce((s, r) => s + r.payable, 0)));

  const prod = C.acctProductLedger(book, jan.from, jan.to, null);
  const p100 = prod.rows.find(r => C.acctSameId(r.prodId, 100));
  assert.equal(p100.soldQty, 12); assert.equal(p100.retQty, 2);
  assert.equal(p100.netQty, 10); assert.equal(p100.netValue, 1600);
  const orphanP = prod.rows.find(r => C.acctSameId(r.prodId, 777));
  assert.ok(orphanP && orphanP.orphan && orphanP.netValue === 50, 'orphan product named, not merged');
  assert.equal(prod.netSales, hist.total.netSales);

  const aging = C.acctAging(book, '2026-01-31', 90);
  assert.equal(n2(Object.values(aging.buckets).reduce((s, b) => s + b, 0)), aging.debit);
  assert.equal(aging.frozenDebit, 1000); assert.equal(aging.frozenCredit, 300);
  assert.ok(aging.orphanRows.length >= 1);

  const cash = C.acctCashLedger(book, jan.from, jan.to);
  assert.equal(cash.byMethod.cash.opening, 1000);
  assert.equal(cash.byMethod.cash.closing, 6936.55, 'incl financier profit_paid 100 cash out');
  assert.equal(cash.byMethod.bank.closing, 150, 'bank: 250 other -500 expense -500 purchase +900 orphan fin');
  assert.equal(cash.byMethod.noncash.closing, 70);
  assert.equal(n2(cash.opening + cash.movement), cash.closing);
  assert.equal(cash.assumedCash.count, 1, 'legacy no-method named as assumed cash');
  assert.equal(cash.assumedCash.amount, 100);

  const exp = C.acctExpensesReport(book, jan.from, jan.to, null);
  assert.equal(exp.total, 623.45);
  assert.equal(exp.byName.find(g => g.name === 'وقود مميز جدًا').total, 123.45);
  assert.equal(n2(exp.detailGroups.reduce((s, g) => s + g.total, 0)), exp.total);
  assert.equal('net' in exp, false);

  assert.equal(C.acctSupplierLedger(20, book, null, null).balance, 1050);
  assert.equal(C.acctSupplierLedger(999, book, null, null).balance, 400, 'orphan supplier debt named');
  const invState = C.acctInventory(book, null);
  assert.equal(invState.byProduct.get('100').qty, 20 - 2 - 12 + 2); // no custody load: sound return to warehouse (owner)
  assert.equal('value' in invState.byProduct.get('100'), false);
});

test('600 example: returns/cash correctness only, no profit anywhere', () => {
  const sale = inv(1, 5, '2026-01-01', [line(9, 5, 300)], 1500);
  const last = C.acctLastSale([sale], 5, 9, '2026-01-02');
  assert.equal(last.price, 300); assert.equal('cost' in last, false);
  const r = ret(2, 5, '2026-01-02', [line(9, 2, last.price, { condition: 'ok' })], 600);
  assert.deepEqual(C.acctConsumptionProblems([sale], [r], [], { today: '2026-01-02' }), []);
  const led = C.acctClientLedger({ clients: [{ id: 5, name: 'c' }], invoices: [sale], returns: [r] },
    { bl: 'history' });
  assert.equal(led.total.returnsGross, 600);
  assert.equal(led.total.cashRefund, 600);
  assert.equal(led.total.retDeducted, 0);
  assert.equal(led.total.closing, 0);
  assert.ok(html.includes('id="page-profits"') && html.includes('acctProfitLedger'));
  assert.ok(!html.includes('acctPnl'));
  assert.ok(!html.includes('rpanel-profitrep') && html.includes('id="profCostBox"'));
  assert.ok(!html.includes('genProfitRep') && !html.includes('showProfitRep'));
});

test('aging FIFO: collection pays oldest, opening ages, threshold strict, future excluded', () => {
  const book = {
    clients: [{ id: 1, name: 'أ' }, { id: 2, name: 'ب' }, { id: 3, name: 'ج', blacklisted: true }],
    delegates: [], products: [],
    invoices: [inv(1, 1, '2026-01-01', [line(9, 10, 100)], 0),
      inv(2, 1, '2026-03-01', [line(9, 5, 100)], 0),
      inv(3, 1, '2026-12-01', [line(9, 99, 100)], 0),
      inv(4, 3, '2026-01-01', [line(9, 10, 100)], 0)],
    returns: [], adjustments: [],
    collections: [{ id: 1, clientId: 1, date: '2026-02-01', amount: 1000, method: 'cash' }],
    openings: [{ id: 1, openingType: 'client', clientId: 2, date: '2026-01-01', amount: 400 }],
  };
  const a = C.acctAging(book, '2026-04-01', 90);
  const r1 = a.rows.find(r => C.acctSameId(r.clientId, 1));
  assert.equal(r1.balance, 500, 'future invoice excluded, collection paid oldest');
  assert.equal(r1.oldestDate, '2026-03-01');
  assert.equal(r1.overdue, false);
  const r2 = a.rows.find(r => C.acctSameId(r.clientId, 2));
  assert.equal(r2.balance, 400); assert.equal(r2.oldestAge, 90);
  assert.equal(r2.overdue, false, 'exactly threshold is not overdue');
  const a2 = C.acctAging(book, '2026-04-02', 90);
  assert.equal(a2.rows.find(r => C.acctSameId(r.clientId, 2)).overdue, true);
  assert.equal(n2(Object.values(a.buckets).reduce((s, b) => s + b, 0)), a.debit);
  assert.equal(a.frozenDebit, 1000);
  assert.ok(!a.overdueRows.some(r => r.frozen), 'frozen never in overdue count');
});

test('financier allocation: advance, overpaid, backdated order, drift named not carried', () => {
  const book = workday();
  const led = C.acctFinancierLedger(book);
  const f = led.rows.find(r => C.acctSameId(r.finId, 30));
  assert.equal(f.principal, 5000);
  assert.equal(f.profitDue, 500); assert.equal(f.profitPaid, 550);
  assert.equal(f.profitRemaining, 0); assert.equal(f.advance, 100, 'advance paid before due');
  assert.equal(f.advanceLeft, 50);
  assert.equal(f.overpaid, 50); assert.equal(f.totalDue, 4950); // 1.1.90: excess profit paid inside total due (5000-50)
  assert.equal(f.settlements[0].allocated, 300);
  assert.equal(f.settlements[1].advanceAllocated, 50, 'advance allocated FIFO after later payment');
  assert.equal(f.settlements[1].allocated, 200);
  assert.ok(led.orphanRows.some(r => C.acctSameId(r.finId, 999) && r.principal === 900));
  const driftBook = clone(book);
  driftBook.finDrift = { 1: -40 };
  const df = C.acctFinancierLedger(driftBook).rows.find(r => C.acctSameId(r.finId, 30));
  assert.equal(df.drift, -40);
  assert.equal(df.profitDue, 500, 'drift shown named, approved due unchanged');
  const backdated = clone(book);
  backdated.finSettlements.reverse();
  const bf = C.acctFinancierLedger(backdated).rows.find(r => C.acctSameId(r.finId, 30));
  assert.equal(bf.settlements[0].periodTo, '2026-01-31', 'ordered by periodTo, not insertion');
});

test('return condition: zero only damaged/sample, unknown refused, restock rule, exact split', () => {
  const ctx = { today: '2026-01-10' };
  assert.ok(C.acctValidateDoc('return', ret(1, 5, '2026-01-05', [line(9, 1, 0, { condition: 'ok' })]), ctx).length);
  assert.deepEqual(C.acctValidateDoc('return',
    ret(1, 5, '2026-01-05', [line(9, 1, 0, { condition: 'damaged' })]), ctx), []);
  assert.deepEqual(C.acctValidateDoc('return',
    ret(1, 5, '2026-01-05', [line(9, 1, 0, { condition: 'sample' })]), ctx), []);
  assert.ok(C.acctValidateDoc('return',
    ret(1, 5, '2026-01-05', [line(9, 1, 100, { condition: 'bogus' })]), ctx).length);
  const book = { products: [{ id: 9, name: 'P9' }], invoices: [], purchases: [],
    purchaseReturns: [], openings: [{ id: 1, openingType: 'inventory', prodId: 9, qty: 10,
      date: '2026-01-01', amount: 0 }],
    returns: [ret(1, 5, '2026-01-05', [line(9, 2, 100, { condition: 'ok' })]),
      ret(2, 5, '2026-01-05', [line(9, 3, 0, { condition: 'damaged' })]),
      ret(3, 5, '2026-01-05', [line(9, 1, 0, { condition: 'sample' })])] };
  assert.equal(C.acctInventory(book, null).byProduct.get('9').qty, 12,
    'only sound return restocks');
  assert.deepEqual(C.acctSplitExact(10, [33.33, 33.33, 33.34]), [3.33, 3.33, 3.34]);
  assert.equal(n2(100 - C.acctSplitExact(10, [33.33, 33.33, 33.34])
    .reduce((s, x) => s + x, 0)), 90, 'deducted foots exactly, not 90.01');
});

test('multi-line docs, edit/delete/reversal guards, closed period', () => {
  const ctx = { today: '2026-02-01', closedThrough: '2026-01-31' };
  const purchase = { id: 1, supplierId: 20, date: '2026-02-01', kind: 'purchase', paid: 0,
    payMethod: 'cash', net: 350, items: [line(100, 2, 100), line(101, 3, 50)] };
  assert.deepEqual(C.acctValidateDoc('purchase', purchase, { ...ctx, requireMethod: true,
    suppliers: [{ id: 20 }], products: [{ id: 100 }, { id: 101 }] }), []);
  assert.ok(C.acctValidateDoc('purchase', { ...purchase, date: '2026-01-15' }, ctx).length,
    'closed period edit refused');
  const reversal = C.acctReversalDoc('purchase', purchase, '2026-02-01', 'rev-1');
  assert.equal(reversal.kind, 'reversal'); assert.equal(reversal.net, -350);
  assert.deepEqual(C.acctValidateDoc('purchase', reversal, ctx), []);
  const before = { clients: [{ id: 5, name: 'c' }], delegates: [{ id: 3, commRate: 10 }],
    products: [{ id: 9, name: 'P9' }],
    invoices: [inv(1, 5, '2026-01-01', [line(9, 10, 100)], 1000, { delegateId: 3, commRate: 10 })],
    returns: [ret(2, 5, '2026-01-02', [line(9, 10, 100)], 1000, { delegateId: 3 })],
    collections: [], commissionPayments: [{ id: 1, delegateId: 3, date: '2026-01-03', amount: 50 }],
    purchases: [], purchaseReturns: [], openings: [], finTransactions: [], finSettlements: [] };
  const afterDelete = clone(before); afterDelete.invoices = [];
  assert.ok(C.acctEditGuardProblems(before, afterDelete, { today: '2026-01-03' }).length,
    'delete creating consumption breakage named');
  const afterComm = clone(before);
  afterComm.commissionPayments[0].amount = 999;
  assert.ok(C.acctBookProblems(afterComm, {}).some(x => x.includes('عمولة')),
    'commission paid beyond accrued named');
  // expense multi-line identity is a UI write; core report totals the shared doc
  const expBook = { expenseItems: [{ id: 77, name: 'وقود مميز جدًا' }],
    expenses: [
      { id: 'e1', expenseItemId: 77, amount: 10, date: '2026-02-01', method: 'cash', docId: 'd1', docNum: 7 },
      { id: 'e2', expenseItemId: 77, amount: 15, date: '2026-02-01', method: 'cash', docId: 'd1', docNum: 7 }] };
  assert.equal(C.acctExpensesReport(expBook, null, null, null).total, 25);
});

test('legacy stock preview only; owned vs supplier conversion semantics', () => {
  const book = { products: [{ id: 9, name: 'P9', stock: 25 }, { id: 8, name: 'P8', stock: 3 }],
    invoices: [inv(1, 5, '2026-01-01', [line(9, 5, 100)], 0)],
    returns: [], purchases: [], purchaseReturns: [], openings: [], settings: {} };
  const before = clone(book);
  const prev = C.acctLegacyStockPreview(book, {});
  assert.deepEqual(book, before, 'preview never mutates / never silently converts');
  const r9 = prev.rows.find(r => C.acctSameId(r.prodId, 9));
  assert.equal(r9.manual, 25); assert.equal(r9.derived, -5); assert.equal(r9.proposed, 30);
  assert.equal(prev.alreadyConverted, false);
  assert.equal(C.acctLegacyStockPreview({ ...book, settings: { stockConvertedAt: '2026-01-02' } }, {})
    .alreadyConverted, true, 'repeat conversion blocked');
  assert.match(html, /acctLegacyPreview/); assert.match(html, /acctLegacyApply/);
  assert.match(html, /legacyManualStock/);
});

test('expenses export/import round-trip: distinctive expense + custom category field-by-field', () => {
  const book = workday();
  assert.ok(B1.B1_STORES.includes('expenses') && B1.B1_STORES.includes('expenseItems'));
  assert.ok(html.includes("BACKUP_STORES") && /BACKUP_STORES = \[[^\]]*'expenses','expenseItems'/.test(html),
    'manual+automatic backup stores include expenses + categories');
  assert.ok(rust.includes('"expenses"') && rust.includes('"expenseItems"'),
    'Rust allowlist includes expenses + categories');
  const file = { app: 'Rikaz Pro', version: 11, settings: {},
    extraStores: { license: [{ id: 'main' }], drafts: [], priceHistory: [] },
    localState: {}, counts: {} };
  for (const st of B1.B1_STORES) file[st] = clone(book[st] || []);
  file.clients = clone(book.clients); file.products = clone(book.products);
  file.delegates = clone(book.delegates);
  file.adjustments.forEach((a, i) => { a.num = i + 1; });
  file.finTransactions = file.finTransactions.filter(t => t.finId !== 999);
  for (const st of B1.B1_STORES) file.counts[st] = file[st].length;
  for (const st of Object.keys(file.extraStores))
    file.counts['extra:' + st] = file.extraStores[st].length;
  const v = B1.b1ValidateBackup(clone(file));
  assert.deepEqual(v.errors, [], 'distinctive expense/category file validates');
  const restored = clone(file);
  assert.deepEqual(B1.b1Diff(file.expenses, restored.expenses, 'expenses'), []);
  assert.deepEqual(B1.b1Diff(file.expenseItems, restored.expenseItems, 'expenseItems'), []);
  assert.equal(restored.expenses[0].customField, 'حقل-مميز-123');
  assert.equal(restored.expenseItems[0].customMark, 'EXP-CUSTOM-77');
  assert.ok(B1.b1Counters(file).nextExpItemId >= 79);
  // rename/edit/delete reflected in report
  const b2 = clone(book);
  b2.expenseItems.find(x => x.id === 77).name = 'وقود بعد إعادة التسمية';
  b2.expenses = b2.expenses.filter(e => e.id !== 'exp-rent');
  const rep = C.acctExpensesReport(b2, '2026-01-01', '2026-01-31', null);
  assert.equal(rep.total, 123.45);
  assert.equal(rep.byName[0].name, 'وقود بعد إعادة التسمية');
});

test('static wiring: matrix surfaces, triple naming, standalone expenses, no bare labels', () => {
  for (const fn of ['acctClientLedger', 'acctDelegateLedger', 'acctProductLedger',
                    'acctAging', 'acctFinancierLedger', 'acctCashLedger'])
    assert.ok(html.includes(fn), fn + ' wired');
  for (const gen of ['showStatement', 'showLastInv', 'genDaily', 'genMonthly', 'genClRep',
                     'genDlRep', 'genRouteRep', 'genLastInvRep', 'genBs', 'genPerfRep',
                     'genOverdue', 'genClientSettleRep', 'genBalance', 'genReturnsRep',
                     'genSplitRep', 'refreshDash', 'checkOverdueAlert'])
    assert.ok(html.includes('function ' + gen) || html.includes('async function ' + gen), gen);
  assert.match(html, /id="page-expenses"/);
  assert.match(html, /id="sb-expenses"/);
  assert.match(html, /expenses:\(\)=>\{ acctRenderPage\(\); \}/);
  assert.match(html, /id="rpanel-expensesrep"/);
  assert.match(html, />إضافة صنف<\/button>/);
  assert.ok(html.includes('مرتجعات إجمالية'));
  assert.ok(html.includes('مرتجعات مخصومة من الرصيد'));
  assert.ok(html.includes('مسترد نقدًا'));
  assert.ok(!html.includes('<th>صافي المرتجعات</th>'), 'no bare net-returns figure label');
  assert.ok(!html.includes('<th>المرتجعات</th>'), 'no bare returns figure label');
  assert.match(html, /dlCommission[\s\S]{0,400}paid:/, 'dlCommission.paid exists');
  assert.match(html, /rr-condition/, 'return condition select');
  assert.match(html, /finTxMethod/, 'financier payment method');
  assert.match(html, /invMethod/, 'invoice payment method');
  assert.match(html, /retMethod/, 'return refund method');
  assert.ok(html.includes('غير مصرح لي أن أتكلم فيها'),
    'assistant directs to locked profits page only');
});
