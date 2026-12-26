import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const n2 = v => { const x = Number(v); if (!Number.isFinite(x)) return 0;
  return Math.sign(x) * Math.round((Math.abs(x) + Number.EPSILON) * 100) / 100; };
const isoDate = v => { if (!v) return null; const s = String(v).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return (d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3]) ? s.slice(0, 10) : null; };
const retNet = r => n2(n2(r && r.total) - n2(r && r.cashRefunded));
const adjNet = a => { const v = n2(a && a.amount); return a && a.kind === 'increase' ? n2(-v) : v; };
const coreSrc = html.split('/*B25-CORE-START*/')[1].split('/*B25-CORE-END*/')[0];
const core = new Function('n2', 'isoDate', 'retNet', 'adjNet',
  coreSrc + '; return {acctExpensesReport};')(n2, isoDate, retNet, adjNet);

const book = () => ({
  expenseItems: [{ id: 1, name: 'إيجار' }, { id: 2, name: 'نقل وشحن' }, { id: 3, name: 'صيانة سيارة' }],
  expenses: [
    { id: 'a', expenseItemId: 1, itemName: 'إيجار', amount: 5000, date: '2026-12-01', method: 'cash' },
    { id: 'b', expenseItemId: 2, itemName: 'نقل وشحن', amount: 300.50, date: '2026-12-01', method: 'cash', note: 'مشوار' },
    { id: 'c', expenseItemId: 2, itemName: 'نقل وشحن', amount: 200, date: '2026-12-15', method: 'bank' },
    { id: 'd', expenseItemId: 3, itemName: 'صيانة سيارة', amount: 750, date: '2026-12-31', method: 'cash' },
    { id: 'e', expenseItemId: 1, itemName: 'إيجار', amount: 5000, date: '2026-11-30', method: 'cash' },
    { id: 'f', expenseItemId: null, itemName: 'ضيافة', amount: 120, date: '2026-12-10', method: 'cash' },
  ],
  invoices: [], returns: [], adjustments: [], finSettlements: [],
});

test('expenses report: period inclusive boundaries, totals per name, grand total', () => {
  const r = core.acctExpensesReport(book(), '2026-12-01', '2026-12-31', null);
  assert.equal(r.count, 5); // Nov 30 excluded, Dec 1 + Dec 31 included
  assert.equal(r.total, 6370.50);
  const by = Object.fromEntries(r.byName.map(g => [g.name, g]));
  assert.equal(by['إيجار'].total, 5000); assert.equal(by['إيجار'].count, 1);
  assert.equal(by['نقل وشحن'].total, 500.50); assert.equal(by['نقل وشحن'].count, 2);
  assert.equal(by['صيانة سيارة'].total, 750);
  assert.equal(by['ضيافة'].total, 120); // legacy no-id expense grouped by name
});

test('filter by name incl custom category and legacy name', () => {
  assert.equal(core.acctExpensesReport(book(), '2026-12-01', '2026-12-31', 2).total, 500.50);
  assert.equal(core.acctExpensesReport(book(), '2026-12-01', '2026-12-31', '3').count, 1);
  assert.equal(core.acctExpensesReport(book(), '2026-12-01', '2026-12-31', 'name:ضيافة').total, 120);
  assert.equal(core.acctExpensesReport(book(), '2026-12-02', '2026-12-14', null).total, 120);
});

test('report total is expenses total only — no net-profit deduction claim', () => {
  const b = book();
  const rep = core.acctExpensesReport(b, '2026-12-01', '2026-12-31', null);
  assert.equal(rep.total, 6370.50);
  assert.equal('net' in rep, false);
  assert.ok(html.includes('id="page-profits"'), 'profits only on its password page');
  assert.match(html, /id="page-expenses"/);
  assert.match(html, /id="sb-expenses"/);
});

test('edit/delete/rename reflect in report', () => {
  const b = book();
  b.expenses.find(e => e.id === 'c').amount = 450;            // edit amount
  b.expenses = b.expenses.filter(e => e.id !== 'd');          // delete
  b.expenseItems.find(x => x.id === 2).name = 'نقل';          // rename category
  const r = core.acctExpensesReport(b, '2026-12-01', '2026-12-31', null);
  assert.equal(r.total, 5870.50);
  assert.ok(r.byName.some(g => g.name === 'نقل' && g.total === 750.50));
});

test('UI: reports page panel, short labels, RTL dates, print + CSV', () => {
  assert.match(html, /showRep\('expensesrep'\)/);
  assert.match(html, /id="rpanel-expensesrep"/);
  assert.match(html, /تقرير المصروفات/);
  assert.match(html, /id="rExpItem"/);
  assert.match(html, /id="rExpFrom" lang="ar-EG" dir="ltr"/);
  assert.match(html, /id="rExpTo" lang="ar-EG" dir="ltr"/);
  assert.match(html, /genExpensesRep\(\)/);
  assert.match(html, /printExpensesRep\(\)/);
  assert.match(html, /csvExpensesRep\(\)/);
  assert.match(html, /defaultPeriod\(\)/);
});

test('summary + detailed modes: grouped by category, totals reconcile', () => {
  const b = book();
  const r = core.acctExpensesReport(b, '2026-12-01', '2026-12-31', null);
  // summary: each category own total, Arabic name order, sum = grand total
  const names = r.byName.map(g => g.name);
  assert.deepEqual(names, [...names].sort((x, y) => x.localeCompare(y, 'ar')));
  assert.equal(n2(r.byName.reduce((s, g) => s + g.total, 0)), r.total);
  // detailed: groups in same category order, entries date-ordered inside, subtotals match summary
  assert.deepEqual(r.detailGroups.map(g => g.name), names);
  for (const g of r.detailGroups) {
    assert.equal(n2(g.rows.reduce((s, x) => s + x.amount, 0)), g.total);
    assert.equal(g.rows.length, g.count);
    const dates = g.rows.map(x => x.date);
    assert.deepEqual(dates, [...dates].sort());
  }
  const detailedSum = n2(r.detailGroups.flatMap(g => g.rows).reduce((s, x) => s + x.amount, 0));
  assert.equal(detailedSum, r.total);
  // filtered detailed/summary reconcile too
  const f = core.acctExpensesReport(b, '2026-12-01', '2026-12-31', 2);
  assert.equal(f.byName.length, 1); assert.equal(f.detailGroups[0].total, 500.50);
  assert.match(html, /id="rExpMode"/);
  assert.match(html, /<option value="summary">إجمالي<\/option><option value="detail">تفصيلي<\/option>/);
});
