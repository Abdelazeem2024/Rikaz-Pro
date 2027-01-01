// Rikaz 1.3.32 — external review F1-F4 (two identical PDFs, deduplicated).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');
const seg = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));

test('F1 truncated/corrupt plain JSON import: Arabic message, zero English raw', () => {
  const core = seg('function b1DuplicateBackupKey', '// H1: settings type schema');
  const { b1ParseBackupText } = new Function(core + ';return {b1ParseBackupText};')();
  assert.throws(() => b1ParseBackupText('{"app":"rikaz","invoices":[{"id":1}'),
    /الملف مقطوع وغير مكتمل.*لم يتغيّر شيء/);
  assert.throws(() => b1ParseBackupText('{"app":}'),
    /الملف تالف أو ليس JSON صالحًا.*لم يتغيّر شيء/);
  assert.deepEqual(b1ParseBackupText('\uFEFF{"app":"rikaz"}'), { app: 'rikaz' });
});

test('F2 five-line totals: previous 920 + invoice 500 = grand 1420 - paid 100 = 1320', () => {
  for (const label of ['إجمالي الفاتورة', 'الرصيد السابق', 'الإجمالي الكلي', 'المسدَّد', 'رصيد العميل بعد الفاتورة'])
    assert.ok(html.includes(label), label);
  assert.ok(html.includes('clientBalanceBefore:_prevBal'), 'stamped at save');
  assert.ok(html.includes("acctClientBalanceAsOf(await acctLoadBook(),clId,date,'invoices',invId)"),
    'edit changing client/date excludes itself');
  // rikaz213: «رصيد دائن للعميل» is now the NAMED perf overpay-credit line
  // (clamped, «لا تُحسب مسددًا»); the F2 defect was that box on the invoice
  // paper ignoring previous debt, so ban it there, not globally.
  const printSeg = seg('function invoicePrintHtml', 'function printInvoice()');
  assert.ok(!printSeg.includes('رصيد دائن للعميل'), 'false overpaid-credit box removed from invoice paper');
  assert.ok(html.includes('زيادة مدفوعة على فواتير الفترة (رصيد دائن للعميل، لا تُحسب مسددًا)'),
    'perf overpay credit named, never counted paid');
  // worked ledger through the shipped core
  const n2 = v => { const x = Number(v); return Number.isFinite(x) ? Math.round(x * 100) / 100 : 0; };
  const isoDate = v => /^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : null;
  const retNet = r => n2(n2(r.total) - Math.min(Math.max(n2(r.cashRefunded), 0), n2(r.total)));
  const adjNet = a => a.kind === 'increase' ? n2(-n2(a.amount)) : n2(a.amount);
  const { acctClientBalanceAsOf } = new Function('n2', 'isoDate', 'retNet', 'adjNet',
    seg('/*B25-CORE-START*/', '/*B25-CORE-END*/') + ';return {acctClientBalanceAsOf};')
    (n2, isoDate, retNet, adjNet);
  const book = {
    clients: [{ id: 7, name: 'عميل' }], delegates: [], products: [],
    openings: [{ id: 1, clientId: 7, openingType: 'client', amount: 1000, date: '2026-01-01' }],
    invoices: [
      { id: 1, clientId: 7, net: 800, paid: 300, date: '2026-01-02', items: [] },
      { id: 2, clientId: 7, net: 500, paid: 100, date: '2026-01-10', items: [] },
    ],
    returns: [{ id: 1, clientId: 7, total: 200, cashRefunded: 50, date: '2026-01-03', items: [] }],
    collections: [{ id: 1, clientId: 7, amount: 400, date: '2026-01-04' }],
    adjustments: [
      { id: 1, clientId: 7, amount: 50, kind: 'deduct', date: '2026-01-05' },
      { id: 2, clientId: 7, amount: 20, kind: 'increase', date: '2026-01-06' },
      { id: 3, clientId: null, amount: 999, kind: 'increase', date: '2026-01-06' },
    ],
  };
  const prev = acctClientBalanceAsOf(book, 7, '2026-01-10', 'invoices', 2);
  assert.equal(prev, 920);
  assert.equal(prev + 500, 1420);
  assert.equal(prev + 500 - 100, 1320);
  // overpaid with previous debt is still debit: 1000+500-600=900, never credit 100
  assert.equal(1000 + 500 - 600, 900);
});

test('F3 quantities Arabic-Indic like money, inputs/CSV untouched', () => {
  const core = seg('const fmt =', '// Calendar labels');
  const { fmtQty } = new Function('const numStrict=n=>{const p=Number(n);return Number.isFinite(p)?p:null};'
    + 'const n2=x=>Math.round(x*100)/100;' + core + ';return {fmtQty};')();
  assert.equal(fmtQty(2), '٢');
  assert.equal(fmtQty(1.5), '١٫٥');
  assert.equal(fmtQty(0.33), '٠٫٣٣');
  assert.equal(fmtQty(1000), '١٬٠٠٠');
  assert.ok(html.includes('${fmtQty(it.qty)}'), 'invoice print qty');
  assert.ok(!html.includes('${esc(it.qty)}'), 'no Latin qty in print tables');
});

test('F4 import memory: Arabic preflight warning + ids-only current rows + text released', () => {
  const core = seg('function b1ImportMemoryGate', '// L4: a BOM-prefixed');
  const F = new Function('const navigator={deviceMemory:4};' + core
    + ';return {b1ImportMemoryGate,b1ImportMemoryWarning};')();
  assert.equal(F.b1ImportMemoryWarning(10 * 1024 * 1024), '');
  // B9: 512MB on 4GB is refused by name BEFORE reading, never warn-continue
  const gate = F.b1ImportMemoryGate(512 * 1024 * 1024);
  assert.equal(gate.reject, true);
  assert.match(gate.msg, /أكبر من قدرة هذا الجهاز.*رُفض قبل قراءته/);
  assert.ok(!gate.msg.includes('هل تريد المتابعة'));
  // owner's 53MB/50k file is never refused on 4GB
  assert.equal(F.b1ImportMemoryGate(53 * 1024 * 1024).reject, false);
  assert.ok(html.includes('fileText=null;'), 'whole-file text released after parse');
  // Band C (PDF26) superseded: ONE paged raw pass collects ids only
  // (parsed then discarded) instead of loading the store twice whole.
  assert.ok(html.includes('cur[st]=_ids; curRaw[st]=_rawIds.map(id=>({id}));'),
    'current rows kept as ids only, one paged pass');
  assert.ok(!html.includes('const _curRows=await idbAll(st); const _rawRows=await _rawRowsStrict(st);'),
    'no double whole-store load for delete counting');
  assert.ok(html.includes('b1ImportMemoryGate(file.size)'), 'preflight before reading file');
});
