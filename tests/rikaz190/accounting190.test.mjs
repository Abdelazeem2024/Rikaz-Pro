// Rikaz 1.1.90 — accounting defects 1-8 (hand-checked on 1.1.89).
// Owner rules: companies/distributors, delegate = company rep on collection
// commission (collector in his period), supplier separate, NO cost/profit,
// expenses standalone, custody guidance-only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { html } from '../rikaz188/lib.mjs';
import { n2, isoDate, retNet, adjNet } from '../rikaz187/lib.mjs';

const seg = (a, b) => { const i = html.indexOf(a); const j = html.indexOf(b, i); return html.slice(i, j); };
const C = new Function('n2', 'isoDate', 'retNet', 'adjNet',
  seg('/*B25-CORE-START*/', '/*B25-CORE-END*/')
  + ';return {acctCommission,acctDelegateLedger,acctClientLedger,acctProductLedger,'
  + 'acctAging,acctFinancierLedger,acctSupplierLedger,acctBookProblems,'
  + 'acctCollectionAllocationProblems,acctEditGuardProblems,acctSameId};')(n2, isoDate, retNet, adjNet);

const base = (over = {}) => Object.assign({
  clients: [{ id: 1, name: 'عميل', delegateId: 8 }],
  delegates: [{ id: 7, name: 'مندوب أ', commRate: 10 }, { id: 8, name: 'مندوب ب', commRate: 5 }],
  products: [{ id: 100, name: 'سماد', unit: 'شيكارة' }],
  suppliers: [{ id: 9, name: 'مورد الشركة' }],
  invoices: [], returns: [], adjustments: [], openings: [], collections: [],
  purchases: [], purchaseReturns: [], supplierPayments: [], commissionPayments: [],
  expenses: [], expenseItems: [], financiers: [], finTransactions: [], finSettlements: [],
  custodyMoves: [],
}, over);
const inv = (over = {}) => Object.assign({ id: 1, num: 1, clientId: 1, delegateId: 8,
  date: '2026-01-05', commRate: 5, net: 2000, paid: 0, method: 'cash', createdAt: 5,
  items: [{ prodId: 100, prodName: 'سماد', qty: 10, price: 200, total: 2000 }] }, over);
const col = (over = {}) => Object.assign({ id: 1, num: 1, clientId: 1, delegateId: 8,
  date: '2026-01-10', amount: 1000, method: 'cash', commRate: 5, allocations: [], createdAt: 7 }, over);
const row = (b, id, from = null, to = null) =>
  C.acctDelegateLedger(b, from, to).rows.find(r => r.delegateId === id);

// ── 1. Financier ledger returns deposits/additions/withdrawals/adjustments ──
test('1 financier ledger: deposits 12000 / withdrawals 3000 in rows and total', () => {
  const b = base({
    financiers: [{ id: 30, name: 'ممول' }],
    finTransactions: [
      { id: 1, finId: 30, type: 'deposit', amount: 12000, date: '2026-01-01', createdAt: 1 },
      { id: 2, finId: 30, type: 'addition', amount: 2000, date: '2026-01-02', createdAt: 2 },
      { id: 3, finId: 30, type: 'withdraw', amount: 3000, date: '2026-01-03', createdAt: 3 },
      { id: 4, finId: 30, type: 'adjustment', amount: 500, sign: 1, date: '2026-01-04', createdAt: 4 },
      { id: 5, finId: 30, type: 'adjustment', amount: 200, sign: -1, date: '2026-01-05', createdAt: 5 },
    ],
  });
  const led = C.acctFinancierLedger(b);
  const r = led.rows[0];
  assert.equal(r.deposits, 12000);
  assert.equal(r.additions, 2000);
  assert.equal(r.withdrawals, 3000);
  assert.equal(r.adjustments, 300); // +500 -200 signed
  assert.equal(r.principal, 11300); // 12000+2000-3000+300
  assert.equal(led.total.deposits, 12000);
  assert.equal(led.total.additions, 2000);
  assert.equal(led.total.withdrawals, 3000);
  assert.equal(led.total.adjustments, 300);
  // finSummary/stats read exactly these fields (list/details/stats/statement)
  assert.match(html, /totalDeposits:row\.deposits/);
  assert.match(html, /t\.deposits\+t\.additions/);
});

// ── 2. Adjustment discount/increase in the retained cap ─────────────────────
test('2 discount before collection: base 1600, commission 80 @5 (not 2000/100)', () => {
  const b = base({
    invoices: [inv()],
    adjustments: [{ id: 1, num: 1, clientId: 1, delegateId: 8, date: '2026-01-06',
      kind: 'discount', amount: 400, createdAt: 6 }],
    collections: [col({ amount: 2000 })],
  });
  assert.equal(row(b, 8).commBase, 1600);
  assert.equal(row(b, 8).comm, 80);
  assert.equal(row(b, 8).commUnallocated, 400); // excess over discounted balance, named
});

test('2 transfer: return 400 + discount 200 + increase 100 -> retained 1500, A 1000/100, B 500/25', () => {
  const b = base({
    clients: [{ id: 1, name: 'عميل', delegateId: 8 }], // transferred A -> B
    invoices: [inv({ delegateId: 7, commRate: 10, paid: 500 })],
    collections: [
      col({ id: 1, num: 1, delegateId: 7, commRate: 10, amount: 500, date: '2026-01-10', createdAt: 7 }),
      col({ id: 2, num: 2, delegateId: 8, commRate: 5, amount: 600, date: '2026-02-10', createdAt: 8 }),
    ],
    returns: [{ id: 1, num: 1, clientId: 1, delegateId: 8, invoiceId: 1, date: '2026-02-15',
      total: 400, cashRefunded: 0, createdAt: 9,
      items: [{ prodId: 100, prodName: 'سماد', qty: 2, price: 200, total: 400, condition: 'ok', invoiceId: 1, itemIndex: 0 }] }],
    adjustments: [
      { id: 1, num: 1, clientId: 1, delegateId: 8, date: '2026-02-16', kind: 'discount', amount: 200, createdAt: 10 },
      { id: 2, num: 2, clientId: 1, delegateId: 8, date: '2026-02-17', kind: 'increase', amount: 100, createdAt: 11 },
    ],
  });
  assert.equal(row(b, 7).commBase, 1000);
  assert.equal(row(b, 7).comm, 100);
  assert.equal(row(b, 8).commBase, 500); // not 600
  assert.equal(row(b, 8).comm, 25);      // not 30
});

test('2 discount excess carried FIFO to next invoice, floor 0 per invoice', () => {
  const b = base({
    invoices: [
      inv({ id: 1, num: 1, net: 1000, date: '2026-01-05',
        items: [{ prodId: 100, prodName: 'سماد', qty: 5, price: 200, total: 1000 }] }),
      inv({ id: 2, num: 2, net: 1000, date: '2026-02-05', createdAt: 6,
        items: [{ prodId: 100, prodName: 'سماد', qty: 5, price: 200, total: 1000 }] }),
    ],
    adjustments: [{ id: 1, num: 1, clientId: 1, delegateId: 8, date: '2026-01-15',
      kind: 'discount', amount: 1500, createdAt: 7 }],
    collections: [col({ amount: 2000, date: '2026-03-10' })],
  });
  // caps: inv1 0, inv2 500 -> base 500, comm 25 @5
  assert.equal(row(b, 8).commBase, 500);
  assert.equal(row(b, 8).comm, 25);
});

test('2 adjustment after asOf does not rewrite the earlier period', () => {
  const b = base({
    invoices: [inv()],
    adjustments: [{ id: 1, num: 1, clientId: 1, delegateId: 8, date: '2026-03-06',
      kind: 'discount', amount: 400, createdAt: 6 }],
    collections: [col({ amount: 2000 })],
  });
  assert.equal(row(b, 8, '2026-01-01', '2026-02-28').comm, 100); // discount not yet
  assert.equal(row(b, 8, null, '2026-03-31').comm, 80);          // now capped
});

// ── 3. Opening / non-invoice debt covered before invoice room ───────────────
test('3 opening 1000 only, collected by B: commission 0, unallocated 1000', () => {
  const b = base({
    openings: [{ id: 1, openingType: 'client', clientId: 1, delegateId: 8,
      date: '2025-12-15', amount: 1000, createdAt: 1 }],
    collections: [col({ amount: 1000 })],
  });
  assert.equal(row(b, 8).comm, 0);
  assert.equal(row(b, 8).commBase, 0);
  assert.equal(row(b, 8).commUnallocated, 1000);
});

test('3 opening 1000 + invoice 1000, collected 1000: FIFO closes opening, invoice still open, comm 0', () => {
  const b = base({
    openings: [{ id: 1, openingType: 'client', clientId: 1, delegateId: 8,
      date: '2025-12-15', amount: 1000, createdAt: 1 }],
    invoices: [inv({ net: 1000,
      items: [{ prodId: 100, prodName: 'سماد', qty: 5, price: 200, total: 1000 }] })],
    collections: [col({ amount: 1000 })],
  });
  assert.equal(row(b, 8).comm, 0);       // not base 1000 / comm 50
  assert.equal(row(b, 8).commBase, 0);
  assert.equal(row(b, 8).commUnallocated, 1000);
  const aging = C.acctAging(b, '2026-01-31', 90).rows[0];
  assert.equal(aging.balance, 1000);
  assert.deepEqual(aging.openRows.map(r => [r.kind, r.open]), [['invoice', 1000]]);
});

test('3 paid-on-invoice still earns despite opening debt', () => {
  const b = base({
    openings: [{ id: 1, openingType: 'client', clientId: 1, delegateId: 8,
      date: '2025-12-15', amount: 1000, createdAt: 1 }],
    invoices: [inv({ net: 1000, paid: 1000,
      items: [{ prodId: 100, prodName: 'سماد', qty: 5, price: 200, total: 1000 }] })],
  });
  assert.equal(row(b, 8).commBase, 1000);
  assert.equal(row(b, 8).comm, 50);
});

// ── 4. Collection dated before the invoice ──────────────────────────────────
test('4 January collection, February invoice: comm 0 both months, unallocated + problem named', () => {
  const b = base({
    invoices: [inv({ net: 1000, date: '2026-02-05',
      items: [{ prodId: 100, prodName: 'سماد', qty: 5, price: 200, total: 1000 }] })],
    collections: [col({ amount: 1000, date: '2026-01-10' })],
  });
  assert.equal(row(b, 8, '2026-01-01', '2026-01-31').comm, 0);
  assert.equal(row(b, 8, '2026-02-01', '2026-02-28').comm, 0);
  assert.equal(row(b, 8, null, '2026-02-28').comm, 0);
  assert.equal(row(b, 8, null, '2026-02-28').commUnallocated, 1000);
  const probs = C.acctCollectionAllocationProblems(b);
  assert.ok(probs.some(m => m.includes('سند تحصيل 1') && m.includes('1000')
    && (m.includes('بعد السند') || m.includes('قبل فاتورة'))),
    'FIFO allocation problem named like explicit path: ' + JSON.stringify(probs));
  // explicit allocation to the future invoice: refused and named (already)
  const b2 = base({ invoices: b.invoices,
    collections: [col({ amount: 1000, date: '2026-01-10',
      allocations: [{ invoiceId: 1, amount: 1000 }] })] });
  assert.equal(row(b2, 8).comm, 0);
  assert.ok(C.acctCollectionAllocationProblems(b2)
    .some(m => m.includes('فاتورة بتاريخ بعد السند')));
});

// ── 5. Freeze timing ─────────────────────────────────────────────────────────
const freezeBook = () => base({
  clients: [{ id: 1, name: 'عميل', delegateId: 7, blacklisted: true,
    blacklistedAt: '2026-02-15', blacklistedReason: 'شيك' }],
  invoices: [
    inv({ id: 1, num: 1, delegateId: 7, commRate: 10, date: '2026-01-05' }),
    inv({ id: 2, num: 2, delegateId: 7, commRate: 10, date: '2026-02-20', net: 500, createdAt: 12,
      items: [{ prodId: 100, prodName: 'سماد', qty: 2.5, price: 200, total: 500 }] }),
  ],
  collections: [
    col({ id: 1, num: 1, delegateId: 7, commRate: 10, amount: 1000, date: '2026-01-10' }),
    col({ id: 2, num: 2, delegateId: 7, commRate: 10, amount: 1000, date: '2026-02-20', createdAt: 13 }),
  ],
  commissionPayments: [{ id: 1, delegateId: 7, date: '2026-01-20', amount: 100, method: 'cash', createdAt: 14 }],
});

test('5 freeze 15 Feb does not rewrite January commission (Jan and Jan-Feb)', () => {
  const b = freezeBook();
  assert.equal(row(b, 7, '2026-01-01', '2026-01-31').comm, 100);
  const janFeb = row(b, 7, '2026-01-01', '2026-02-28');
  assert.equal(janFeb.comm, 100);              // Jan 100 kept, Feb collection excluded
  assert.equal(janFeb.commFrozenExcluded, 100); // post-freeze exclusion named
  assert.equal(janFeb.accrued, 100);
  assert.equal(janFeb.payable, 0);             // 100 paid in Jan, not negative from freeze
  assert.equal(row(b, 7, '2026-02-01', '2026-02-28').comm, 0);
  assert.equal(janFeb.frozenSales, 500);       // only the post-freeze sale
});

test('5 freeze 15 Jan does not erase 5 Jan collection commission from January', () => {
  const b = base({
    clients: [{ id: 1, name: 'عميل', delegateId: 7, blacklisted: true,
      blacklistedAt: '2026-01-15', blacklistedReason: 'شيك' }],
    invoices: [inv({ delegateId: 7, commRate: 10, date: '2026-01-02' })],
    collections: [
      col({ id: 1, num: 1, delegateId: 7, commRate: 10, amount: 1000, date: '2026-01-05' }),
      col({ id: 2, num: 2, delegateId: 7, commRate: 10, amount: 1000, date: '2026-01-20', createdAt: 8 }),
    ],
  });
  const jan = row(b, 7, '2026-01-01', '2026-01-31');
  assert.equal(jan.comm, 100);
  assert.equal(jan.commFrozenExcluded, 100); // only the 20 Jan collection
  assert.equal(jan.accrued, 100);
});

test('5 product/aging/client-total as-of period end respect the freeze date', () => {
  const b = freezeBook();
  // product: January sale is not frozen in January; only post-freeze sale marked
  assert.equal(C.acctProductLedger(b, '2026-01-01', '2026-01-31', null)
    .rows.find(r => r.prodId === 100).frozenNetValue, 0);
  assert.equal(C.acctProductLedger(b, '2026-01-01', '2026-02-28', null)
    .rows.find(r => r.prodId === 100).frozenNetValue, 500);
  // aging as of 31 Jan: not yet frozen, debit 1000 live
  const agJan = C.acctAging(b, '2026-01-31', 90);
  assert.equal(agJan.rows[0].frozen, false);
  assert.equal(agJan.debit, 1000);
  assert.equal(agJan.frozenDebit, 0);
  const agFeb = C.acctAging(b, '2026-02-28', 90);
  assert.equal(agFeb.rows[0].frozen, true);
  assert.equal(agFeb.frozenDebit, 500);
  assert.equal(agFeb.debit, 0);
  // client total (current) as of 31 Jan includes him; as of 28 Feb excludes named
  const clJan = C.acctClientLedger(b, { from: '2026-01-01', to: '2026-01-31', bl: 'current' });
  assert.equal(clJan.rows[0].frozen, false);
  assert.equal(clJan.total.closing, 1000);
  assert.equal(clJan.frozen.closing, 0);
  const clFeb = C.acctClientLedger(b, { from: '2026-01-01', to: '2026-02-28', bl: 'current' });
  assert.equal(clFeb.rows[0].frozen, true);
  assert.equal(clFeb.total.closing, 0);
  assert.equal(clFeb.frozen.closing, 500);
});

// ── 6. Financier advance consumed / excess profit paid ──────────────────────
test('6 advance consumed by settlement is not shown outstanding (advanceLeft)', () => {
  const b = base({
    financiers: [{ id: 30, name: 'ممول' }],
    finTransactions: [
      { id: 1, finId: 30, type: 'deposit', amount: 10000, date: '2026-01-01', createdAt: 1 },
      { id: 2, finId: 30, type: 'profit_paid', amount: 1000, date: '2026-01-15', createdAt: 2 },
    ],
    finSettlements: [{ id: 1, finId: 30, periodFrom: '2026-01-01', periodTo: '2026-02-28',
      profitDue: 1000, createdAt: 3 }],
  });
  const led = C.acctFinancierLedger(b);
  assert.equal(led.rows[0].advanceLeft, 0);
  assert.equal(led.rows[0].profitRemaining, 0);
  assert.equal(led.rows[0].totalDue, 10000);
  assert.equal(led.total.advanceLeft, 0);
  // surfaces read advanceLeft, never the historical advance
  assert.match(html, /advance:row\.advanceLeft/);
  assert.doesNotMatch(html, /fmt\(t\.advance\)/);
  assert.doesNotMatch(html, /fmt\(r\.advance\)/);
});

test('6 excess profit paid beyond due is inside total due (9500; full close -500 named)', () => {
  const mk = withdraw => base({
    financiers: [{ id: 30, name: 'ممول' }],
    finTransactions: [
      { id: 1, finId: 30, type: 'deposit', amount: 10000, date: '2026-01-01', createdAt: 1 },
      { id: 2, finId: 30, type: 'profit_paid', amount: 1500, date: '2026-03-01', createdAt: 2 },
      ...(withdraw ? [{ id: 3, finId: 30, type: 'withdraw', amount: 10000, date: '2026-03-02', createdAt: 3 }] : []),
    ],
    finSettlements: [{ id: 1, finId: 30, periodFrom: '2026-01-01', periodTo: '2026-02-28',
      profitDue: 1000, createdAt: 4 }],
  });
  const r1 = C.acctFinancierLedger(mk(false)).rows[0];
  assert.equal(r1.principal, 10000);
  assert.equal(r1.overpaid, 500);
  assert.equal(r1.totalDue, 9500);
  const r2 = C.acctFinancierLedger(mk(true)).rows[0];
  assert.equal(r2.principal, 0);
  assert.equal(r2.totalDue, -500); // owed back to the company, named via overpaid
  assert.equal(r2.overpaid, 500);
});

// ── 7. Overpayments named in acctBookProblems, math unchanged ───────────────
test('7 commission payment beyond accrued named; negative payable kept as advance', () => {
  const b = base({
    invoices: [inv({ net: 1000, paid: 1000,
      items: [{ prodId: 100, prodName: 'سماد', qty: 5, price: 200, total: 1000 }] })],
    commissionPayments: [{ id: 1, delegateId: 8, date: '2026-01-20', amount: 200, method: 'cash', createdAt: 9 }],
  });
  assert.equal(row(b, 8).accrued, 50);
  assert.equal(row(b, 8).payable, -150);
  const probs = C.acctBookProblems(b, { today: '2026-01-31' });
  assert.ok(probs.some(m => m.includes('عمولة مصروفة') && m.includes('150')),
    JSON.stringify(probs));
});

test('7 supplier payment beyond balance named; negative balance kept', () => {
  const b = base({
    purchases: [{ id: 1, num: 1, supplierId: 9, date: '2026-01-02', net: 1000, paid: 0,
      method: 'cash', createdAt: 4,
      items: [{ prodId: 100, prodName: 'سماد', qty: 10, price: 100, total: 1000 }] }],
    supplierPayments: [{ id: 1, num: 1, supplierId: 9, date: '2026-01-16', amount: 1500,
      method: 'cash', createdAt: 5 }],
  });
  assert.equal(C.acctSupplierLedger(9, b, null, null).balance, -500);
  const probs = C.acctBookProblems(b, { today: '2026-01-31' });
  assert.ok(probs.some(m => m.includes('مورد') && m.includes('تتجاوز') && m.includes('500')),
    JSON.stringify(probs));
});

// ── 8. Purchase-return problems say supplier/purchase ───────────────────────
test('8 purchase-return excess messages say supplier/purchase, never client/invoice', () => {
  const b = base({
    openings: [{ id: 1, openingType: 'inventory', prodId: 100, date: '2025-12-31', qty: 100, amount: 0, createdAt: 1 }],
    purchases: [{ id: 1, num: 1, supplierId: 9, date: '2026-01-02', net: 1000, paid: 0,
      method: 'cash', createdAt: 4,
      items: [{ prodId: 100, prodName: 'سماد', qty: 10, price: 100, total: 1000 }] }],
    purchaseReturns: [{ id: 1, num: 1, supplierId: 9, purchaseId: 1, date: '2026-01-17',
      total: 1500, cashRefunded: 0, createdAt: 5,
      items: [{ prodId: 100, prodName: 'سماد', qty: 15, price: 100, total: 1500, purchaseId: 1, itemIndex: 0 }] }],
  });
  const probs = C.acctBookProblems(b, { today: '2026-01-31' })
    .filter(m => m.includes('مرتجع مشتريات'));
  assert.ok(probs.length >= 1, 'purchase return excess named');
  for (const m of probs) {
    assert.doesNotMatch(m, /عميل|فاتورة|المبيع|سعر البيع/, m);
  }
  assert.ok(probs.some(m => m.includes('المورد') || m.includes('المشتريات')),
    JSON.stringify(probs));
  // price above purchase price: «سعر الشراء», not «سعر البيع»
  const b2 = base({ openings: b.openings, purchases: b.purchases,
    purchaseReturns: [{ id: 1, num: 1, supplierId: 9, purchaseId: 1, date: '2026-01-17',
      total: 2000, cashRefunded: 0, createdAt: 5,
      items: [{ prodId: 100, prodName: 'سماد', qty: 10, price: 200, total: 2000, purchaseId: 1, itemIndex: 0 }] }] });
  const probs2 = C.acctBookProblems(b2, { today: '2026-01-31' })
    .filter(m => m.includes('مرتجع مشتريات'));
  assert.ok(probs2.some(m => m.includes('سعر الشراء')), JSON.stringify(probs2));
  for (const m of probs2) assert.doesNotMatch(m, /عميل|فاتورة|سعر البيع/, m);
});

test('7 supplier overpayment is a named warning, not a save block (advance allowed)', () => {
  const before = base({
    purchases: [{ id: 1, num: 1, supplierId: 9, date: '2026-01-02', net: 1000, paid: 0,
      method: 'cash', createdAt: 4,
      items: [{ prodId: 100, prodName: 'سماد', qty: 10, price: 100, total: 1000 }] }],
    invoices: [inv({ net: 1000, paid: 1000,
      items: [{ prodId: 100, prodName: 'سماد', qty: 5, price: 200, total: 1000 }] })],
  });
  const after = base({ purchases: before.purchases, invoices: before.invoices,
    supplierPayments: [{ id: 1, num: 1, supplierId: 9, date: '2026-01-16', amount: 1500,
      method: 'cash', createdAt: 5 }],
    commissionPayments: [{ id: 1, delegateId: 8, date: '2026-01-20', amount: 200,
      method: 'cash', createdAt: 6 }] });
  // supplier advance saves; commission overpayment keeps the established
  // guard refusal, and both stay named in acctBookProblems either way
  const supOnly = base({ purchases: before.purchases, invoices: before.invoices,
    supplierPayments: after.supplierPayments });
  assert.deepEqual(C.acctEditGuardProblems(before, supOnly, { today: '2026-01-31' }), []);
  assert.ok(C.acctEditGuardProblems(before, after, { today: '2026-01-31' })
    .some(m => m.includes('عمولة مصروفة')));
  const probs = C.acctBookProblems(after, { today: '2026-01-31' });
  assert.ok(probs.some(m => m.includes('دفعات مورد') && m.includes('500')));
  assert.ok(probs.some(m => m.includes('عمولة مصروفة') && m.includes('150')));
});

test('3 collection reversal restores the opening bucket and unallocated naming', () => {
  const b = base({
    openings: [{ id: 1, openingType: 'client', clientId: 1, delegateId: 8,
      date: '2025-12-15', amount: 1000, createdAt: 1 }],
    invoices: [inv({ net: 1000,
      items: [{ prodId: 100, prodName: 'سماد', qty: 5, price: 200, total: 1000 }] })],
    collections: [
      col({ id: 1, num: 1, amount: 1500, date: '2026-01-10', createdAt: 3 }),
      col({ id: 2, num: 2, amount: -1500, date: '2026-01-12', createdAt: 4 }),
      col({ id: 3, num: 3, amount: 1000, date: '2026-01-15', createdAt: 5 }),
    ],
  });
  // net collected 1000 covers the opening again: no commission, 1000 named
  assert.equal(row(b, 8).comm, 0);
  assert.equal(row(b, 8).commUnallocated, 1000);
});
