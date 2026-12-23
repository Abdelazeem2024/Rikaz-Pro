// Rikaz final simulation — NEW method: double-entry reconstruction +
// time-slicing (daily cutoffs) + conservation laws + lifecycle symmetry.
// Independent expected model computed from documents by hand formulas;
// program surfaces must match at every cutoff. No random, no personas,
// no metamorphic pairs, no fuzzing.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const TREE = process.env.TREE || path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const M = await import(pathToFileURL(path.join(TREE, 'tests/rikaz188/lib.mjs')).href);
const M187 = await import(pathToFileURL(path.join(TREE, 'tests/rikaz187/lib.mjs')).href);
const { C, snapshot, n2 } = M;
const clone = v => JSON.parse(JSON.stringify(v));
let checks = 0; const fails = [];
const eq = (name, got, want) => { checks++; if (Math.abs(n2(got) - n2(want)) > 0.004) fails.push(`${name}: got ${got} want ${want}`); };
const ok = (name, cond, extra='') => { checks++; if (!cond) fails.push(`${name} ${extra}`); };

// ── Story: Q1 2026, distributor. Client 1 transfers A(7)->B(8) on Feb 1
// (final delegateId=8; documents keep their stamped delegate). B rate
// rises 5->6 in March (snapshots on collections). No cost/profit.
function story() {
  return {
    clients: [
      { id: 1, name: 'محل الأمانة', phone: '01012345678', delegateId: 8, route: 'خط أ' },
      { id: 2, name: 'سوبر ماركت النيل', phone: '01112345678', delegateId: 8, route: 'خط ب' },
      { id: 3, name: 'محل البركة', phone: '01212345678', delegateId: 7, route: 'خط أ' },
    ],
    delegates: [
      { id: 7, name: 'مندوب أ', commRate: 10 },
      { id: 8, name: 'مندوب ب', commRate: 6 },
    ],
    products: [
      { id: 100, name: 'سماد', itemType: 'مغذي', price: 300, unit: 'شيكارة' },
      { id: 200, name: 'مبيد', itemType: 'حشري', price: 150, unit: 'لتر' },
      { id: 300, name: 'كالسيوم', itemType: 'مغذي', price: 80, unit: 'عبوة' },
    ],
    suppliers: [{ id: 9, name: 'مورد الشركة' }],
    expenseItems: [{ id: 1, name: 'إيجار' }, { id: 2, name: 'نقل' }, { id: 3, name: 'وقود' }],
    openings: [
      { id: 1, openingType: 'client', clientId: 1, delegateId: 7, date: '2025-12-15', amount: 400, createdAt: 1 },
      { id: 2, openingType: 'client', clientId: 3, delegateId: 7, date: '2025-12-20', amount: -200, createdAt: 2 },
      { id: 3, openingType: 'inventory', prodId: 100, date: '2026-01-01', qty: 50, amount: 0, createdAt: 3 },
      { id: 4, openingType: 'inventory', prodId: 200, date: '2026-01-01', qty: 20, amount: 0, createdAt: 4 },
      { id: 5, openingType: 'inventory', prodId: 300, date: '2026-01-01', qty: 100, amount: 0, createdAt: 5 },
    ],
    purchases: [
      { id: 1, num: 1, supplierId: 9, date: '2026-01-02', net: 2500, paid: 1000, method: 'cash', createdAt: 6,
        items: [{ prodId: 100, prodName: 'سماد', qty: 10, price: 200, total: 2000 },
                { prodId: 200, prodName: 'مبيد', qty: 5, price: 100, total: 500 }] },
      { id: 2, num: 2, supplierId: 9, date: '2026-02-03', net: 1600, paid: 600, method: 'bank', createdAt: 7,
        items: [{ prodId: 300, prodName: 'كالسيوم', qty: 20, price: 80, total: 1600 }] },
    ],
    invoices: [
      { id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-05', commRate: 10, net: 1800, paid: 500, method: 'cash', remain: 1300, createdAt: 8,
        items: [{ prodId: 100, prodName: 'سماد', qty: 5, price: 300, total: 1500 },
                { prodId: 200, prodName: 'مبيد', qty: 2, price: 150, total: 300 }] },
      { id: 2, num: 2, clientId: 2, delegateId: 8, date: '2026-01-06', commRate: 5, net: 1200, paid: 1200, method: 'cash', remain: 0, createdAt: 9,
        items: [{ prodId: 100, prodName: 'سماد', qty: 4, price: 300, total: 1200 }] },
      { id: 3, num: 3, clientId: 3, delegateId: 7, date: '2026-01-20', commRate: 10, net: 800, paid: 0, method: 'cash', remain: 800, createdAt: 10,
        items: [{ prodId: 300, prodName: 'كالسيوم', qty: 10, price: 80, total: 800 }] },
      { id: 4, num: 4, clientId: 1, delegateId: 8, date: '2026-02-10', commRate: 5, net: 900, paid: 300, method: 'bank', remain: 600, createdAt: 11,
        items: [{ prodId: 100, prodName: 'سماد', qty: 3, price: 300, total: 900 }] },
      { id: 5, num: 5, clientId: 2, delegateId: 8, date: '2026-03-05', commRate: 6, net: 450, paid: 450, method: 'cash', remain: 0, createdAt: 12,
        items: [{ prodId: 200, prodName: 'مبيد', qty: 3, price: 150, total: 450 }] },
    ],
    collections: [
      { id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-10', amount: 700, method: 'cash', commRate: 10, allocations: [], createdAt: 13 },
      { id: 2, num: 2, clientId: 1, delegateId: 8, date: '2026-02-15', amount: 600, method: 'cash', commRate: 5, allocations: [], createdAt: 14 },
      { id: 3, num: 3, clientId: 3, delegateId: 7, date: '2026-02-20', amount: 400, method: 'bank', commRate: 10, allocations: [], createdAt: 15 },
    ],
    returns: [
      { id: 1, num: 1, clientId: 1, delegateId: 7, invoiceId: 1, date: '2026-01-12', total: 300, cashRefunded: 100, method: 'cash', createdAt: 16,
        items: [{ prodId: 100, prodName: 'سماد', qty: 1, price: 300, total: 300, invoiceId: 1, itemIndex: 0, condition: 'ok' }] },
      { id: 2, num: 2, clientId: 1, delegateId: 8, invoiceId: null, date: '2026-03-01', total: 300, cashRefunded: 0, method: 'cash', createdAt: 17,
        items: [{ prodId: 100, prodName: 'سماد', qty: 1, price: 300, total: 300, condition: 'ok' }] },
    ],
    adjustments: [
      { id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-13', kind: 'discount', amount: 50, createdAt: 18 },
      { id: 2, num: 2, clientId: 3, delegateId: 7, date: '2026-03-10', kind: 'increase', amount: 25, createdAt: 19 },
    ],
    expenses: [
      { id: 1, expenseItemId: 1, itemName: 'إيجار', date: '2026-01-15', amount: 1000, method: 'cash', createdAt: 20 },
      { id: 2, expenseItemId: 2, itemName: 'نقل', date: '2026-02-15', amount: 250.50, method: 'bank', createdAt: 21 },
      { id: 3, expenseItemId: 3, itemName: 'وقود', date: '2026-03-15', amount: 175.25, method: 'cash', createdAt: 22 },
    ],
    supplierPayments: [
      { id: 1, num: 1, supplierId: 9, date: '2026-01-16', amount: 800, method: 'cash', createdAt: 23 },
      { id: 2, num: 2, supplierId: 9, date: '2026-03-16', amount: 500, method: 'bank', createdAt: 24 },
    ],
    purchaseReturns: [
      { id: 1, num: 1, supplierId: 9, purchaseId: 1, date: '2026-01-17', total: 100, cashRefunded: 0, createdAt: 25,
        items: [{ prodId: 200, prodName: 'مبيد', qty: 1, price: 100, total: 100, purchaseId: 1, itemIndex: 1 }] },
    ],
    commissionPayments: [
      { id: 1, delegateId: 7, date: '2026-01-20', amount: 40, method: 'cash', createdAt: 26 },
      { id: 2, delegateId: 8, date: '2026-03-20', amount: 30, method: 'cash', createdAt: 27 },
    ],
    custodyMoves: [
      { id: 1, kind: 'load', delegateId: 7, prodId: 100, prodName: 'سماد', unit: 'شيكارة', qty: 20, date: '2026-01-04', createdAt: 28 },
      { id: 2, kind: 'load', delegateId: 8, prodId: 100, prodName: 'سماد', unit: 'شيكارة', qty: 10, date: '2026-02-09', createdAt: 29 },
    ],
    financiers: [], finTransactions: [], finSettlements: [],
  };
}

// ── Independent double-entry expected model (hand formulas) ──────────────
const inP = (d, from, to) => d >= from && d <= to;
function expected(book, from, to) {
  const clients = {};
  for (const c of book.clients) {
    const opening = flowClient(book, c.id, '0000-01-01', prevDay(from));
    const f = flowClientParts(book, c.id, from, to);
    clients[c.id] = { opening, ...f, closing: opening + f.sales - f.paid - f.retDeducted - f.adjDeduct + f.adjIncrease + f.openingsIn };
  }
  return { clients };
}
function prevDay(d) { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); }
function flowClientParts(book, cid, from, to) {
  const inv = book.invoices.filter(i => i.clientId === cid && inP(i.date, from, to));
  const col = book.collections.filter(i => i.clientId === cid && inP(i.date, from, to));
  const ret = book.returns.filter(i => i.clientId === cid && inP(i.date, from, to));
  const adj = book.adjustments.filter(i => i.clientId === cid && inP(i.date, from, to));
  const opn = book.openings.filter(o => o.openingType === 'client' && o.clientId === cid && inP(o.date, from, to));
  const sales = inv.reduce((a, i) => a + i.net, 0);
  const paidOnInvoices = inv.reduce((a, i) => a + i.paid, 0);
  const collections = col.reduce((a, i) => a + i.amount, 0);
  const returnsGross = ret.reduce((a, i) => a + i.total, 0);
  const cashRefund = ret.reduce((a, i) => a + i.cashRefunded, 0);
  return { sales, paidOnInvoices, collections, paid: paidOnInvoices + collections,
    returnsGross, cashRefund, retDeducted: returnsGross - cashRefund,
    adjDeduct: adj.filter(a => a.kind === 'discount').reduce((a, x) => a + x.amount, 0),
    adjIncrease: adj.filter(a => a.kind === 'increase').reduce((a, x) => a + x.amount, 0),
    openingsIn: opn.reduce((a, o) => a + o.amount, 0) };
}
function flowClient(book, cid, from, to) {
  const f = flowClientParts(book, cid, from, to);
  return f.sales - f.paid - f.retDeducted - f.adjDeduct + f.adjIncrease + f.openingsIn;
}
// Commission expected: collector rule. Parts in chronological order:
// paid-on-invoice -> invoice delegate at invoice commRate; collection ->
// collector at its commRate snapshot; cash refund claws back latest parts
// of that client first. Return deducted (non-cash) part: per program spec
// verified in 1.1.89 tests, clawback applies to cashRefunded; unlinked
// return total also reduces base latest-first (1.1.87 policy linked=unlinked).
function expectedCommission(book, did, to) {
  // Spec (owner 2026-12-23 + retained-cap policy + 1.1.90 accounting):
  // commission only on invoice money — a collection first covers the
  // client's non-invoice opening debt existing at its date (story client1
  // opening 400 is covered by collection1, so A drops 160 -> 120), then
  // FIFO-allocates to invoices dated on/before the voucher (room = net -
  // return-deducted + adjustment-cap - collected). Client adjustments
  // allocate FIFO to invoice caps (discount lowers floor 0 excess carried,
  // increase raises). Per invoice retained = min(collected - cashRefunded,
  // net - returnsGross + adjustment-cap); retained allocated to collection
  // parts in order (latest clawed first); each part earns its collector
  // at his stamped rate.
  const invs = book.invoices.filter(i => i.date <= to).slice()
    .sort((a,b)=>a.date.localeCompare(b.date)||a.createdAt-b.createdAt);
  const retByInv = new Map(), cashByInv = new Map();
  for (const r of book.returns.filter(x => x.date <= to).sort((a,b)=>a.date.localeCompare(b.date)||a.createdAt-b.createdAt)) {
    let rest = r.total; const alloc = new Map();
    const linked = r.invoiceId && invs.find(i => i.id === r.invoiceId);
    if (linked) { alloc.set(linked.id, r.total); rest = 0; }
    else for (const inv of invs.filter(i => i.clientId === r.clientId)) {
      if (rest <= 0) break;
      const room = Math.max(0, inv.net - (retByInv.get(inv.id)||0));
      const take = Math.min(rest, room);
      if (take > 0) { alloc.set(inv.id, take); rest -= take; }
    }
    if (rest > 0) { const mine = invs.filter(i=>i.clientId===r.clientId);
      if (mine.length) alloc.set(mine[mine.length-1].id, (alloc.get(mine[mine.length-1].id)||0)+rest); }
    for (const [k,v] of alloc) { retByInv.set(k,(retByInv.get(k)||0)+v);
      cashByInv.set(k,(cashByInv.get(k)||0)+r.cashRefunded*v/r.total); }
  }
  // adjustment cap allocation (FIFO, floor 0, excess carried)
  const adjByInv = new Map();
  for (const a of book.adjustments.filter(x => x.date <= to && x.clientId != null)
      .slice().sort((x,y)=>x.date.localeCompare(y.date)||x.createdAt-y.createdAt)) {
    const delta = a.kind === 'increase' ? a.amount : -a.amount;
    const mine = invs.filter(i => i.clientId === a.clientId);
    if (!mine.length || !delta) continue;
    if (delta > 0) adjByInv.set(mine[0].id, (adjByInv.get(mine[0].id)||0) + delta);
    else { let rest = -delta;
      for (const inv of mine) { if (rest <= 0) break;
        const cap = inv.net - (retByInv.get(inv.id)||0) + (adjByInv.get(inv.id)||0);
        const take = Math.min(rest, Math.max(0, cap));
        if (take > 0) { adjByInv.set(inv.id, (adjByInv.get(inv.id)||0) - take); rest -= take; } } }
  }
  const openCovered = new Map();
  const partsByInv = new Map(), collected = new Map();
  const addPart=(k,did2,amt,rate)=>{ if(!amt)return; const a=partsByInv.get(k)||[];
    a.push({did:did2,amt,rate}); partsByInv.set(k,a); };
  for (const inv of invs) { collected.set(inv.id, inv.paid); addPart(inv.id, inv.delegateId, inv.paid, inv.commRate); }
  for (const c of book.collections.filter(x=>x.date<=to).sort((a,b)=>a.date.localeCompare(b.date)||a.createdAt-b.createdAt)) {
    let rest = c.amount;
    // non-invoice opening debt existing at the voucher date, covered first
    const openSum = book.openings.filter(o => o.openingType === 'client'
      && o.clientId === c.clientId && o.date <= c.date).reduce((a,o)=>a+o.amount,0);
    const bucket = Math.max(0, openSum - (openCovered.get(c.clientId)||0));
    const cov = Math.min(rest, bucket);
    if (cov > 0) { openCovered.set(c.clientId, (openCovered.get(c.clientId)||0) + cov); rest -= cov; }
    for (const inv of invs.filter(i=>i.clientId===c.clientId && i.date<=c.date)) {
      if (rest<=0) break;
      const retNet = (retByInv.get(inv.id)||0) - (cashByInv.get(inv.id)||0);
      const room = Math.max(0, inv.net - retNet + (adjByInv.get(inv.id)||0) - (collected.get(inv.id)||0));
      const take = Math.min(rest, room);
      if (take>0) { addPart(inv.id, c.delegateId, take, c.commRate);
        collected.set(inv.id,(collected.get(inv.id)||0)+take); rest-=take; }
    }
  }
  let comm = 0;
  for (const inv of invs) {
    const cap = inv.net - (retByInv.get(inv.id)||0) + (adjByInv.get(inv.id)||0);
    let retained = Math.max(0, Math.min((collected.get(inv.id)||0) - (cashByInv.get(inv.id)||0), cap));
    for (const p of partsByInv.get(inv.id)||[]) {
      const take = Math.max(0, Math.min(p.amt, retained)); retained -= take;
      if (p.did === did) comm += take * p.rate / 100;
    }
  }
  return comm;
}

const book = story();
const cutoffs = ['2026-01-04','2026-01-05','2026-01-10','2026-01-12','2026-01-31','2026-02-01','2026-02-15','2026-02-28','2026-03-01','2026-03-31'];
for (const to of cutoffs) {
  const s = snapshot(book, { from: '2026-01-01', to, custodyCutoff: to });
  const e = expected(book, '2026-01-01', to);
  for (const c of book.clients) {
    eq(`client${c.id} closing@${to}`, s.clients[c.id].closing, e.clients[c.id].closing);
    eq(`client${c.id} sales@${to}`, s.clients[c.id].sales, e.clients[c.id].sales);
    eq(`client${c.id} paid@${to}`, s.clients[c.id].paid, e.clients[c.id].paid);
  }
  // conservation: period closing = sum client closings (opening incl. Dec)
  eq(`period closing=sum clients@${to}`, s.period.closing,
     Object.values(e.clients).reduce((a, x) => a + x.closing, 0));
  // aging buckets sum to debit balances
  const agingSum = Object.values(s.aging).reduce((a, r) => a + Object.values(r.buckets).reduce((x, y) => x + y, 0), 0);
  eq(`aging sum@${to}`, agingSum, Object.values(e.clients).reduce((a, x) => a + Math.max(x.closing, 0), 0));
  // commission per collector
  for (const d of book.delegates)
    eq(`commission delegate${d.id}@${to}`, s.delegates[d.id].comm, expectedCommission(book, d.id, to));
  // stock conservation
  for (const p of book.products) {
    const qty = book.openings.filter(o => o.openingType === 'inventory' && o.prodId === p.id && o.date <= to).reduce((a, o) => a + o.qty, 0)
      + book.purchases.filter(x => x.date <= to).flatMap(x => x.items).filter(i => i.prodId === p.id).reduce((a, i) => a + i.qty, 0)
      - book.purchaseReturns.filter(x => x.date <= to).flatMap(x => x.items).filter(i => i.prodId === p.id).reduce((a, i) => a + i.qty, 0)
      - book.invoices.filter(x => x.date <= to).flatMap(x => x.items).filter(i => i.prodId === p.id).reduce((a, i) => a + i.qty, 0)
      + book.returns.filter(x => x.date <= to).flatMap(x => x.items).filter(i => i.prodId === p.id).reduce((a, i) => a + i.qty, 0);
    eq(`stock ${p.id}@${to}`, s.stock[p.id], qty);
  }
  // supplier payable
  const sup = book.purchases.filter(x => x.date <= to).reduce((a, x) => a + x.net - x.paid, 0)
    - book.purchaseReturns.filter(x => x.date <= to).reduce((a, x) => a + x.total, 0)
    - book.supplierPayments.filter(x => x.date <= to).reduce((a, x) => a + x.amount, 0);
  eq(`supplier balance@${to}`, s.suppliers[9].balance, sup);
  // expenses summary
  eq(`expenses@${to}`, s.expenses.total,
     book.expenses.filter(x => inP(x.date, '2026-01-01', to)).reduce((a, x) => a + x.amount, 0));
  // cash (cash method only) movement Jan1..to
  const cashIn = book.invoices.filter(x => inP(x.date,'2026-01-01',to) && x.method === 'cash').reduce((a,x)=>a+x.paid,0)
    + book.collections.filter(x => inP(x.date,'2026-01-01',to) && x.method === 'cash').reduce((a,x)=>a+x.amount,0);
  const cashOut = book.returns.filter(x => inP(x.date,'2026-01-01',to)).reduce((a,x)=>a+x.cashRefunded,0)
    + book.purchases.filter(x => inP(x.date,'2026-01-01',to) && x.method === 'cash').reduce((a,x)=>a+x.paid,0)
    + book.supplierPayments.filter(x => inP(x.date,'2026-01-01',to) && x.method === 'cash').reduce((a,x)=>a+x.amount,0)
    + book.expenses.filter(x => inP(x.date,'2026-01-01',to) && x.method === 'cash').reduce((a,x)=>a+x.amount,0)
    + book.commissionPayments.filter(x => inP(x.date,'2026-01-01',to) && x.method === 'cash').reduce((a,x)=>a+x.amount,0);
  eq(`cash movement@${to}`, s.cash.byMethod.cash.movement, cashIn - cashOut);
}

// ── Period split additivity: Jan + Feb + Mar flows = Q1 flows ────────────
const months = [['2026-01-01','2026-01-31'],['2026-02-01','2026-02-28'],['2026-03-01','2026-03-31']];
const q1 = snapshot(book, { from: '2026-01-01', to: '2026-03-31' });
for (const field of ['sales','paid','returnsGross','retDeducted','cashRefund','adjustments','netSales']) {
  const sum = months.reduce((a, [f, t]) => a + snapshot(book, { from: f, to: t }).period[field], 0);
  eq(`period split ${field}`, sum, q1.period[field]);
}
for (const c of book.clients) {
  const feb = snapshot(book, { from: '2026-02-01', to: '2026-02-28' });
  const jan = snapshot(book, { from: '2026-01-01', to: '2026-01-31' });
  eq(`client${c.id} Feb opening = Jan closing`, feb.clients[c.id].opening, jan.clients[c.id].closing);
}

// ── Hand-checked Q1 finals ────────────────────────────────────────────────
// Client1: 400 +1800+900 -500-700-300(bank paid inv4) -600 -(200+300 retDed) -50 = 450
eq('hand client1 Q1 closing', q1.clients[1].closing, 450);
// Client2: 1200+450-1200-450=0 ; Client3: -200+800-400+25=225
eq('hand client2 Q1 closing', q1.clients[2].closing, 0);
eq('hand client3 Q1 closing', q1.clients[3].closing, 225);
// Commission A (1.1.90 policy): col1 700 first covers client1 opening 400,
// 300 reaches inv1; inv1 parts paid500+col300=800 retained (cap
// 1800-600 returns-50 discount=1150, collected1250-cash100) => 80;
// client3 col3 400@10=40 (opening -200 is credit, no bucket) => A=120.
eq('hand commission A Q1', q1.delegates[7].comm, 120);
// Commission B: inv2 1200@5=60; col2 600: 450 to inv1 (room after opening
// cover) retained part 350@5=17.5 after return2/discount cap, 150 to inv4
// with paid300 => 450@5=22.5; inv5 450@6=27. B=60+17.5+22.5+27=127.
eq('hand commission B Q1', q1.delegates[8].comm, 127);
eq('hand supplier Q1', q1.suppliers[9].balance, 2500-1000-100-800 + 1600-600-500);
eq('hand stock100 Q1', q1.stock[100], 50+10-5-4-3+1+1);
eq('hand expenses Q1', q1.expenses.total, 1425.75);

// ── Lifecycle symmetry: delete each doc, delta = independent model ───────
for (const store of ['invoices','collections','returns','adjustments','expenses','purchases','supplierPayments','commissionPayments','purchaseReturns']) {
  for (const doc of book[store]) {
    const b2 = clone(book); b2[store] = b2[store].filter(x => x.id !== doc.id);
    const s2 = snapshot(b2, { from: '2026-01-01', to: '2026-03-31' });
    const e2 = expected(b2, '2026-01-01', '2026-03-31');
    for (const c of book.clients)
      eq(`delete ${store}#${doc.id} client${c.id}`, s2.clients[c.id].closing, e2.clients[c.id].closing);
    for (const d of book.delegates)
      eq(`delete ${store}#${doc.id} comm${d.id}`, s2.delegates[d.id].comm, expectedCommission(b2, d.id, '2026-03-31'));
  }
}

// ── Invariance: rename item/client/delegate, transfer back, rate change ──
{
  const b2 = clone(book);
  b2.products[0].name = 'سماد جديد'; b2.clients[0].name = 'اسم جديد';
  b2.clients[0].delegateId = 7; b2.delegates[1].commRate = 99;
  const s2 = snapshot(b2, { from: '2026-01-01', to: '2026-03-31' });
  eq('rename/transfer/rate: client1 closing', s2.clients[1].closing, q1.clients[1].closing);
  eq('rename/transfer/rate: comm A', s2.delegates[7].comm, q1.delegates[7].comm);
  eq('rename/transfer/rate: comm B', s2.delegates[8].comm, q1.delegates[8].comm);
  ok('old invoice keeps prodName snapshot', b2.invoices[0].items[0].prodName === 'سماد');
}
// Custody isolation: removing custody moves changes no financial figure
{
  const b2 = clone(book); b2.custodyMoves = [];
  const s2 = snapshot(b2, { from: '2026-01-01', to: '2026-03-31' });
  eq('custody isolation client1', s2.clients[1].closing, q1.clients[1].closing);
  eq('custody isolation comm B', s2.delegates[8].comm, q1.delegates[8].comm);
  eq('custody isolation cash', s2.cash.closing, q1.cash.closing);
  // custody qty: A load20 - inv1 5 + ret1 1 =16 ; B load10 - inv4 3 + ret2 1 =8 (client2 inv2 is B but before load? inv2 Jan6 qty4)
  eq('custody A prod100', q1.custody[7][100], 20 - 5 - 0 + 1 - 0); // client3 inv3 is prod300
  eq('custody B prod100', q1.custody[8][100], 10 - 4 - 3 + 1);
}
// Statement breakdown + WhatsApp parity for client 1
{
  const led = C.acctClientLedger(book, { from: '2026-01-01', to: '2026-03-31', bl: 'history' });
  for (const row of led.rows) {
    const bd = M187.B183.stmBreakdown(row);
    eq(`statement breakdown client${row.clientId} computed=closing`, bd.computed, bd.closing);
    ok(`statement breakdown client${row.clientId} ok flag`, bd.ok === true);
    eq(`statement returnsDiff client${row.clientId}`, bd.returnsDiff, 0);
  }
}
// Export/import + encrypted roundtrip identity
{
  const payload = { app: 'Rikaz Pro', version: 10, settings: { company: 'شركة تجريبية' }, ...clone(book) };
  const v = M.B1.b1ValidateBackup(clone(payload));
  ok('export validates', !v.errors || v.errors.length === 0, JSON.stringify(v.errors || []).slice(0, 300));
  const enc = await M.B1.b1EncryptBackup(clone(payload), 'pass-1234');
  const dec = await M.B1.b1DecryptBackup(enc, 'pass-1234');
  const s2 = snapshot(dec.data || dec, { from: '2026-01-01', to: '2026-03-31' });
  eq('encrypted roundtrip client1', s2.clients[1].closing, q1.clients[1].closing);
  eq('encrypted roundtrip comm B', s2.delegates[8].comm, q1.delegates[8].comm);
}
// Book problems: clean story must report none
{
  const probs = C.acctBookProblems(book);
  const list = Array.isArray(probs) ? probs : (probs.problems || []);
  ok('book problems empty', list.length === 0, JSON.stringify(list).slice(0, 400));
}

console.log(JSON.stringify({ checks, fails: fails.length, failList: fails.slice(0, 40) }, null, 1));
process.exit(fails.length ? 1 : 0);
