// B9 independent adversarial review: attacks against B1-B8, randomized run vs an
// independent model, and a full-workday simulation with linked hand-checked numbers.
// Every "break" asserted here was first reproduced against the pre-B9 tree and fixed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const require = createRequire(import.meta.url);
const lic = require(path.join(root, 'license.cjs'));

const n2 = v => { const x = Number(v); if (!Number.isFinite(x)) return 0;
  return Math.sign(x) * Math.round((Math.abs(x) + Number.EPSILON) * 100) / 100; };
const isoDate = v => { if (!v) return null; const s = String(v).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null; const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return (d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3]) ? s.slice(0, 10) : null; };
const retNet = r => { const t = n2(r.total); return n2(t - Math.min(Math.max(n2(r.cashRefunded || 0), 0), t)); };
const adjNet = a => { const v = n2(a.amount); return a && a.kind === 'increase' ? n2(-v) : v; };

const coreSrc = html.split('/*B25-CORE-START*/')[1].split('/*B25-CORE-END*/')[0];
const C = new Function('n2', 'isoDate', 'retNet', 'adjNet', coreSrc +
  `;return{acctValidateDoc,acctLastSale,acctConsumptionProblems,acctRefundable,acctClientLedger,acctExpensesReport,
   acctCommission,acctFifoOpen,acctPeriodLedger,acctSupplierLedger,acctInventory,
   acctCashLedger,acctEditGuardProblems,acctQuarantine};`)(n2, isoDate, retNet, adjNet);
const b1Src = html.split('/*B1-CORE-START*/')[1].split('/*B1-CORE-END*/')[0];
const B1 = new Function(b1Src +
  ';return{B1_STORES,B1_EXTRA_STORES,B1_LOCAL_KEYS,B1_DEVICE_SETTINGS,b1ValidateBackup,b1SanitizeSettings,b1Counters,b1Diff};')();
const b67Src = html.split('/*B67-CORE-START*/')[1].split('/*B67-CORE-END*/')[0];
const B67 = new Function(b67Src +
  ';return{licTrialDaysLeft,licBannerText,licPrepareMessage,copyTextVerified,notifyBadgeCount,lowStockList,pruneKeepLastTwo,UPDATE_MSG,updateManualText};')();
const b8Src = html.split('/*B8-CORE-START*/')[1].split('/*B8-CORE-END*/')[0];
const B8 = new Function(b8Src + ';return{asstAnswer,asstNorm};')();
const annSrc = html.split('const ANN_EVERY=')[1].split('let _annBusy')[0];
const ANN = new Function('RikazLicShim', 'UPDATE_CONFIG',
  'const ANN_EVERY=6*60*60*1000;' + annSrc + ';return{annSignedText,annParseFeed,annVerify};')(
  { Buf: Buffer, ed25519Verify: (sig, msg, pub) => crypto.verify(null, msg,
      crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), pub]), format: 'der', type: 'spki' }), sig) },
  { feedUrl: '', publicKey: '', announceUrl: 'https://ann.example.test/announcements.json', announcePublicKey: '' });

const inv = (id, cl, d, items, paid = 0, x = {}) => ({ id, num: id, clientId: cl, date: d, items, paid,
  net: n2(items.reduce((s, i) => s + n2(i.total), 0)), ...x });
const line = (p, q, pr, c, x = {}) => ({ prodId: p, prodName: 'P' + p, qty: q, price: pr, cost: c, total: n2(q * pr), ...x });
const ret = (id, cl, d, items, cash = 0, x = {}) => ({ id, num: id, clientId: cl, date: d, items, cashRefunded: cash,
  total: n2(items.reduce((s, i) => s + n2(i.total), 0)), ...x });
const clone = v => JSON.parse(JSON.stringify(v));

// ───────────────────────── accounting attacks ─────────────────────────
test('B9 accounting: exception pools cannot stack; caps hold mixed/backdate/cross-period/cross-client', () => {
  const sale = inv(1, 5, '2026-01-01', [line(9, 10, 100, 50)], 1000);
  // BREAK (fixed): legacy no-code 1000 + never-sold 1000 each passed under separate caps
  const stacked = C.acctConsumptionProblems([sale], [
    ret(2, 5, '2026-01-02', [{ prodName: 'x', qty: 10, price: 100, cost: 50, total: 1000 }], 0,
      { legacyNoCode: true, exceptionReason: 'سبب' }),
    ret(3, 5, '2026-01-03', [line(77, 10, 100, 50)], 0, { exceptionReason: 'سبب' })],
    [], { today: '2026-01-03' });
  assert.ok(stacked.length, 'combined exceptions 2000 > client sales 1000 must refuse');
  // holds: mixed linked+unlinked, backdated, cross-client, cross-period cash
  assert.ok(C.acctConsumptionProblems([sale], [
    ret(2, 5, '2026-02-01', [line(9, 6, 100, 50, { invoiceId: 1, itemIndex: 0 })]),
    ret(3, 5, '2026-02-02', [line(9, 6, 100, 50)])], [], { today: '2026-02-02' }).length);
  assert.ok(C.acctConsumptionProblems([sale], [
    ret(2, 5, '2026-03-01', [line(9, 10, 100, 50)]),
    ret(3, 5, '2026-02-01', [line(9, 10, 100, 50)])], [], { today: '2026-03-01' }).length,
    'backdated return sees the later return already in the book');
  assert.ok(C.acctConsumptionProblems([sale],
    [ret(2, 7, '2026-02-01', [line(9, 1, 100, 50, { invoiceId: 1, itemIndex: 0 })])],
    [], { today: '2026-02-01' }).length, 'cross-client linked return refused');
  assert.ok(C.acctConsumptionProblems([sale], [
    ret(2, 5, '2026-01-02', [line(9, 10, 100, 50)], 1000),
    ret(3, 5, '2027-01-02', [line(9, 10, 100, 50)], 1000)], [], { today: '2027-01-02' }).length,
    'cross-period quantity+cash caps still bind');
  // price-above-sale without reason refused even when value cap would pass
  assert.ok(C.acctConsumptionProblems([sale],
    [ret(2, 5, '2026-01-02', [line(9, 1, 500, 50)])], [], { today: '2026-01-02' }).length);
});

test('B9 accounting: 600 exact as returns/cash (no cost/profit); damaged classification', () => {
  const sale = inv(1, 5, '2026-01-01', [line(9, 5, 300, undefined)], 1500);
  const last = C.acctLastSale([sale], 5, 9, '2026-01-02');
  assert.equal(last.price, 300); assert.equal('cost' in last, false);
  const r = ret(2, 5, '2026-01-02', [line(9, 2, last.price, undefined)], 600);
  const led = C.acctClientLedger({ clients: [{ id: 5, name: 'c' }], invoices: [sale], returns: [r] },
    { bl: 'history' });
  assert.equal(led.total.returnsGross, 600);
  assert.equal(led.total.cashRefund, 600);
  assert.equal(led.total.retDeducted, 0);
  assert.equal(led.total.netSales, 900);
  assert.equal(led.total.closing, 0);
  // damaged zero-price: balance unchanged, no restock; damaged paid: cash leaves, balance unchanged
  const dmg = ret(3, 5, '2026-01-02', [line(9, 2, 0, undefined)], 0, { condition: 'damaged' });
  assert.equal(C.acctFifoOpen([sale], [dmg], [], [], null, []).balance, 0);
  const dmgPaid = ret(4, 5, '2026-01-02', [line(9, 2, 300, undefined)], 600, { condition: 'damaged' });
  assert.equal(C.acctFifoOpen([sale], [dmgPaid], [], [], null, []).balance, 0);
  const invState = C.acctInventory({ products: [{ id: 9, name: 'P9' }], invoices: [sale],
    returns: [dmg], purchases: [], purchaseReturns: [], openings: [] }, null);
  assert.equal(invState.byProduct.get('9').qty, -5, 'damaged return does not restock');
  // cross-period returns gross lands in its own period
  const febRet = ret(7, 5, '2026-02-02', [line(9, 2, 300, undefined)]);
  const jan = C.acctClientLedger({ clients: [{ id: 5, name: 'c' }], invoices: [sale], returns: [febRet] },
    { from: '2026-01-01', to: '2026-01-31', bl: 'history' });
  const feb = C.acctClientLedger({ clients: [{ id: 5, name: 'c' }], invoices: [sale], returns: [febRet] },
    { from: '2026-02-01', to: '2026-02-28', bl: 'history' });
  assert.equal(jan.total.returnsGross, 0);
  assert.equal(feb.total.returnsGross, 600);
});

test('B9 accounting: commission cannot double-count or claw back another client', () => {
  const iA = inv(1, 5, '2026-01-01', [line(9, 10, 100, 50)], 0, { delegateId: 3, commRate: 10 });
  const iB = inv(2, 5, '2026-01-02', [line(9, 10, 100, 50)], 0, { delegateId: 4, commRate: 10 });
  const col = [{ id: 1, clientId: 5, date: '2026-01-03', amount: 1000 }]; // no delegate
  // BREAK (fixed): both delegates earned 100 on the same 1000
  const a = C.acctCommission([iA, iB], [], col, { id: 3, commRate: 10 }, null, null, []).comm;
  const b = C.acctCommission([iA, iB], [], col, { id: 4, commRate: 10 }, null, null, []).comm;
  assert.equal(a + b, 100, 'one collection earns commission once (FIFO to oldest invoice)');
  assert.equal(a, 100); assert.equal(b, 0);
  // BREAK (fixed): explicit allocation to A was FIFO-reallocated to B
  const col2 = [{ id: 1, clientId: 5, delegateId: 4, date: '2026-01-03', amount: 1000,
    allocations: [{ invoiceId: 1, amount: 1000 }] }];
  // OWNER 2026-12-23: the collector earns — delegate 4 collected against
  // delegate 3's invoice, so 4 earns 100 and 3 earns nothing on it.
  assert.equal(C.acctCommission([iA, iB], [], col2, { id: 4, commRate: 10 }, null, null, []).comm, 100,
    'collector earns on explicitly allocated money');
  assert.equal(C.acctCommission([iA, iB], [], col2, { id: 3, commRate: 10 }, null, null, []).comm, 0,
    'seller earns nothing on money another delegate collected');
  // BREAK (fixed): other-client return clawed back this client's invoice
  const paid = inv(1, 5, '2026-01-01', [line(9, 10, 100, 50)], 1000, { delegateId: 3, commRate: 10 });
  const other = ret(9, 99, '2026-01-05', [line(9, 5, 100, 50)], 500, { delegateId: 3 });
  assert.equal(C.acctCommission([paid], [other], [], { id: 3, commRate: 10 }, null, null, []).comm, 100);
  // owner 2026-12-25: overpayment earns commission; payable after payment
  const over = inv(1, 5, '2026-01-01', [line(9, 1, 100, 50)], 1200, { delegateId: 3, commRate: 10 });
  const oc = C.acctCommission([over], [], [], { id: 3, commRate: 10 }, null, null,
    [{ id: 1, delegateId: 3, date: '2026-01-02', amount: 4 }]);
  assert.equal(oc.comm, 120); assert.equal(oc.payable, 116);
});

test('B9 accounting: supplier cash-back + period opening, P&L legacy discount, inventory negative named', () => {
  const book = { purchases: [{ id: 1, supplierId: 7, date: '2026-01-01', kind: 'purchase', paid: 0, net: 1000,
      items: [line(9, 10, 100, 100)] }],
    purchaseReturns: [{ id: 2, supplierId: 7, date: '2026-01-02', total: 200, cashRefunded: 200,
      items: [line(9, 2, 100, 100)] }], supplierPayments: [], openings: [] };
  // BREAK (fixed): cash-refunded purchase return also reduced the debt (800, true 1000)
  assert.equal(C.acctSupplierLedger(7, book, null, null).balance, 1000);
  // BREAK (fixed): February view showed opening/balance 0 for a January debt
  const feb = C.acctSupplierLedger(7, { ...book, purchaseReturns: [] }, '2026-02-01', '2026-02-28');
  assert.equal(feb.opening, 1000); assert.equal(feb.balance, 1000);
  // legacy adjustment kind:'discount' still moves the client balance; expenses total only
  const led = C.acctClientLedger({ clients: [{ id: 5, name: 'c' }],
    invoices: [inv(1, 5, '2026-01-01', [line(9, 5, 300, undefined)], 1500)], returns: [],
    adjustments: [{ id: 1, clientId: 5, date: '2026-01-02', amount: 200, kind: 'discount' }] },
    { bl: 'history' });
  assert.equal(led.total.adjNet, 200);
  assert.equal(led.total.closing, -200);
  assert.equal(C.acctExpensesReport({ expenseItems: [],
    expenses: [{ id: 1, date: '2026-01-02', amount: 300, itemName: 'نقل' }] },
    null, null, null).total, 300);
  // sell-before-buy: intermediate negative stock named even after later purchase covers it
  const invState = C.acctInventory({ invoices: [inv(1, 5, '2026-01-01', [line(9, 5, 300, 60)])], returns: [],
    purchases: [{ id: 1, supplierId: 1, date: '2026-01-02', kind: 'purchase', paid: 0, net: 1000,
      items: [line(9, 10, 100, 100)] }], purchaseReturns: [], openings: [] }, null);
  assert.equal(invState.byProduct.get('9').qty, 5);
  assert.ok(invState.problems.some(x => x.includes('وسيط')), 'intermediate negative named');
});

test('B9 accounting: edit/delete/cancel guards for every operation class', () => {
  const sale = inv(1, 5, '2026-01-01', [line(9, 10, 100, 50)], 1000);
  const r = ret(2, 5, '2026-01-02', [line(9, 10, 100, 50)], 1000);
  const before = { invoices: [sale], returns: [r], collections: [] };
  // cancel = no change = no problems, numbers identical
  assert.deepEqual(C.acctEditGuardProblems(before, clone(before), { today: '2026-01-02' }), []);
  // edit qty down / delete invoice / edit paid down / move client: all refused by guard
  for (const after of [
    { invoices: [inv(1, 5, '2026-01-01', [line(9, 1, 100, 50)], 1000)], returns: [r], collections: [] },
    { invoices: [], returns: [r], collections: [] },
    { invoices: [inv(1, 5, '2026-01-01', [line(9, 10, 100, 50)], 0)], returns: [r], collections: [] },
    { invoices: [inv(1, 7, '2026-01-01', [line(9, 10, 100, 50)], 1000)], returns: [r], collections: [] },
  ]) assert.ok(C.acctEditGuardProblems(before, after, { today: '2026-01-02' }).length);
  // deleting the return itself restores balance exactly
  assert.equal(C.acctFifoOpen([sale], [], [], [], null, []).balance, 0);
  // validateDoc: future, closed period, zero return price, negative opening inventory
  const ctx = { today: '2026-01-10', closedThrough: '2025-12-31' };
  assert.ok(C.acctValidateDoc('expense', { date: '2026-02-01', amount: 5, itemName: 'x' }, ctx).length);
  assert.ok(C.acctValidateDoc('collection', { date: '2025-12-01', amount: 5, clientId: 5 }, ctx).length);
  assert.deepEqual(C.acctValidateDoc('opening', { date: '2026-01-05', openingType: 'inventory', qty: -3 }, ctx), [],
    'negative stock adjustment is named, quantity only');
  assert.ok(C.acctValidateDoc('opening', { date: '2026-01-05', openingType: 'inventory', qty: 0 }, ctx).length);
  // credit opening is legitimate (UI-creatable) and must validate + import
  assert.deepEqual(C.acctValidateDoc('opening',
    { date: '2026-01-05', openingType: 'client', clientId: 5, amount: -250 }, ctx), []);
});

// ───────────────────── full-workday simulation ─────────────────────
test('B9 full-workday simulation: linked numbers across every page', () => {
  const D = '2026-03-02';
  const book = {
    clients: [{ id: 5, name: 'أ' }, { id: 6, name: 'ب' }],
    products: [{ id: 9, name: 'P9' }, { id: 8, name: 'P8' }],
    delegates: [{ id: 3, commRate: 10 }], suppliers: [{ id: 7, name: 'مورد' }],
    invoices: [
      inv(1, 5, D, [line(9, 5, 300, 100)], 1000, { delegateId: 3, commRate: 10 }),
      inv(2, 6, D, [line(8, 4, 90, 40)], 0, { delegateId: 3, commRate: 10 }),
      inv(3, 5, D, [line(9, 2, 320, 100)], 640, { delegateId: 3, commRate: 10 })],
    returns: [ret(1, 5, D, [line(9, 2, 300, 100)], 200, { delegateId: 3, commRate: 10 })],
    adjustments: [{ id: 1, clientId: 5, date: D, amount: 50, kind: 'deduct', category: 'discount', reason: 'خصم' }],
    collections: [{ id: 1, clientId: 5, delegateId: 3, date: D, amount: 300, method: 'cash' },
                  { id: 2, clientId: 6, delegateId: 3, date: D, amount: 200, method: 'cash' }],
    purchases: [
      { id: 1, num: 1, supplierId: 7, date: D, kind: 'purchase', paid: 500, net: 2000, items: [line(9, 20, 100, 100)] },
      { id: 2, num: 2, supplierId: 7, date: D, kind: 'purchase', paid: 400, net: 400, items: [line(8, 10, 40, 40)] }],
    purchaseReturns: [{ id: 1, num: 1, supplierId: 7, date: D, total: 100, cashRefunded: 100,
      items: [line(9, 1, 100, 100)] }],
    expenses: [{ id: 1, date: D, amount: 150, itemName: 'نقل', method: 'cash' },
               { id: 2, date: D, amount: 200, itemName: 'إيجار', method: 'cash' }],
    supplierPayments: [{ id: 1, supplierId: 7, date: D, amount: 700, method: 'cash' }],
    commissionPayments: [{ id: 1, delegateId: 3, date: D, amount: 50, method: 'cash' }],
    openings: [{ id: 1, openingType: 'client', clientId: 5, date: '2026-03-01', amount: 500 },
               { id: 2, openingType: 'cash', date: '2026-03-01', amount: 1000, method: 'cash' }],
    finTransactions: [{ id: 1, finId: 1, date: D, type: 'deposit', amount: 5000, method: 'cash' }],
    finSettlements: [{ id: 1, finId: 1, periodFrom: '2026-03-01', periodTo: '2026-03-31', profitDue: 80 }],
  };
  const checks = [];
  const eq = (name, got, want) => checks.push([name, got, want, got === want]);
  const fifoA = C.acctFifoOpen(book.invoices.filter(i => i.clientId === 5), book.returns,
    book.adjustments, book.collections.filter(c => c.clientId === 5), null,
    book.openings.filter(o => o.openingType === 'client'));
  eq('client A balance 500+2140-1640-400-300-50', fifoA.balance, 250);
  const fifoB = C.acctFifoOpen(book.invoices.filter(i => i.clientId === 6), [], [],
    book.collections.filter(c => c.clientId === 6), null, []);
  eq('client B balance 360-200', fifoB.balance, 160);
  const ledAll = C.acctClientLedger(book, { bl: 'history' });
  eq('sales 1500+360+640', ledAll.total.sales, 2500);
  eq('returns gross', ledAll.total.returnsGross, 600);
  eq('net sales 2500-600', ledAll.total.netSales, 1900);
  const comm = C.acctCommission(book.invoices, book.returns, book.collections,
    { id: 3, commRate: 10 }, null, null, book.commissionPayments, book.clients,
    { openings: book.openings, adjustments: book.adjustments });
  eq('commission base paid1640, collection covers opening', comm.base, 1640);
  eq('commission 10%', comm.comm, 164);
  eq('commission payable 164-50', comm.payable, 114);
  eq('expenses total only', C.acctExpensesReport(book, '2026-03-01', '2026-03-31', null).total, 350);
  const cash = C.acctCashLedger(book, '2026-03-01', '2026-03-31');
  eq('cash drawer', cash.balance, 6040);
  const sup = C.acctSupplierLedger(7, book, null, null);
  eq('supplier balance 2400-0-900-700', sup.balance, 800);
  const invState = C.acctInventory(book, null);
  eq('P9 qty 20-7+2-1, no load return to warehouse (owner custody)', invState.byProduct.get('9').qty, 14);
  eq('P9 no value field', 'value' in invState.byProduct.get('9'), false);
  eq('P8 qty 10-4', invState.byProduct.get('8').qty, 6);
  const per = C.acctPeriodLedger(book, '2026-03-01', '2026-03-31');
  eq('period closing = A+B', per.closing, 410);
  eq('period opening+movement=closing', per.opening + per.movement, per.closing);
  eq('refundable A after day', C.acctRefundable(book.invoices, book.returns, book.collections, 5, D), 1640 + 300 - 200);
  eq('consumption clean', C.acctConsumptionProblems(book.invoices, book.returns, book.collections,
    { today: D }).length, 0);
  eq('quarantine clean-ish (no consumption rows)',
    C.acctQuarantine(book, { today: D }).filter(x => String(x.rule).includes('مرتجع')).length, 0);
  const passed = checks.filter(c => c[3]).length;
  console.log(`B9 workday simulation: ${passed}/${checks.length} linked checks`);
  for (const [name, got, want, ok] of checks) assert.ok(ok, `${name}: got ${got}, want ${want}`);
});

test('B9 randomized 300 ops vs independent model (balance/net-sales/cash/consumption)', () => {
  let seed = 20261222;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const invoices = [], returns = [], collections = [], expenses = [];
  const sold = new Map(), returned = new Map(), paidByClient = new Map(), refunded = new Map();
  let modelBalance = 0, modelNetSales = 0, modelCash = 0, id = 1;
  const key = (c, p) => c + '#' + p;
  for (let step = 0; step < 300; step++) {
    const day = new Date(Date.UTC(2026, 0, 1 + step)).toISOString().slice(0, 10); // monotonic
    const cl = 5 + Math.floor(rnd() * 3), prod = rnd() < 0.5 ? 9 : 8;
    const price = prod === 9 ? 300 : 90, cost = prod === 9 ? 100 : 40;
    const roll = rnd();
    if (roll < 0.55) {
      const qty = 1 + Math.floor(rnd() * 5);
      const paid = Math.floor(rnd() * (qty * price + 1));
      invoices.push(inv(id++, cl, day, [line(prod, qty, price, cost)], paid,
        { delegateId: 3, commRate: 10 }));
      sold.set(key(cl, prod), (sold.get(key(cl, prod)) || 0) + qty);
      paidByClient.set(cl, (paidByClient.get(cl) || 0) + paid);
      modelBalance = n2(modelBalance + qty * price - paid);
      modelNetSales = n2(modelNetSales + qty * price);
      modelCash = n2(modelCash + paid);
    } else if (roll < 0.75) {
      const avail = (sold.get(key(cl, prod)) || 0) - (returned.get(key(cl, prod)) || 0);
      if (avail <= 0) continue;
      const qty = 1 + Math.floor(rnd() * avail);
      const cashCap = (paidByClient.get(cl) || 0) - (refunded.get(cl) || 0);
      const cash = Math.min(Math.floor(rnd() * (qty * price + 1)), Math.max(0, cashCap));
      returns.push(ret(id++, cl, day, [line(prod, qty, price, cost)], cash, { delegateId: 3, commRate: 10 }));
      returned.set(key(cl, prod), (returned.get(key(cl, prod)) || 0) + qty);
      refunded.set(cl, (refunded.get(cl) || 0) + cash);
      modelBalance = n2(modelBalance - (qty * price - cash));
      modelNetSales = n2(modelNetSales - qty * price);
      modelCash = n2(modelCash - cash);
    } else if (roll < 0.9) {
      const amt = 10 + Math.floor(rnd() * 200);
      collections.push({ id: id++, clientId: cl, delegateId: 3, date: day, amount: amt, method: 'cash' });
      paidByClient.set(cl, (paidByClient.get(cl) || 0) + amt);
      modelBalance = n2(modelBalance - amt); modelCash = n2(modelCash + amt);
    } else {
      const amt = 5 + Math.floor(rnd() * 50);
      expenses.push({ id: id++, date: day, amount: amt, itemName: 'نقل', method: 'cash' });
      modelCash = n2(modelCash - amt);
    }
  }
  let fifoTotal = 0;
  for (const cl of [5, 6, 7]) {
    fifoTotal = n2(fifoTotal + C.acctFifoOpen(
      invoices.filter(i => i.clientId === cl), returns.filter(r => r.clientId === cl), [],
      collections.filter(c => c.clientId === cl), null, []).balance);
  }
  assert.equal(fifoTotal, modelBalance, 'FIFO total = independent model balance');
  assert.equal(C.acctClientLedger({ clients: [5, 6, 7].map(id => ({ id, name: 'c' + id })), invoices, returns },
    { bl: 'history' }).total.netSales, modelNetSales);
  const cash = C.acctCashLedger({ invoices, returns, collections, expenses, purchases: [],
    purchaseReturns: [], supplierPayments: [], commissionPayments: [], openings: [],
    finTransactions: [] }, null, null);
  assert.equal(cash.balance, modelCash);
  assert.deepEqual(C.acctConsumptionProblems(invoices, returns, collections, { today: '2026-12-31' }), []);
  const comm = C.acctCommission(invoices, returns, collections, { id: 3, commRate: 10 }, null, null, []);
  assert.ok(comm.comm >= 0 && comm.comm <= n2(Math.max(0, modelCash +
    expenses.reduce((s, e) => s + e.amount, 0)) * 0.1) + 0.01,
    'commission never exceeds 10% of retained collected cash');
  console.log(`B9 randomized: ${invoices.length} invoices, ${returns.length} returns, ` +
    `${collections.length} collections, ${expenses.length} expenses; balance ${modelBalance}, netSales ${modelNetSales}, cash ${modelCash}`);
});

// ───────────────────────── backup attacks ─────────────────────────
function seededBackup() {
  const logo = 'data:image/png;base64,' + Buffer.from('B9-LOGO-حرف-مميز').toString('base64');
  const d = { app: 'Rikaz Pro', version: 11, appVersion: '1.1.76', exportDate: '2026-12-22T00:00:00Z',
    settings: { companyName: 'شركة بذرة B9', invPrefix: 'B9', logo, customText: 'كل حرف وجملة وصورة',
      nextInvNum: 1003, seeded: true },
    clients: [{ id: 7, name: 'عميل <b>B9</b>', phone: '0100', route: 'خط "x"', delegateId: 3, notes: 'ملاحظة' }],
    products: [{ id: 9, name: 'صنف B9', itemType: 'مبيد', price: 300, costPrice: 100, stock: 14, minStock: 2 }],
    delegates: [{ id: 3, name: 'مندوب B9', commRate: 10 }],
    // paid>net client credit + credit opening: data the program itself creates
    invoices: [{ id: 'inv-b9', num: 1001, clientId: 7, delegateId: 3, date: '2026-12-01', refNum: 'REF-B9',
      net: 300, paid: 450, commRate: 10, items: [{ prodId: 9, prodName: 'صنف B9', qty: 1, price: 300, cost: 100, total: 300 }] }],
    returns: [{ id: 'ret-b9', num: 1, clientId: 7, date: '2026-12-02', total: 150, cashRefunded: 0,
      items: [{ prodId: 9, qty: 1, price: 150, cost: 100, total: 150 }] }],
    adjustments: [{ id: 'adj-b9', num: 1, clientId: 7, date: '2026-12-03', amount: 25, kind: 'discount', reason: 'خصم' }],
    financiers: [{ id: 'fin-b9', code: 'FIN-0050', name: 'ممول B9' }],
    finTransactions: [{ id: 'ftx-b9', finId: 'fin-b9', type: 'deposit', amount: 5000, date: '2026-12-01' }],
    finSettlements: [{ id: 'fst-b9', finId: 'fin-b9', periodFrom: '2026-12-01', periodTo: '2026-12-31', profitDue: 111 }],
    suppliers: [{ id: 4, name: 'مورد B9' }],
    purchases: [{ id: 'pur-b9', num: 1, supplierId: 4, date: '2026-12-01', net: 200, paid: 250,
      items: [{ prodId: 9, qty: 2, price: 100, total: 200 }] }],
    purchaseReturns: [{ id: 'pret-b9', num: 1, supplierId: 4, date: '2026-12-02', total: 100, cashRefunded: 100,
      items: [{ prodId: 9, qty: 1, price: 100, total: 100 }] }],
    expenses: [{ id: 'exp-b9', date: '2026-12-03', itemName: 'نقل B9', amount: 75, method: 'cash' }],
    expenseItems: [{ id: 1, name: 'نقل B9' }],
    collections: [{ id: 'col-b9', num: 1, clientId: 7, delegateId: 3, date: '2026-12-04', amount: 40, method: 'cash' }],
    supplierPayments: [{ id: 'spay-b9', supplierId: 4, date: '2026-12-05', amount: 30, method: 'cash' }],
    commissionPayments: [{ id: 'cpay-b9', delegateId: 3, date: '2026-12-06', amount: 10, method: 'cash' }],
    openings: [{ id: 'open-b9', openingType: 'client', clientId: 7, date: '2026-11-30', amount: -250 }],
    custodyMoves: [{ id: 'cust-b9', kind: 'load', delegateId: 3, prodId: 9, prodName: 'صنف B9', qty: 20, date: '2026-12-03', note: 'تحميل عهدة B9' }],
    reminders: [{ id: 'rem-seed', text: 'تذكير بذرة', at: 1798761600000, done: false, firedAt: null, createdAt: 123 }],
    extraStores: {
      license: [{ id: 'main', installId: 'A'.repeat(32), code: 'B9-LICENCE-CODE', activatedAt: 123, trialStart: 100 }],
      drafts: [{ id: 'current', clName: 'مسودة B9', items: [{ prodName: 'x' }] }],
      priceHistory: [{ id: 'ph-b9', prodId: 9, price: 300 }],
      counters: [{ id: 'nextInvNum', value: 1002 }],
      revocations: [{ id: 'main', entries: [] }], trashInvoices: [{ id: 'inv-trash-1', deletedAt: '2026-12-30T00:00:00.000Z', invoice: { id: 'inv-trash-1', num: 999, clientId: 7, date: '2026-12-29', net: 10, paid: 0, items: [{ prodId: 9, qty: 1, price: 10, total: 10 }] } }] },
    localState: {
      rikazLic_v1: JSON.stringify({ code: 'B9-LICENCE-CODE', installId: 'A'.repeat(32) }),
      rikazNotify_v1: JSON.stringify([{ key: 'b9-notify', title: 'تنبيه B9' }]),
      rosettaHCLog_v3: JSON.stringify([{ ok: true }]),
      rosettaDraft: JSON.stringify({ clName: 'مسودة B9' }) },
    quarantine: { rows: [{ store: 'invoices', id: 'bad1', data: '{corrupt' }], stores: {} } };
  d.counts = {};
  for (const st of B1.B1_STORES) d.counts[st] = d[st].length;
  for (const st of B1.B1_EXTRA_STORES) d.counts['extra:' + st] = d.extraStores[st].length;
  return d;
}

test('B9 backup: complete round-trip incl image/license/credit rows; legacy file keeps device secrets', () => {
  const file = seededBackup();
  assert.deepEqual(B1.b1ValidateBackup(clone(file)).errors, [],
    'own complete file (paid>net credit, credit opening, purchase advance) must validate');
  const device = { adminPassHash: 'device-hash', profitPassHash: 'device-profit',
    backupKey: 'f'.repeat(64), updateHighestSeen: '1.1.80', autoBackup: { dir: 'D:\\device' } };
  const settings = B1.b1SanitizeSettings(
    { ...file.settings, backupKey: 'e'.repeat(64), adminPassHash: 'planted', updateHighestSeen: '9.9.9' },
    device, true).settings;
  Object.assign(settings, B1.b1Counters(file));
  const sha = s => crypto.createHash('sha256').update(s).digest('hex');
  assert.equal(sha(settings.logo), sha(file.settings.logo), 'logo fingerprint identical');
  assert.equal(settings.companyName, 'شركة بذرة B9');
  assert.equal(settings.customText, 'كل حرف وجملة وصورة');
  assert.equal(settings.adminPassHash, 'device-hash');
  assert.equal(settings.backupKey, 'f'.repeat(64));
  assert.equal(settings.updateHighestSeen, '1.1.80', 'rollback state never planted by file');
  assert.equal(file.extraStores.license[0].code, 'B9-LICENCE-CODE', 'licence travels and applies');
  for (const st of B1.B1_STORES) assert.deepEqual(B1.b1Diff(file[st], clone(file[st]), st), [], st);
  assert.ok(B1.B1_DEVICE_SETTINGS.includes('updateHighestSeen'));
  // owner 2026-12-24: EVERY localStorage key travels, whatever its name
  assert.ok(html.includes('EVERY outside-DB key travels'),
    'export writes every local key');
});

test('B9 backup: corrupt/partial/old/planted cannot wipe or plant', () => {
  const cases = {
    'negative expense': d => { d.expenses[0].amount = -10000; },
    'negative supplier payment': d => { d.supplierPayments[0].amount = -5000; },
    'negative commission payment': d => { d.commissionPayments[0].amount = -5000; },
    'bogus finTx type+amount': d => { d.finTransactions[0].type = 'bogus'; d.finTransactions[0].amount = -5; },
    'negative fin settlement': d => { d.finSettlements[0].profitDue = -5000; },
    'delegate rate 999': d => { d.delegates[0].commRate = 999; },
    'product negatives': d => { d.products[0].price = -1; d.products[0].stock = -5; },
    'adjustment bogus kind': d => { d.adjustments[0].kind = 'bogus'; },
    'partial v11 missing priceHistory': d => { delete d.extraStores.priceHistory; },
    'partial v11 missing invoices': d => { delete d.invoices; },
    'partial v11 missing settings': d => { delete d.settings; },
    'partial v11 missing localState': d => { delete d.localState; },
    'duplicate id string/number': d => { d.clients.push({ id: '7', name: 'x' }); d.counts.clients = 2; },
    'xss id': d => { d.invoices[0].id = '1);alert(1);//'; },
    'svg logo': d => { d.settings.logo = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='; },
    'counts mismatch': d => { d.counts.clients = 99; },
    'unknown extra store': d => { d.extraStores.evil = [{ id: 1 }]; },
    'counters duplicate id': d => { d.extraStores.counters.push({ id: 'nextInvNum', value: 1 }); d.counts['extra:counters'] = 2; },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const d = seededBackup(); mutate(d);
    assert.ok(B1.b1ValidateBackup(d).errors.length > 0, name + ' must hard-fail');
  }
  // deep __proto__ via real JSON shape (own property), depth 45
  let deep = '{"__proto__":{"polluted":1}}';
  for (let i = 0; i < 45; i++) deep = '{"a":' + deep + '}';
  const d2 = seededBackup(); d2.settings.custom = JSON.parse(deep);
  assert.ok(B1.b1ValidateBackup(d2).errors.length > 0, 'deep danger key must hard-fail');
  assert.equal({}.polluted, undefined);
  // old v10 file without new stores: readable, absent stores keep device rows (no wipe)
  const old = seededBackup(); old.version = 10;
  for (const st of ['suppliers', 'purchases', 'purchaseReturns', 'expenses', 'expenseItems',
                    'collections', 'supplierPayments', 'commissionPayments', 'openings']) delete old[st];
  assert.deepEqual(B1.b1ValidateBackup(old).errors, [], 'v10 readable');
  assert.ok(html.includes('fileVer>BACKUP_FORMAT_VERSION'), 'future format refused in import');
  assert.ok(html.includes('data.app!==BACKUP_APP'), 'foreign app refused in import');
});

// ───────────────────── licensing / updates / announcements ─────────────────────
test('B9 licensing: DAYS/PERM/YEAR/TRIAL7, trial lock math, clipboard proof', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pub = publicKey.export({ type: 'spki', format: 'pem' });
  const MID = 'A'.repeat(32);
  const code = (type, expiry, issued = '20260101', mid = MID, prod = 'PROD-009') => {
    const payload = [prod, mid, type, expiry, '20260101', '0', issued].join('|');
    return 'AGRI2.' + Buffer.from(payload).toString('base64url') + '.' +
      crypto.sign(null, Buffer.from(payload), privateKey).toString('base64url');
  };
  const now = new Date('2026-01-15T12:00:00').getTime();
  const v = (c, mid = MID) => lic.verifyLicenseCodeWithKey(c, mid, pub, now);
  assert.equal(v(code('PERM', '')).valid, true);
  assert.equal(v(code('YEAR', '20270101')).valid, true);
  assert.equal(v(code('DAYS30', '20260131')).valid, true);
  assert.equal(v(code('DAYS30', '20260301')).valid, false, 'DAYS expiry must agree with issuedAt+n');
  assert.equal(v(code('DAYS0', '20260131')).valid, false);
  assert.equal(v(code('DAYS3661', '20360101')).valid, false);
  assert.equal(v(code('TRIAL7', '20260108')).expired, true);
  assert.equal(v(code('PERM', '', '20260101', MID, 'PROD-001')).valid, false, 'other product refused');
  assert.equal(v(code('PERM', ''), 'B'.repeat(32)).valid, false, 'other device refused');
  // EXT-21: flipping only the last base64url chars can decode to the identical
  // Ed25519 signature (~7.5% flake) — flip a mid-signature char deterministically.
  const _c = code('PERM', ''); const _i = _c.length - 20;
  const tampered = _c.slice(0, _i) + (_c[_i] === 'A' ? 'B' : 'A') + _c.slice(_i + 1);
  assert.equal(v(tampered).valid, false);
  // trial countdown boundary 30 -> 1 -> 0 (lock)
  const t0 = new Date('2026-01-01T00:00:00').getTime();
  assert.equal(B67.licTrialDaysLeft(t0, t0, 30), 30);
  assert.equal(B67.licTrialDaysLeft(t0, t0 + 29 * 86400000, 30), 1);
  assert.equal(B67.licTrialDaysLeft(t0, t0 + 30 * 86400000, 30), 0);
  assert.equal(B67.licBannerText({ mode: 'trial', trialLeft: 7 }), 'متبقي 7 يوم تجريبي');
  assert.ok(B67.licPrepareMessage(MID, '1.1.76').includes(MID));
  // BREAK (fixed): an adapter returning undefined was counted as a successful copy
  assert.equal((await B67.copyTextVerified(MID, [{ name: 'noop', fn: async () => undefined }])).ok, false);
  assert.equal((await B67.copyTextVerified(MID, [{ name: 'ok', fn: async () => true }])).ok, true);
  assert.equal((await B67.copyTextVerified('[object Object]', [{ name: 'ok', fn: async () => true }])).ok, false);
  // lock enforcement wired: guard + settings-only redirect + modal close
  assert.ok(html.includes('function licGuardWrite()') && html.includes("name='settings'"));
});

test('B9 updates/announcements: exact messages, badge count, signed feed attacks, prune', () => {
  assert.equal(B67.UPDATE_MSG.button, 'البحث عن تحديثات');
  assert.equal(B67.updateManualText('searching'), 'جاري البحث');
  assert.equal(B67.updateManualText('current'), 'أنت على أحدث نسخة من البرنامج');
  assert.equal(B67.updateManualText('available'), 'يوجد تحديث، هل تريد التحديث الآن؟');
  assert.equal(B67.UPDATE_MSG.agree, 'موافق'); assert.equal(B67.UPDATE_MSG.later, 'لاحقًا');
  // red count only genuinely new update/announcement; low stock never counts
  assert.equal(B67.notifyBadgeCount([
    { read: false, badge: true }, { read: false, badge: false },
    { read: true, badge: true }, { read: false, badge: true }]), 2);
  assert.deepEqual(B67.lowStockList([{ id: 1, name: 'x', stock: 1, minStock: 5 },
    { id: 2, name: 'y', stock: 9, minStock: 5 }]).map(x => x.id), [1]);
  // announcement feed: duplicate id / bad host / bad signature refused
  const sig = Buffer.alloc(64, 7).toString('base64');
  const item = { id: 'a1', title: 'جديد', body: 'نص', imageUrl: 'https://ann.example.test/i.png', publishedAt: '2026-12-22' };
  assert.equal(ANN.annParseFeed({ items: [item], signature: sig }, ['ann.example.test']).ok, true);
  assert.equal(ANN.annParseFeed({ items: [item, item], signature: sig }, ['ann.example.test']).ok, false,
    'duplicate announcement id refused');
  assert.equal(ANN.annParseFeed({ items: [{ ...item, imageUrl: 'https://evil.test/i.png' }], signature: sig },
    ['ann.example.test']).ok, false, 'image host allowlist');
  assert.equal(ANN.annParseFeed({ items: [{ ...item, imageUrl: 'http://ann.example.test/i.png' }], signature: sig },
    ['ann.example.test']).ok, false, 'https only');
  assert.equal(ANN.annParseFeed({ items: [item], signature: 'AAAA' }, ['ann.example.test']).ok, false);
  // prune keeps last two of each
  const plan = B67.pruneKeepLastTwo(['RikazPro-1.1.74-x64-light.msi', 'RikazPro-1.1.75-x64-light.msi',
    'RikazPro-1.1.76-x64-light.msi', 'ann-2026-01.json', 'ann-2026-02.json', 'ann-2026-03.json', 'manifest.json']);
  assert.ok(plan.remove.includes('RikazPro-1.1.74-x64-light.msi'));
  assert.ok(plan.keep.includes('manifest.json'));
  // BREAK (fixed): highest-seen recorded before skip/later suppression
  const hi = html.indexOf('updateHighestSeen=m.version');
  const skip = html.indexOf('updateSkipSuppresses(m.version)');
  assert.ok(hi > 0 && skip > hi, 'anti-rollback recorded before skip/later');
});

// ───────────────────── assistant + XSS ─────────────────────
test('B9 assistant: greetings all forms, greeting+query, longest name', () => {
  const data = { clients: [{ name: 'علي', remain: 100 }, { name: 'علياء', remain: 999 }],
    products: [{ name: 'السماد', price: 50, stock: 3 }], delegates: [],
    todaySales: 500, todayInvoices: 2, totalDebt: 1099, topDebtor: null };
  for (const q of ['السلام عليكم ورحمة الله وبركاته', 'صباح الخير يا صاحبي', 'مساءً الخير',
                   'أهلًا وسهلًا', 'هلا والله', 'إزيك عامل إيه', 'كيف الحال', 'good morning',
                   'اهلااا', 'صباحووو', 'شكرًا جزيلًا', 'مع السلامة', 'إنت مين', '😊', ''])
    assert.ok(B8.asstAnswer(q, data).length > 3, 'never unanswered: ' + q);
  const both = B8.asstAnswer('السلام عليكم، مبيعات اليوم كام؟', data);
  assert.ok(both.includes('وعليكم السلام') && both.includes('500'), 'greeting + answer both: ' + both);
  assert.ok(B8.asstAnswer('رصيد علياء كام', data).includes('999'), 'longest client name wins');
  assert.ok(B8.asstAnswer('سعر سماد', data).includes('50'), 'ال-variant product name');
});

test('B9 XSS/import planting: known sinks escaped, assistant text-only', () => {
  const sinks = [
    'routes.map(r=>`<option value="${esc(r)}">${esc(r)}</option>`)',
    'class="rr-pid"   value="${esc(prodId)}"',
    'class="ir-pid" value="${esc(prodId)}"',
    "esc(r.name)",
    "esc(pr.name)+(pr.orphan?' (يتيم)':'')",
    "'<option value=\"'+esc(i.id)+'\">'",
    'esc(r.name)',
  ];
  for (const s of sinks) assert.ok(html.includes(s), 'escaped sink: ' + s);
  assert.ok(!html.includes('value="${prodId}"') && !html.includes('value="${itemType}"'),
    'no raw hidden-field values');
  assert.ok(html.includes('d.textContent=text'), 'assistant renders text only');
  assert.ok(html.includes("data-key=\"'+nEsc(it.key)+'\""), 'notify keys via data-key, escaped');
  assert.ok(!/\bon(click|input|change|focus|blur|mousedown|keydown)\s*=\s*["']/.test(html), 'R-074: zero inline handlers');
});
