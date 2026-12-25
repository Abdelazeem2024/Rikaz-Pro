// Rikaz 1.1.91 — professional custody simulation (all paths, hand numbers)
// + full-program invariant simulation from a different angle (seeded fuzz
// over the metamorphic story: custody deductions must move custody+warehouse
// exactly and nothing financial; expenses/collections move only their own).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { story, snapshot, clone } from '../rikaz187/lib.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const seg = (a, b) => html.split(a)[1].split(b)[0];
const C = new Function(seg('/*CUSTODY-CORE-START*/', '/*CUSTODY-CORE-END*/') +
  ';return{custodyCompute,custodyReportText};')();
const invFn = html.slice(html.indexOf('function acctInventory'), html.indexOf('function acctPayMethod'));
const acctInventory = new Function('n2', 'isoDate', 'acctKey', 'acctId', invFn + ';return acctInventory;')(
  v => Math.round((Number(v) || 0) * 100) / 100, v => v ? String(v).slice(0, 10) : null,
  v => String(v), v => v);
const products = [{ id: 100, name: 'كالسيوم', unit: 'عبوة' }, { id: 200, name: 'مبيد', unit: 'لتر' }];
const mv = (id, kind, prodId, qty, date, over = {}) => ({ id, kind, delegateId: 5, prodId,
  prodName: prodId === 100 ? 'كالسيوم' : 'مبيد', unit: prodId === 100 ? 'عبوة' : 'لتر', qty, date, ...over });
const doc = (id, date, items, over = {}) => ({ id, num: id, delegateId: 5, clientId: 7, date,
  net: 0, paid: 0, total: 0, cashRefunded: 0, items, ...over });
const it = (prodId, qty) => ({ prodId, prodName: prodId === 100 ? 'كالسيوم' : 'مبيد', qty, price: 50, total: qty * 50 });
// Story: opening stock 100/50.
// 12-20 load 20/10, sell 6/4        -> custody 14/6,  stock 74/36 (load deducts)
// 12-21 return 2 (100), damage 3/0, unload 0/2 -> custody 13/4, stock 76/38
// 12-22 load 5/0, sell 8/0, unload 4/0, damage 0/1 -> custody 6/3, stock 67/38
const moves = [mv('l1', 'load', 100, 20, '2026-12-20'), mv('l2', 'load', 200, 10, '2026-12-20'),
  mv('d1', 'damage', 100, 3, '2026-12-21', { note: 'كسر' }), mv('u1', 'unload', 200, 2, '2026-12-21'),
  mv('l3', 'load', 100, 5, '2026-12-22'), mv('u2', 'unload', 100, 4, '2026-12-22'),
  mv('d2', 'damage', 200, 1, '2026-12-22', { note: 'تسريب' })];
const invoices = [doc(1, '2026-12-20', [it(100, 6), it(200, 4)]), doc(2, '2026-12-22', [it(100, 8)])];
const returns = [doc(3, '2026-12-21', [it(100, 2)])];
const book = (mvx, invx = invoices, retx = returns) => ({
  openings: [{ openingType: 'inventory', prodId: 100, qty: 100, date: '2026-12-01' },
    { openingType: 'inventory', prodId: 200, qty: 50, date: '2026-12-01' }],
  purchases: [], purchaseReturns: [], invoices: invx, returns: retx, custodyMoves: mvx });
const stock = (mvx, asOf = null) => { const s = acctInventory(book(mvx), asOf).byProduct;
  return [s.get('100').qty, s.get('200').qty]; };
const cust = (mvx, cutoff, dl = 5) => C.custodyCompute({ moves: mvx, invoices, returns,
  products, delegateId: dl, delegateName: 'أحمد', cutoff });
const qtyOf = (c, pid) => (c.rows.find(r => r.prodId === pid) || {}).qty;

test('custody sim: every day reconciles custody + warehouse by hand', () => {
  assert.deepEqual([qtyOf(cust(moves, '2026-12-20'), 100), qtyOf(cust(moves, '2026-12-20'), 200)], [14, 6]);
  assert.deepEqual(stock(moves, '2026-12-20'), [80, 40]); // load deducts, custody sale no 2nd
  assert.deepEqual([qtyOf(cust(moves, '2026-12-21'), 100), qtyOf(cust(moves, '2026-12-21'), 200)], [13, 4]);
  assert.deepEqual(stock(moves, '2026-12-21'), [80, 42], 'return to car, damage 0, unload+2');
  const c = cust(moves, '2026-12-22');
  assert.deepEqual([qtyOf(c, 100), qtyOf(c, 200)], [6, 3]);
  assert.deepEqual(stock(moves), [79, 42]);
  for (const r of c.rows)
    assert.equal(r.oldRemaining + r.loadedToday - r.todayNetOut + r.todayOther, r.qty, 'identity ' + r.name);
  assert.deepEqual(c.deductions.map(d => [d.kind, d.prodId, d.qty]),
    [['unload', 100, 4], ['damage', 200, 1]]);
  const wa = C.custodyReportText({ delegateName: 'أحمد', date: '2026-12-22', loadedToday: c.loadedToday,
    oldRows: c.oldRows, deductions: c.deductions, rows: c.rows, warnings: c.warnings });
  assert.match(wa, /خصم من العهدة اليوم \(بدون فاتورة\):/);
  assert.match(wa, /تلف — لا يرجع للمخزن — مبيد — 1 لتر — تسريب/);
  assert.match(wa, /إرجاع للمخزن — سليم — كالسيوم — 4 عبوة/);
});

test('custody sim: edit/delete/transfer/correction/loss recalculate exactly', () => {
  const edited = moves.map(m => m.id === 'd1' ? { ...m, qty: 1 } : m); // damage 3->1
  assert.equal(qtyOf(cust(edited, '2026-12-22'), 100), 8); assert.deepEqual(stock(edited), [79, 42]);
  const deleted = edited.filter(m => m.id !== 'u2'); // delete sound return 4
  assert.equal(qtyOf(cust(deleted, '2026-12-22'), 100), 12); assert.deepEqual(stock(deleted), [75, 42]);
  const more = [...deleted,
    mv('t1', 'transferOut', 100, 2, '2026-12-22', { toDelegateId: 9, pairId: 'p1' }),
    mv('t2', 'transferIn', 100, 2, '2026-12-22', { delegateId: 9, fromDelegateId: 5, pairId: 'p1' }),
    mv('c1', 'correction', 100, -1, '2026-12-22', { note: 'عدّ فعلي' }),
    mv('x1', 'loss', 200, 1, '2026-12-22', { note: 'فقد' })];
  assert.equal(qtyOf(cust(more, '2026-12-22'), 100), 9);
  assert.equal(qtyOf(cust(more, '2026-12-22', 9), 100), 2);
  assert.equal(qtyOf(cust(more, '2026-12-22'), 200), 2);
  assert.deepEqual(stock(more), [75, 42], 'transfer/correction/loss never restock');
  // export -> import identity (JSON round trip) recomputes identically
  const back = JSON.parse(JSON.stringify(more));
  assert.equal(qtyOf(cust(back, '2026-12-22'), 100), 9);
  assert.deepEqual(stock(back), [75, 42]);
});

test('full-program sim: seeded custody deductions move only custody+warehouse', () => {
  let seed = 19191; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let trial = 0; trial < 60; trial++) {
    const b = story(); const before = snapshot(b);
    const dmg = Math.floor(rnd() * 5), unl = Math.floor(rnd() * 5), load = Math.floor(rnd() * 9);
    b.custodyMoves.push(
      { id: 900 + trial, kind: 'damage', delegateId: 7, prodId: 100, prodName: 'سماد', qty: dmg || 1, date: '2026-01-25', note: 'تلف', createdAt: 900 },
      { id: 1000 + trial, kind: 'unload', delegateId: 7, prodId: 100, prodName: 'سماد', qty: unl || 1, date: '2026-01-25', createdAt: 901 },
      { id: 1100 + trial, kind: 'load', delegateId: 7, prodId: 100, prodName: 'سماد', qty: load || 1, date: '2026-01-25', createdAt: 902 });
    const after = snapshot(b);
    assert.equal(after.custody[7][100], before.custody[7][100] - (dmg || 1) - (unl || 1) + (load || 1), 'custody delta');
    assert.equal(after.stock[100], before.stock[100] + (unl || 1) - (load || 1), 'unload adds, load deducts, damage never');
    assert.equal(after.stock[200], before.stock[200]);
    assert.deepEqual(after.clients, before.clients, 'balances untouched');
    assert.deepEqual(after.delegates, before.delegates, 'commission untouched');
    assert.deepEqual(after.cash, before.cash, 'cash untouched');
    assert.deepEqual(after.suppliers, before.suppliers);
    assert.deepEqual(after.expenses, before.expenses);
  }
});
