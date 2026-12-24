// Rikaz 1.2.3 — sheet F: financier counters/codes, settlement annual_rate,
// Arabic numbers. Extracts the shipped functions and runs them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const seg = (a, b) => {
  const i = html.indexOf(a); assert.ok(i >= 0, a);
  const j = html.indexOf(b, i); assert.ok(j > i, b);
  return html.slice(i, j);
};
// numStrict + n2 + fmt, exactly as shipped
const { numStrict, n2, fmt } = new Function(
  seg('function numStrict(', 'function esc(') + ';return {numStrict,n2,fmt};')();

test('numbers: Arabic digits, comma or dot, garbage is — never 0', () => {
  assert.equal(numStrict('1,050'), 1050);
  assert.equal(numStrict('1,5'), 1.5);
  assert.equal(numStrict('1.050,5'), 1050.5);
  assert.equal(numStrict('١٬٠٥٠٫٥٠'), 1050.5);
  assert.equal(numStrict('١٢٣'), 123);
  assert.equal(numStrict(''), 0);
  assert.equal(numStrict('abc'), null);
  assert.equal(fmt('abc'), '—');
  assert.equal(fmt(''), '٠٫٠٠');
  assert.equal(fmt('1,050'), '١٬٠٥٠٫٠٠');
  assert.equal(fmt(1050.5), '١٬٠٥٠٫٥٠');
  assert.equal(n2(2.675), 2.68);
});

test('finNextCode advances past counter, FIN codes and numeric ids', () => {
  const C = { settings: { nextFinId: 1 } };
  const FIN = { financiers: [{ id: '11', code: 'F11' }, { id: '17', code: 'FIN-0017' }] };
  const { finNextCode } = new Function('C', 'FIN',
    seg('function finNextCode()', '// حركات ممول واحد') + ';return {finNextCode};')(C, FIN);
  assert.equal(finNextCode(), 'FIN-0018');
  C.settings.nextFinId = 30;
  assert.equal(finNextCode(), 'FIN-0030', 'a higher counter is honoured');
  C.settings.nextFinId = 'junk';
  assert.equal(finNextCode(), 'FIN-0018', 'a junk counter falls back to the data');
  FIN.financiers = [];
  C.settings.nextFinId = 1;
  assert.equal(finNextCode(), 'FIN-0001');
});

test('b1Counters recomputes every counter from the rows that land', () => {
  const { b1Counters } = new Function(
    seg('function b1Counters(', 'function b1DocErrors(') + ';return {b1Counters};')();
  const c = b1Counters({
    settings: { nextInvNum: 1, nextClId: 1, nextFinId: 1 },
    clients: [{ id: 12 }], products: [{ id: 8 }], delegates: [{ id: 3 }],
    invoices: [{ num: 1040 }], returns: [{ num: 6 }], adjustments: [{ num: 2 }],
    financiers: [{ id: 11 }, { id: 17, code: 'FIN-0017' }],
    suppliers: [{ id: 4 }], purchases: [{ num: 9 }], purchaseReturns: [{ num: 2 }],
    expenses: [{ id: 5, docNum: 7 }], expenseItems: [{ id: 3 }], collections: [{ num: 44 }],
  });
  assert.equal(c.nextInvNum, 1041);
  assert.equal(c.nextClId, 13);
  assert.equal(c.nextPrId, 9);
  assert.equal(c.nextDlId, 4);
  assert.equal(c.nextRetNum, 7);
  assert.equal(c.nextAdjId, 3);
  assert.equal(c.nextFinId, 18, 'financier counter follows ids and FIN codes');
  assert.equal(c.nextSupId, 5);
  assert.equal(c.nextColNum, 45);
  // a counter already ahead of the data is never lowered
  const ahead = b1Counters({ settings: { nextInvNum: 5000 }, invoices: [{ num: 10 }] });
  assert.equal(ahead.nextInvNum, 5000);
});

test('settlement annual_rate: segments price principal x pct x days/365', () => {
  const txs = [
    { finId: 'f1', type: 'deposit', amount: 100000, date: '2025-01-01', createdAt: 1 },
    { finId: 'f1', type: 'addition', amount: 50000, date: '2025-07-02', createdAt: 2 },
    { finId: 'f1', type: 'profit_paid', amount: 9999, date: '2025-08-01', createdAt: 3 },
  ];
  const finTxOf = id => txs.filter(t => String(t.finId) === String(id));
  const finTxPrincipalDelta = t =>
    t.type === 'deposit' || t.type === 'addition' ? n2(t.amount)
    : t.type === 'withdraw' ? -n2(t.amount) : 0;
  const localDate = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
    '-' + String(d.getDate()).padStart(2, '0');
  const { finPeriodSegments } = new Function('n2', 'finTxOf', 'finTxPrincipalDelta', 'localDate',
    seg('function finPeriodSegments(', '// حالة الممول') + ';return {finPeriodSegments};')(
    n2, finTxOf, finTxPrincipalDelta, localDate);
  const r = finPeriodSegments('f1', '2025-01-01', '2026-01-01', 10);
  // 182 days on 100000, then 183 days on 150000, at 10% annual
  const want = n2(n2(100000 * 0.10 * 182 / 365) + n2(150000 * 0.10 * 183 / 365));
  assert.equal(r.totalProfit, want);
  assert.equal(r.finalPrincipal, 150000, 'profit_paid never moves principal');
  assert.equal(r.segments.length, 2);
  // a full year on a flat 100000 at 4% is exactly 4000 (T63 arithmetic)
  txs.length = 1;
  assert.equal(finPeriodSegments('f1', '2025-01-01', '2026-01-01', 4).totalProfit, 4000);
  // the method name is a calculation method everywhere it is validated
  assert.ok((html.match(/'annual_rate','time_weighted','final_balance','manual'/g) || []).length >= 3);
  assert.match(html, /<option value="annual_rate">نسبة ربح سنوية<\/option>/);
});

test('negative feed net: no discount, warning named, clamp only on positive', () => {
  assert.match(html, /const _mgNeg=split\.mg\.net<0; const effDisc=_mgNeg\?0:disc;/);
  assert.match(html, /صافي المغذي سالب \(.*\) — لم يُطبَّق أي خصم/);
  assert.match(html, /disc=Math\.min\(100,Math\.max\(0,disc\)\);/);
  const hyp = (mg, hs, disc) => {
    const eff = mg < 0 ? 0 : Math.min(100, Math.max(0, disc));
    return n2(mg * (1 - eff / 100) + hs);
  };
  assert.equal(hyp(-100, 0, 10), -100);
  assert.equal(hyp(-100, 300, 10), 200);
  assert.equal(hyp(500, 0, 150), 0);
  assert.equal(hyp(500, 0, -20), 500);
});
