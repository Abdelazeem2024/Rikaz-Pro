import test from 'node:test';
import { APP_VERSION } from '../app-version.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const rust = fs.readFileSync(path.join(root, 'src-tauri', 'src', 'main.rs'), 'utf8').replace(/\r\n/g,'\n');

// faithful stubs of the app helpers the pure core depends on
const n2 = v => { const x = Number(v); if (!Number.isFinite(x)) return 0;
  return Math.sign(x) * Math.round((Math.abs(x) + Number.EPSILON) * 100) / 100; };
const isoDate = v => { if (!v) return null; const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) { const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return (d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3]) ? s.slice(0, 10) : null; }
  m = s.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (m) { const d = new Date(+m[3], +m[2] - 1, +m[1]);
    return (d.getFullYear() === +m[3] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[1])
      ? `${m[3]}-${m[2]}-${m[1]}` : null; }
  return null; };
const retNet = r => n2(n2(r && r.total) - n2(r && r.cashRefunded));
const adjNet = a => { const v = n2(a && a.amount); return a && a.kind === 'increase' ? n2(-v) : v; };

const coreSrc = html.split('/*B25-CORE-START*/')[1].split('/*B25-CORE-END*/')[0];
const core = new Function('n2', 'isoDate', 'retNet', 'adjNet',
  coreSrc + `; return {acctId,acctSameId,acctValidateDoc,acctLastSale,acctConsumptionProblems,
  acctRefundable,acctCommission,acctFifoOpen,acctPeriodLedger,acctClientLedger,acctExpensesReport,
  acctSupplierLedger,acctInventory,acctCashLedger,acctFinSettlementProblems,acctFinTxCap,
  acctQuarantine,acctFrozenTotals,acctSplitExact,acctCsvSafe,acctCsvItems,acctSnapshots,
  acctEditGuardProblems,ACCT_STORES};`)(n2, isoDate, retNet, adjNet);

const inv = (id, clientId, date, items, paid = 0, extra = {}) => ({
  id, num: id, clientId, date, items, paid,
  net: n2(items.reduce((s, i) => s + n2(i.total), 0)), ...extra });
const line = (prodId, qty, price, cost, extra = {}) => ({
  prodId, prodName: 'P' + prodId, qty, price, cost, total: n2(qty * price), ...extra });
const ret = (id, clientId, date, items, cashRefunded = 0, extra = {}) => ({
  id, num: id, clientId, date, items, cashRefunded,
  total: n2(items.reduce((s, i) => s + n2(i.total), 0)), ...extra });

test('600 example exact as returns/cash correctness (owner: no cost, no profit)', () => {
  const sale = inv(1, 5, '2026-01-01', [line(9, 5, 300, undefined)], 1500);
  const last = core.acctLastSale([sale], 5, 9, '2026-01-02');
  assert.equal(last.price, 300); assert.equal('cost' in last, false);
  const r = ret(2, 5, '2026-01-02', [line(9, 2, last.price, undefined)], 600);
  assert.deepEqual(core.acctConsumptionProblems([sale], [r], [], { today: '2026-01-02' }), []);
  const led = core.acctClientLedger({ clients: [{ id: 5, name: 'c' }], invoices: [sale], returns: [r] },
    { bl: 'history' });
  assert.equal(led.total.returnsGross, 600);
  assert.equal(led.total.cashRefund, 600);
  assert.equal(led.total.retDeducted, 0);
  assert.equal(led.total.netSales, 900);
  assert.equal(led.total.closing, 0);
});

test('mixed linked+unlinked cap, backdating, cross-client, product mismatch', () => {
  const sale = inv(1, 5, '2026-01-01', [line(9, 10, 100, 50)], 1000);
  const linked = ret(2, 5, '2026-02-01', [line(9, 6, 100, 50, { invoiceId: 1, itemIndex: 0 })]);
  const unlinked = ret(3, 5, '2026-02-02', [line(9, 6, 100, 50)]);
  assert.ok(core.acctConsumptionProblems([sale], [linked, unlinked], [], { today: '2026-02-02' }).length,
    '6 linked + 6 unlinked > 10 sold must refuse');
  const march = ret(4, 5, '2026-03-01', [line(9, 10, 100, 50)]);
  const feb = ret(5, 5, '2026-02-01', [line(9, 10, 100, 50)]);
  assert.ok(core.acctConsumptionProblems([sale], [march, feb], [], { today: '2026-03-01' }).length,
    'backdated return cannot bypass later returns already in the book');
  const cross = ret(6, 7, '2026-02-01', [line(9, 1, 100, 50, { invoiceId: 1, itemIndex: 0 })]);
  assert.ok(core.acctConsumptionProblems([sale], [cross], [], { today: '2026-02-01' })
    .some(x => x.includes('عميل آخر')));
  const mismatch = ret(7, 5, '2026-02-01', [line(8, 1, 100, 50, { invoiceId: 1, itemIndex: 0 })]);
  assert.ok(core.acctConsumptionProblems([sale], [mismatch], [], { today: '2026-02-01' }).length);
  const never = ret(8, 5, '2026-02-01', [line(77, 5, 100, 50)]);
  assert.ok(core.acctConsumptionProblems([sale], [never], [], { today: '2026-02-01' }).length,
    'never-sold without reason refused');
  const never2 = ret(9, 5, '2026-02-03', [line(77, 5, 100, 50)], 0, { exceptionReason: 'تصريح' });
  const never3 = ret(10, 5, '2026-02-04', [line(77, 6, 100, 50)], 0, { exceptionReason: 'تصريح' });
  assert.ok(core.acctConsumptionProblems([sale], [never2, never3], [], { today: '2026-02-04' }).length,
    'cumulative never-sold exception value capped by client sales (500+600 > 1000)');
});

test('cash cap global: paid 1000, loose refund 1000 + linked refund 1000 refused; collections raise cap', () => {
  const sale = inv(1, 5, '2026-01-01', [line(9, 20, 100, 50)], 1000);
  const loose = ret(2, 5, '2026-01-02', [line(9, 10, 100, 50)], 1000);
  const linked = ret(3, 5, '2026-01-03', [line(9, 10, 100, 50, { invoiceId: 1, itemIndex: 0 })], 1000);
  assert.ok(core.acctConsumptionProblems([sale], [loose, linked], [], { today: '2026-01-03' })
    .some(x => x.includes('نقد')));
  assert.equal(core.acctRefundable([sale], [loose], [], 5, '2026-01-03'), 0);
  const col = [{ id: 1, clientId: 5, date: '2026-01-02', amount: 500 }];
  assert.equal(core.acctRefundable([sale], [loose], col, 5, '2026-01-03'), 500);
});

test('FIFO: return cash split, overpayment covers later invoice, future return excluded', () => {
  const a = inv(1, 5, '2026-01-01', [line(9, 10, 100, 50)], 0);
  const r = ret(2, 5, '2026-01-02', [line(9, 3, 100, 50)], 100); // retNet 200
  const f1 = core.acctFifoOpen([a], [r], [], [], '2026-01-03', []);
  assert.equal(f1.rows[0].open, 800); assert.equal(f1.balance, 800);
  const b = inv(3, 5, '2026-01-05', [line(9, 5, 100, 50)], 0);
  const over = inv(4, 5, '2026-01-04', [line(9, 1, 100, 50)], 700);
  const f2 = core.acctFifoOpen([over, b], [], [], [], '2026-01-06', []);
  assert.equal(f2.balance, -100); assert.equal(f2.credit, 100);
  assert.ok(!f2.rows.find(x => x.id === 3), 'fully covered invoice leaves open rows');
  const future = ret(5, 5, '2026-12-01', [line(9, 10, 100, 50)]);
  const f3 = core.acctFifoOpen([a], [future], [], [], '2026-01-03', []);
  assert.equal(f3.balance, 1000, 'future return does not cover today debt');
});

test('commission: overpayment earns (owner 2026-12-25), cash-back clawback, next-period return, payable', () => {
  const dl = { id: 3, commRate: 10 };
  const small = inv(1, 5, '2026-01-01', [line(9, 1, 100, 50)], 1200, { delegateId: 3, commRate: 10 });
  assert.equal(core.acctCommission([small], [], [], dl, null, null, []).comm, 120); // paid 1200 on net 100
  const sale = inv(2, 5, '2026-01-01', [line(9, 10, 100, 50)], 1000, { delegateId: 3, commRate: 10 });
  const back = ret(3, 5, '2026-01-05', [line(9, 4, 100, 50, { invoiceId: 2, itemIndex: 0 })], 400,
    { delegateId: 3, commRate: 50 });
  assert.equal(core.acctCommission([sale], [back], [], dl, null, null, []).comm, 60,
    'retained 600 at invoice rate 10%, not return rate');
  const jan = core.acctCommission([sale], [back], [], dl, '2026-01-01', '2026-01-31', []);
  const febBack = ret(4, 5, '2026-02-02', [line(9, 2, 100, 50, { invoiceId: 2, itemIndex: 0 })], 200,
    { delegateId: 9, commRate: 10 });
  const feb = core.acctCommission([sale], [back, febBack], [], dl, '2026-02-01', '2026-02-28',
    [{ id: 1, delegateId: 3, date: '2026-01-20', amount: 60 }]);
  assert.equal(jan.comm, 60);
  assert.equal(feb.comm, -20, 'later return claws back in its own period, even under another delegate');
  assert.equal(feb.payable, -20, 'paid 60, accrued 40 -> 20 recoverable');
});

test('quantity-only inventory: damaged/sample do not restock, no value/cost', () => {
  const book = {
    products: [{ id: 9, name: 'P9' }], invoices: [inv(2, 5, '2026-01-04', [line(9, 5, 300, 60)], 0)],
    returns: [ret(3, 5, '2026-01-05', [line(9, 2, 300, 60)]),
              ret(4, 5, '2026-01-06', [line(9, 1, 300, 60)], 0, { condition: 'damaged' })],
    purchases: [
      { id: 1, supplierId: 1, date: '2026-01-01', kind: 'purchase', paid: 0, net: 1000,
        items: [line(9, 10, 100, 100)] },
      { id: 2, supplierId: 1, date: '2026-01-02', kind: 'purchase', paid: 0, net: 1000,
        items: [line(9, 10, 100, 100)] }],
    purchaseReturns: [{ id: 5, supplierId: 1, date: '2026-01-07', total: 200, cashRefunded: 0,
      items: [line(9, 2, 100, 100)] }],
    openings: [{ id: 6, openingType: 'inventory', prodId: 9, qty: 0, unitCost: 0, date: '2025-12-31', amount: 0 }],
  };
  const invState = core.acctInventory(book, null).byProduct.get('9');
  // 20 bought -5 sold +2 restocked -0 damaged -2 purchase return = 15
  assert.equal(invState.qty, 15);
  assert.equal('avgCost' in invState, false);
  assert.equal('value' in invState, false);
});

test('expenses totals only (no net-profit claim); supplier opening-stock debt', () => {
  const book = {
    invoices: [inv(1, 5, '2026-01-01', [line(9, 5, 300, 100)], 1500)],
    returns: [],
    adjustments: [{ id: 1, clientId: 5, date: '2026-01-02', amount: 200, kind: 'deduct', category: 'discount', reason: 'خصم' }],
    expenses: [{ id: 1, date: '2026-01-02', amount: 300, itemName: 'نقل' }],
    finSettlements: [{ id: 1, finId: 1, periodFrom: '2026-01-01', periodTo: '2026-01-31', profitDue: 50 }],
    purchases: [{ id: 1, supplierId: 7, date: '2026-01-01', kind: 'openingStock', paid: 0, net: 5000,
      items: [line(9, 50, 100, 100)] }],
    purchaseReturns: [], supplierPayments: [{ id: 1, supplierId: 7, date: '2026-01-03', amount: 1000 }],
    openings: [],
  };
  const exp = core.acctExpensesReport(book, '2026-01-01', '2026-01-31', null);
  assert.equal(exp.total, 300);
  assert.equal('net' in exp, false);
  const sup = core.acctSupplierLedger(7, book, null, null);
  assert.equal(sup.openingStock, 5000); assert.equal(sup.balance, 4000,
    'opening stock in supplier name is shop debt, never zero-balance');
});

test('period ledger + cash drawer foot; edit/delete guard names breakage', () => {
  const book = {
    invoices: [inv(1, 5, '2026-01-05', [line(9, 10, 100, 50)], 400)],
    returns: [ret(2, 5, '2026-01-06', [line(9, 3, 100, 50)], 100)],
    adjustments: [{ id: 1, clientId: 5, date: '2026-01-06', amount: 50, kind: 'deduct', category: 'discount', reason: 'x' }],
    collections: [{ id: 1, clientId: 5, date: '2026-01-07', amount: 200, method: 'cash' }],
    openings: [{ id: 1, openingType: 'client', clientId: 5, date: '2026-01-01', amount: 300 }],
    expenses: [{ id: 1, date: '2026-01-07', amount: 80, method: 'cash', itemName: 'نقل' }],
    purchases: [], purchaseReturns: [], supplierPayments: [], commissionPayments: [],
    finTransactions: [], finSettlements: [],
  };
  const per = core.acctPeriodLedger(book, '2026-01-01', '2026-01-31');
  assert.equal(per.opening + per.movement, per.closing);
  assert.equal(per.closing, 300 + 1000 - 400 - 200 - 200 - 50);
  const cash = core.acctCashLedger(book, '2026-01-01', '2026-01-31');
  assert.equal(cash.balance, 400 + 200 - 100 - 80);
  const before = { invoices: [inv(1, 5, '2026-01-01', [line(9, 10, 100, 50)], 1000)],
    returns: [ret(2, 5, '2026-01-02', [line(9, 10, 100, 50)], 1000)], collections: [] };
  const afterEdit = { invoices: [inv(1, 5, '2026-01-01', [line(9, 1, 100, 50)], 1000)],
    returns: before.returns, collections: [] };
  assert.ok(core.acctEditGuardProblems(before, afterEdit, { today: '2026-01-02' }).length);
  const afterDelete = { invoices: [], returns: before.returns, collections: [] };
  assert.ok(core.acctEditGuardProblems(before, afterDelete, { today: '2026-01-02' }).length);
});

test('validateDoc all kinds: zero return price, header!=lines, bogus adjustment, future/closed, rates', () => {
  const ctx = { today: '2026-01-10', closedThrough: '2025-12-31' };
  assert.ok(core.acctValidateDoc('return', ret(1, 5, '2026-01-05', [line(9, 1, 0, 50)]), ctx).length);
  assert.deepEqual(core.acctValidateDoc('return',
    ret(1, 5, '2026-01-05', [line(9, 1, 0, 50)], 0, { condition: 'damaged' }), ctx), []);
  const badTotal = inv(1, 5, '2026-01-05', [line(9, 2, 100, 50)]); badTotal.net = 999;
  assert.ok(core.acctValidateDoc('invoice', badTotal, ctx).length);
  assert.ok(core.acctValidateDoc('adjustment',
    { clientId: 5, date: '2026-01-05', amount: -5, kind: 'bogus', reason: 'x' }, ctx).length);
  assert.ok(core.acctValidateDoc('invoice', inv(1, 5, '2026-02-01', [line(9, 1, 100, 50)]), ctx).length,
    'future refused');
  assert.ok(core.acctValidateDoc('invoice', inv(1, 5, '2025-12-01', [line(9, 1, 100, 50)]), ctx).length,
    'closed period refused');
  assert.ok(core.acctValidateDoc('delegate', { name: 'x', commRate: 150 }, ctx).length);
  assert.ok(core.acctValidateDoc('product', { name: 'x', price: -1, costPrice: 5 }, ctx).length);
  assert.ok(core.acctValidateDoc('expense', { date: '2026-01-05', amount: 10 }, ctx).length,
    'expense item required');
});

test('ID normalization, frozen totals, CSV safety, exact split, financier guards', () => {
  const sale = inv(1, '5', '2026-01-01', [line('9', 5, 300, undefined)], 1500);
  const r = ret(2, 5, '2026-01-02', [line(9, 2, 300, undefined)]);
  assert.equal(core.acctClientLedger({ clients: [{ id: 5, name: 'c' }], invoices: [sale], returns: [r] },
    { bl: 'history' }).total.netSales, 900);
  assert.equal(core.acctFifoOpen([sale], [r], [], [], null, []).balance, -600);
  const frozen = core.acctFrozenTotals(
    [{ id: 1, blacklisted: true }, { id: 2, blacklisted: true }, { id: 3 }],
    new Map([['1', 500], ['2', -200], ['3', 999]]));
  assert.deepEqual(frozen, { debit: 500, credit: 200, net: 300, count: 2 });
  assert.equal(core.acctCsvSafe('  =SUM(A1)'), "'  =SUM(A1)");
  assert.equal(core.acctCsvSafe('-50'), '-50');
  assert.ok(!core.acctCsvItems([{ prodName: '<b>x</b>', qty: 1, price: 2, total: 2 }]).includes('&lt;'));
  assert.deepEqual(core.acctSplitExact(10, [33.33, 33.33, 33.34]), [3.33, 3.33, 3.34]);
  const settles = [{ id: 1, finId: 1, periodFrom: '2026-01-01', periodTo: '2026-01-31', profitDue: 10 },
                   { id: 2, finId: 1, periodFrom: '2026-03-01', periodTo: '2026-03-31', profitDue: 10 }];
  assert.ok(core.acctFinSettlementProblems(settles,
    { finId: 1, periodFrom: '2026-01-15', periodTo: '2026-02-15', profitDue: 1 }, { today: '2026-04-01' }).length,
    'overlap against ALL settlements, not only last');
  assert.ok(core.acctFinSettlementProblems([], { finId: 1, profitDue: 1 }, {}).length, 'period mandatory');
  const txs = [{ id: 1, finId: 1, type: 'deposit', amount: 1000 }];
  assert.ok(core.acctFinTxCap(txs, [], { finId: 1, type: 'adjustment', amount: 1500, sign: -1 }).problems.length);
  assert.deepEqual(core.acctFinTxCap(txs, [],
    { finId: 1, type: 'adjustment', amount: 1500, sign: -1, reason: 'تصحيح' }).problems, []);
});

test('quarantine names legacy violations, never deletes', () => {
  const book = {
    clients: [{ id: 5, name: 'عميل' }], delegates: [], products: [{ id: 9, name: 'P9' }],
    invoices: [inv(1, 999, '2026-01-01', [line(9, 1, 100, 50)], 0)],
    returns: [ret(2, 5, '2026-01-02', [line(9, 5, 100, 50)])],
    adjustments: [], suppliers: [], purchases: [], purchaseReturns: [], expenses: [],
    collections: [], supplierPayments: [], commissionPayments: [], openings: [],
    finTransactions: [], finSettlements: [{ id: 1, finId: 1, profitDue: 10 }],
  };
  const q = core.acctQuarantine(book, {});
  assert.ok(q.length >= 3);
  assert.ok(q.every(x => x.includedInTotals === true && x.rule));
});

test('randomized small run vs independent model', () => {
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const invoices = [], returns = [], collections = [];
  let modelBalance = 0, modelNetSales = 0, modelCash = 0;
  let day = 1;
  const date = () => '2026-01-' + String(Math.min(28, day)).padStart(2, '0');
  for (let i = 0; i < 40; i++) {
    day += 1;
    const qty = 1 + Math.floor(rnd() * 5), price = 100, cost = 60;
    const paid = Math.floor(rnd() * qty * price);
    invoices.push(inv(100 + i, 5, date(), [line(9, qty, price, cost)], paid,
      { delegateId: 3, commRate: 10 }));
    modelBalance = n2(modelBalance + qty * price - paid);
    modelNetSales = n2(modelNetSales + qty * price);
    modelCash = n2(modelCash + paid);
    if (i % 4 === 3) {
      const rq = 1, cash = Math.min(50, modelCash);
      returns.push(ret(200 + i, 5, date(), [line(9, rq, price, cost)], cash, { delegateId: 3, commRate: 10 }));
      modelBalance = n2(modelBalance - (rq * price - cash));
      modelNetSales = n2(modelNetSales - rq * price);
      modelCash = n2(modelCash - cash);
    }
    if (i % 5 === 4) {
      collections.push({ id: 300 + i, clientId: 5, delegateId: 3, date: date(), amount: 70, method: 'cash' });
      modelBalance = n2(modelBalance - 70); modelCash = n2(modelCash + 70);
    }
  }
  const fifo = core.acctFifoOpen(invoices, returns, [], collections, null, []);
  assert.equal(fifo.balance, modelBalance);
  assert.equal(core.acctClientLedger({ clients: [{ id: 5, name: 'c' }], invoices, returns },
    { bl: 'history' }).total.netSales, modelNetSales);
  const cash = core.acctCashLedger({ invoices, returns, collections, expenses: [], purchases: [],
    purchaseReturns: [], supplierPayments: [], commissionPayments: [], openings: [],
    finTransactions: [] }, null, null);
  assert.equal(cash.balance, modelCash);
  const comm = core.acctCommission(invoices, returns, collections, { id: 3, commRate: 10 }, null, null, []);
  assert.ok(comm.comm >= 0 && comm.comm <= n2(Math.max(0, modelCash) * 0.1) + 0.01,
    'commission never exceeds 10% of retained collected cash');
  assert.deepEqual(core.acctConsumptionProblems(invoices, returns, collections, { today: '2026-12-31' }), []);
});

test('static guards: stores in JS+Rust, format v12, app 1.1.90, page + guards wired', () => {
  for (const st of ['suppliers', 'purchases', 'purchaseReturns', 'expenses', 'expenseItems',
                    'collections', 'supplierPayments', 'commissionPayments', 'openings']) {
    assert.ok(html.includes(`'${st}'`), st + ' in page');
    assert.ok(rust.includes(`"${st}"`), st + ' in Rust allowlist');
  }
  assert.ok(html.includes('BACKUP_FORMAT_VERSION = 13'));
  assert.ok(html.includes("APP_VERSION = '"+APP_VERSION+"'"));
  assert.ok(html.includes('id="page-accounting"'));
  assert.ok(html.includes('acctAddExpenseItem') && html.includes('>إضافة صنف</button>'));
  assert.ok(html.includes('deleteFinSettlement'));
  assert.ok(html.includes('acctConsumptionProblems') && html.includes('acctEditGuardProblems'));
  assert.ok(html.includes('id="page-profits"') && html.includes('id="profCostBox"'), 'owner 2026-12-26 profits page + optional cost');
  assert.ok(!html.includes('id="rpanel-profitrep"'), 'profits not inside reports');
  assert.ok(html.includes('id="page-expenses"'), 'standalone expenses page');
  const dash = html.split('id="page-dashboard"')[1].split('id="page-invoice"')[0];
  assert.ok(!dash.includes('صافي الربح'), 'net profit never on home');
  assert.ok(/wrapped=async function/.test(html), 'print stamp after async success');
});
