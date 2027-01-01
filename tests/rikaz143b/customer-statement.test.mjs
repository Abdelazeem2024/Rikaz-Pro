// Rikaz 1.3.43b — customer statement sheet rules, rendered from the real
// showStatement in index.html:
//  * opening row/line only if an opening balance exists;
//  * sale + its payment = ONE row, بيان «فاتورة بيع» (debit + credit on it);
//  * sale + return = two consecutive rows; return + payment = two rows;
//  * بيان labels: فاتورة بيع / فاتورة مرتجع / سداد (return بيان is exactly
//    «فاتورة مرتجع», nothing appended);
//  * document number = manual number only, never the automatic number;
//  * balances and debit/credit totals preserved exactly.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const seg = (a, b) => { const i = html.indexOf(a); assert.ok(i >= 0, a);
  const j = html.indexOf(b, i); assert.ok(j > i, b); return html.slice(i, j); };

const n2 = v => { const x = Number(v); if (!Number.isFinite(x)) return 0;
  return Math.sign(x) * Math.round((Math.abs(x) + Number.EPSILON) * 100) / 100; };
const esc = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const fmt = n => n2(n).toFixed(2);
const retNet = r => n2(n2(r && r.total) - n2(r && r.cashRefunded));
const adjNet = a => { const v = n2(a && a.amount);
  if (a && a.kind === 'reversal') return a.reversalOrigKind === 'increase' ? n2(-v) : v;
  return a && a.kind === 'increase' ? n2(-v) : v; };

let book;
const C = { clients: [{ id: 1, name: 'عميل الاختبار', phone: '0100', delegateId: 7, route: 'خط أ' }],
  delegates: [{ id: 7, name: 'مندوب الشركة' }],
  settings: { company: 'شركة الاختبار', invPrefix: 'INV' } };
const emptyBook = () => ({ invoices: [], returns: [], collections: [], adjustments: [], openings: [] });

// Independent mini-ledger: opening = every contribution before the period,
// movement = contributions inside it, closing = opening + movement.
function acctClientLedger(bk, { from = null, to = null } = {}) {
  const inP = d => (!from || d >= from) && (!to || d <= to);
  const before = d => from && d < from;
  const row = { clientId: 1, name: 'عميل الاختبار', route: 'خط أ', delegateId: 7,
    frozen: false, orphan: false, opening: 0, movement: 0, closing: 0, docCount: 0,
    sales: 0, count: 0, paidOnInvoices: 0, paidInvCount: 0, collections: 0, colCount: 0,
    retDeducted: 0, retCount: 0, returnsGross: 0, cashRefund: 0,
    adjIncrease: 0, adjIncCount: 0, adjDeduct: 0, adjDeductCount: 0,
    openingsIn: 0, openInCount: 0, netSales: 0 };
  const add = (date, contrib, fill) => {
    if (before(date)) row.opening = n2(row.opening + contrib);
    else if (inP(date)) { row.movement = n2(row.movement + contrib); row.docCount++; if (fill) fill(); }
  };
  for (const i of bk.invoices) add(i.date, n2(i.net - i.paid), () => {
    row.sales = n2(row.sales + i.net); row.count++;
    row.paidOnInvoices = n2(row.paidOnInvoices + i.paid); if (i.paid) row.paidInvCount++; });
  for (const r of bk.returns) add(r.date, n2(-retNet(r)), () => {
    row.retDeducted = n2(row.retDeducted + retNet(r)); row.retCount++;
    row.returnsGross = n2(row.returnsGross + r.total);
    row.cashRefund = n2(row.cashRefund + n2(r.cashRefunded)); });
  for (const c of bk.collections) add(c.date, n2(-c.amount), () => {
    row.collections = n2(row.collections + c.amount); row.colCount++; });
  for (const a of bk.adjustments) add(a.date, n2(-adjNet(a)), () => {
    if (a.kind === 'increase') { row.adjIncrease = n2(row.adjIncrease + a.amount); row.adjIncCount++; }
    else { row.adjDeduct = n2(row.adjDeduct + a.amount); row.adjDeductCount++; } });
  for (const o of bk.openings) add(o.date, n2(o.amount), () => {
    row.openingsIn = n2(row.openingsIn + o.amount); row.openInCount++; });
  row.closing = n2(row.opening + row.movement);
  row.netSales = n2(row.sales - row.retDeducted);
  return { rows: [row], total: { debit: Math.max(0, row.closing),
      credit: Math.max(0, -row.closing), closing: row.closing },
    frozen: { debit: 0, credit: 0 }, frozenRows: [], orphanRows: [] };
}

const els = new Map();
const mkEl = id => ({ id, value: '', innerHTML: '', style: {}, parentElement: null,
  querySelectorAll: () => [], querySelector: () => null });
const documentStub = { getElementById(id) {
  if (!els.has(id)) els.set(id, mkEl(id)); return els.get(id); } };
Object.entries({ stmType: 'detail', stmClId: '1', stmFrom: '2026-01-01',
  stmTo: '2026-12-31', stmDl: '' })
  .forEach(([id, v]) => { documentStub.getElementById(id).value = v; });

// rikaz213: detailed statement mine() keys invoices/clients with acctKey
// and attributes via acctDocDelegate/acctReturnAllocations (allocation
// source, frozen-none respected) — extract the shipped core, no stubs.
const isoDate = v => { if (!v) return null; const s = String(v).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null; };
const core213 = new Function('n2', 'isoDate', 'retNet', 'adjNet',
  seg('/*B25-CORE-START*/', '/*B25-CORE-END*/')
  + ';return {acctKey,acctDocDelegate,acctReturnAllocations};')(n2, isoDate, retNet, adjNet);

const src = [
  seg('function custDisplayName(name){', 'function waReportText'),
  seg('function stmBreakdown(row){', '// note18'),
  seg('function _repVal(id)', 'async function showLastInv()'),
].join('\n');
const app = new Function(
  'n2', 'esc', 'fmt', 'fmtQty', 'dTxt', 'periodTxt', 'document', 'C',
  'acctId', 'acctSameId', 'acctInPeriod', 'acctDocSort', 'acctLoadBook',
  'acctClientLedger', 'acctSplitExact', 'acctCondition', 'retNet', 'adjNet',
  'coName', 'coHeadSubHtml', 'repDlLabel', 'remLabel', 'defaultPeriod',
  '_rangeRefusal', 'showToast', 'waSnapSet', 'waPeriodLabel',
  'acctKey', 'acctDocDelegate', 'acctReturnAllocations',
  src + ';return {showStatement};')(
  n2, esc, fmt, v => String(v), v => esc(String(v || '—')),
  (f, t) => f && t ? `من ${f} إلى ${t}` : 'كل الفترات',
  documentStub, C,
  v => { const n = Number(v); return v === '' || v == null || !Number.isFinite(n) ? null : n; },
  (a, b) => a != null && b != null && String(a) === String(b),
  (d, f, t) => (!f || d >= f) && (!t || d <= t),
  (a, b) => a.date < b.date ? -1 : a.date > b.date ? 1
    : (a.createdAt || 0) - (b.createdAt || 0),
  async () => book, acctClientLedger,
  (total, weights) => { const sum = weights.reduce((s, w) => s + w, 0);
    if (!sum) return weights.map(() => 0);
    const out = weights.map(w => n2(total * w / sum));
    out[out.length - 1] = n2(total - out.slice(0, -1).reduce((s, x) => s + x, 0));
    return out; },
  it => it.condition || 'ok', retNet, adjNet,
  () => 'شركة الاختبار', () => '', () => '',
  v => v > 0 ? 'مدين' : v < 0 ? 'دائن (له)' : 'مسدد',
  () => ({ from: '2026-01-01', to: '2026-12-31' }), () => false,
  () => {}, () => {}, (f, t) => `من ${f} إلى ${t}`,
  core213.acctKey, core213.acctDocDelegate, core213.acctReturnAllocations);

async function render(type = 'detail') {
  documentStub.getElementById('stmType').value = type;
  await app.showStatement();
  return documentStub.getElementById('stmContent').innerHTML;
}
// tbody rows as cell-text arrays: date|doc|بيان|item|qty|price|total|dr|cr|balance
function rowsOf(out) {
  const body = out.split('<tbody>')[1].split('</tbody>')[0];
  return [...body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(m =>
    [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)]
      .map(c => c[1].replace(/<[^>]+>/g, '').trim()));
}
const inv = over => ({ id: 1, num: 1001, clientId: 1, delegateId: 7,
  date: '2026-02-01', createdAt: 1, net: 1000, paid: 0, refNum: '',
  items: [{ prodName: 'سماد', qty: 1, price: 1000, total: 1000 }], ...over });
const ret = over => ({ id: 2, num: 501, clientId: 1, delegateId: 7,
  date: '2026-02-02', createdAt: 2, total: 300, cashRefunded: 0,
  manualInvoiceRef: '', reason: 'تالف',
  items: [{ prodName: 'سماد', qty: 1, price: 300, total: 300, condition: 'ok' }], ...over });

test('sale + payment: ONE row, بيان فاتورة بيع, debit+credit together, manual no only', async () => {
  book = emptyBook();
  book.invoices.push(inv({ paid: 400, refNum: '55' }));
  const out = await render();
  const rows = rowsOf(out);
  assert.equal(rows.length, 1, 'exactly one row');
  assert.deepEqual([rows[0][1], rows[0][2], rows[0][7], rows[0][8], rows[0][9]],
    ['55', 'فاتورة بيع', '1000.00', '400.00', '600.00']);
  assert.ok(!out.includes('INV-1001'), 'automatic number never shown');
  assert.ok(!out.includes('مدفوع على الفاتورة'), 'no separate payment row');
  assert.ok(!out.includes('رصيد افتتاحي'), 'no opening row when none exists');
  assert.ok(out.includes('id="stmClose">600.00<'), 'closing preserved');
});

test('sale + return: two consecutive rows, return بيان exactly فاتورة مرتجع', async () => {
  book = emptyBook();
  book.invoices.push(inv({}));
  book.returns.push(ret({ manualInvoiceRef: '77' }));
  const out = await render();
  const rows = rowsOf(out);
  assert.equal(rows.length, 2, 'two consecutive rows');
  assert.deepEqual([rows[0][1], rows[0][2], rows[0][7], rows[0][9]],
    ['—', 'فاتورة بيع', '1000.00', '1000.00'], 'no manual ref -> dash, not INV-');
  assert.deepEqual([rows[1][1], rows[1][2], rows[1][8], rows[1][9]],
    ['77', 'فاتورة مرتجع', '300.00', '700.00']);
  assert.ok(!out.includes('RET-501') && !out.includes('INV-1001'));
  assert.ok(!rows[1][2].includes('تالف') && !rows[1][2].includes('إجمالية'),
    'return بيان carries nothing extra');
  assert.ok(out.includes('id="stmClose">700.00<'));
});

test('return + payment: two rows, payment بيان سداد, manual number only', async () => {
  book = emptyBook();
  book.returns.push(ret({ date: '2026-02-01', createdAt: 1 }));
  book.collections.push({ id: 3, num: 9, clientId: 1, delegateId: 7,
    date: '2026-02-02', createdAt: 2, amount: 200 });
  const out = await render();
  const rows = rowsOf(out);
  assert.equal(rows.length, 2, 'two rows, payment not merged into return');
  assert.deepEqual([rows[0][1], rows[0][2], rows[0][8], rows[0][9]],
    ['—', 'فاتورة مرتجع', '300.00', '-300.00']);
  assert.deepEqual([rows[1][1], rows[1][2], rows[1][8], rows[1][9]],
    ['—', 'فاتورة سداد', '200.00', '-500.00']);
  assert.ok(!out.includes('سند'), 'no voucher label/number');
  assert.ok(out.includes('id="stmClose">-500.00<'));
});

test('opening row only if it exists; balance carried through sale+payment', async () => {
  book = emptyBook();
  book.openings.push({ id: 4, openingType: 'client', clientId: 1,
    date: '2025-12-01', createdAt: 0, amount: 900 });
  book.invoices.push(inv({ paid: 1000, refNum: '60' }));
  const out = await render();
  const rows = rowsOf(out);
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0][2], rows[0][9]], ['رصيد افتتاحي', '900.00']);
  assert.deepEqual([rows[1][2], rows[1][7], rows[1][8], rows[1][9]],
    ['فاتورة بيع', '1000.00', '1000.00', '900.00']);
  assert.ok(out.includes('افتتاحي 900.00 + حركة 0.00'));
  assert.ok(out.includes('id="stmClose">900.00<'));
});

test('summary: opening line only if it exists', async () => {
  book = emptyBook();
  let out = await render('summary');
  assert.ok(!out.includes('رصيد افتتاحي'), 'empty statement shows no opening line');
  book.openings.push({ id: 4, openingType: 'client', clientId: 1,
    date: '2025-12-01', createdAt: 0, amount: 900 });
  out = await render('summary');
  assert.ok(out.includes('رصيد افتتاحي'), 'existing opening is shown');
  assert.ok(out.includes('900.00'));
});

test('multi-item sale + payment: payment on the sale, no extra row, totals preserved', async () => {
  book = emptyBook();
  book.invoices.push(inv({ paid: 250, refNum: '9', items: [
    { prodName: 'أ', qty: 1, price: 600, total: 600 },
    { prodName: 'ب', qty: 1, price: 400, total: 400 }] }));
  const out = await render();
  const rows = rowsOf(out);
  assert.equal(rows.length, 2, 'item rows only, no payment row');
  assert.equal(rows[0][2], 'فاتورة بيع');
  assert.deepEqual([rows[1][7], rows[1][8], rows[1][9]], ['400.00', '250.00', '750.00']);
  assert.ok(out.includes('<td colspan="7">الإجماليات</td><td>1000.00</td><td>250.00</td><td>750.00</td>'),
    'gross debit/credit totals preserved');
});

test('return with cash refund: one return row, deducted credit only, balance preserved', async () => {
  book = emptyBook();
  book.returns.push(ret({ total: 600, cashRefunded: 200, manualInvoiceRef: '88',
    items: [{ prodName: 'سماد', qty: 1, price: 600, total: 600, condition: 'ok' }] }));
  const out = await render();
  const rows = rowsOf(out);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0][1], rows[0][2], rows[0][8], rows[0][9]],
    ['88', 'فاتورة مرتجع', '400.00', '-400.00']);
  assert.equal((out.match(/مسترد نقدًا/g)||[]).length,0,'U8 return row no extras');
  assert.ok(out.includes('id="stmClose">-400.00<'));
});

test('no-item documents keep the exact labels; adjustment/سداد doc = manual only', async () => {
  book = emptyBook();
  book.invoices.push(inv({ items: [], net: 500, paid: 500, refNum: '31' }));
  book.returns.push(ret({ items: [], total: 100, date: '2026-02-03', createdAt: 3 }));
  book.adjustments.push({ id: 5, num: 12, clientId: 1, delegateId: 7,
    date: '2026-02-04', createdAt: 4, kind: 'deduct', amount: 50,
    manualInvoiceRef: 'A-1', reason: 'خصم' });
  book.collections.push({ id: 6, num: 10, clientId: 1, delegateId: 7,
    date: '2026-02-05', createdAt: 5, amount: 100, manualInvoiceRef: 'C-2' });
  const out = await render();
  const rows = rowsOf(out);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map(r => r[2]),
    ['فاتورة بيع', 'فاتورة مرتجع', 'خصم — خصم', 'فاتورة سداد']);
  assert.deepEqual(rows.map(r => r[1]), ['31', '—', 'A-1', 'C-2']);
  assert.deepEqual([rows[0][7], rows[0][8], rows[0][9]], ['500.00', '500.00', '0.00']);
  assert.equal(rows[3][9], '-250.00', 'closing = 0 -100 -50 -100');
  assert.ok(!out.includes('ADJ-') && !out.includes('بلا بنود'));
  assert.ok(out.includes('id="stmClose">-250.00<'));
});

test('statement segment carries none of the old labels/automatic numbers', () => {
  const stmt = seg('async function showStatement()', 'function printStm()');
  for (const bad of ['مدفوع على الفاتورة', "'سند تحصيل'", 'RET-', 'ADJ-',
    "esc(prefix)+'-'", 'مرتجعات إجمالية'])
    assert.ok(!stmt.includes(bad), 'absent: ' + bad);
});
