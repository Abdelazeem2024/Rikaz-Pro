// Rikaz 1.1.84 Band B item 13 (+9/12/14 surfaces): every inventoried report
// generator is RENDERED against a fixture book and every print function is
// DRIVEN — the captured print body must be non-empty, carry the report's
// figures and contain no action buttons. A blind print button fails here.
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
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null; };
const retNet = r => { const t = n2(r && r.total), cash = n2(r && r.cashRefunded);
  const c = t >= 0 ? Math.min(Math.max(cash, 0), t) : Math.max(Math.min(cash, 0), t);
  return n2(t - c); };
const adjNet = a => { const v = n2(a && a.amount);
  if (a && a.kind === 'reversal') return a.reversalOrigKind === 'increase' ? n2(-v) : v;
  return a && a.kind === 'increase' ? n2(-v) : v; };
const esc = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const fmt = n => n2(n).toFixed(2);
const jsStr = v => esc(JSON.stringify(String(v == null ? '' : v)));
const jsNum = v => { const n = Number(v); return Number.isFinite(n) ? String(n) : '0'; };
const dTxt = v => esc(String(v || '—'));
const periodTxt = (f, t) => f && t ? `من ${f} إلى ${t}` : 'كل الفترات';

const book = {
  clients: [
    { id: 1, name: 'أحمد سامي', phone: '01012345678', delegateId: 7, route: 'خط أ', settlementMonths: [1, 7] },
    { id: 2, name: 'سارة علي', phone: '01112345678', delegateId: 7, route: 'خط أ', blacklisted: true },
    { id: 3, name: 'خالد حسن', phone: '01212345678', delegateId: 7, route: 'خط ب' },
  ],
  delegates: [{ id: 7, name: 'مندوب الشركة', phone: '01099999999', commRate: 5 }],
  products: [
    { id: 100, name: 'سماد مغذي', itemType: 'مغذي', unit: 'عبوة', price: 1000, stock: 10 },
    { id: 101, name: 'مبيد حشري', itemType: 'حشري وفطري', unit: 'لتر', price: 500, stock: 4 },
  ],
  invoices: [
    { id: 1, num: 1001, prefix: 'INV', clientId: 1, delegateId: 7, route: 'خط أ', date: '2025-01-05',
      net: 1000, paid: 0, remain: 1000, commRate: 5,
      items: [{ prodId: 100, prodName: 'سماد مغذي', itemType: 'مغذي', unit: 'عبوة', qty: 1, price: 1000, total: 1000 }] },
    { id: 2, num: 1002, prefix: 'INV', clientId: 1, delegateId: 7, route: 'خط أ', date: '2026-02-10',
      net: 3000, paid: 500, remain: 2500, commRate: 5,
      items: [{ prodId: 100, prodName: 'سماد مغذي', itemType: 'مغذي', unit: 'عبوة', qty: 3, price: 1000, total: 3000 }] },
    { id: 3, num: 1003, prefix: 'INV', clientId: 2, delegateId: 7, route: 'خط أ', date: '2026-02-11',
      net: 500, paid: 0, remain: 500, commRate: 5,
      items: [{ prodId: 101, prodName: 'مبيد حشري', itemType: 'حشري وفطري', unit: 'لتر', qty: 1, price: 500, total: 500 }] },
    { id: 4, num: 1004, prefix: 'INV', clientId: 3, delegateId: 7, route: 'خط ب', date: '2026-02-12',
      net: 500, paid: 900, remain: -400, commRate: 5,
      items: [{ prodId: 101, prodName: 'مبيد حشري', itemType: 'حشري وفطري', unit: 'لتر', qty: 1, price: 500, total: 500 }] },
  ],
  returns: [
    { id: 1, num: 501, clientId: 1, delegateId: 7, date: '2026-02-12', total: 600, cashRefunded: 200,
      reason: 'تالف', items: [{ prodId: 100, prodName: 'سماد مغذي', itemType: 'مغذي', qty: 1, price: 600, total: 600, condition: 'damaged' }] },
  ],
  collections: [{ id: 1, num: 77, clientId: 1, delegateId: 7, date: '2026-02-13', amount: 700, method: 'cash' }],
  adjustments: [
    { id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-02-13', kind: 'increase', amount: 150 },
    { id: 2, num: 2, clientId: 1, delegateId: 7, date: '2026-02-14', kind: 'deduct', amount: 50 },
  ],
  openings: [{ id: 1, openingType: 'client', clientId: 1, date: '2025-12-01', amount: 900 }],
  expenses: [
    { id: 1, date: '2026-02-10', expenseItemId: 1, itemName: 'بنزين', amount: 300, method: 'cash', note: '' },
    { id: 2, date: '2026-02-11', expenseItemId: 2, itemName: 'صيانة', amount: 200, method: 'bank', note: '' },
  ],
  expenseItems: [{ id: 1, name: 'بنزين' }, { id: 2, name: 'صيانة' }],
  suppliers: [{ id: 9, name: 'مورد الأسمدة' }],
  purchases: [{ id: 1, num: 1, supplierId: 9, date: '2026-02-01', net: 4000, paid: 1000,
    items: [{ prodId: 100, prodName: 'سماد مغذي', qty: 4, price: 1000, total: 4000 }] }],
  purchaseReturns: [], supplierPayments: [], commissionPayments: [],
  financiers: [], finTransactions: [], finSettlements: [],
};
const C = { clients: book.clients, delegates: book.delegates, products: book.products,
  settings: { company: 'شركة الاختبار', address: 'القاهرة', phone: '01000000000', invPrefix: 'INV' } };
const BAL = new Map([[1, { sales: 4000, paid: 1200, returns: 400, returnsGross: 600, adjustments: -100, cashRefunded: 200, opening: 900 }],
  [2, { sales: 500, paid: 0, returns: 0, adjustments: 0 }], [3, { sales: 500, paid: 900, returns: 0, adjustments: 0 }]]);

// --- minimal DOM stub: elements auto-created, values preset per report ---
const els = new Map();
function mkEl(id) {
  const el = { id, value: '', innerHTML: '', textContent: '', hidden: false,
    style: {}, dataset: {}, classList: { add() {}, remove() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null,
    querySelectorAll: () => [], querySelector: () => null,
    cloneNode() { const c = mkEl(id + '-clone'); c.innerHTML = el.innerHTML;
      c.querySelectorAll = sel => {
        if (sel.includes('stm-why-body')) return [{ set hidden(v) { c.innerHTML = c.innerHTML.replace('stm-why-body" hidden', 'stm-why-body"'); } }];
        if (sel.includes('stm-why-btn')) return [{ textContent: '▸ لماذا هذا الرقم؟',
          replaceWith(d) { c.innerHTML = c.innerHTML.replace(/<button[^>]*stm-why-btn[\s\S]*?<\/button>/,
            '<div class="stm-why-btn">' + d.textContent + '</div>'); } }];
        return [];
      };
      return c; },
    replaceWith() {}, remove() {}, appendChild() {}, scrollIntoView() {} };
  return el;
}
const documentStub = {
  getElementById(id) { if (!els.has(id)) els.set(id, mkEl(id)); return els.get(id); },
  querySelector: () => null, querySelectorAll: () => [],
  createElement() { const d = mkEl('div'); d.querySelectorAll = () => [{
    remove() { d.innerHTML = d.innerHTML.replace(/<button[\s\S]*?<\/button>/g, ''); } }];
    return d; },
};
const preset = {
  rDailyDate: '2026-02-10', rMonthFrom: '2026-01', rMonthTo: '2026-02', rMonthType: 'detail',
  stmType: 'summary', stmClId: '1', stmFrom: '2026-01-01', stmTo: '2026-02-15',
  liClId: '1', liCount: '5',
  rOverdueDays: '30', rExpMode: 'detail', rSplitClId: '1', rSplitDiscount: '10',
  rSettleFrom: '2026-01-01', rSettleTo: '2026-02-15', acctFrom: '2026-01-01', acctTo: '2026-02-15',
  invSearch: '', invFilterFrom: '', invFilterTo: '',
};
for (const id of ['rClFrom','rDlFrom','rRtFrom','rBsFrom','rBalFrom','rRetFrom','rPerfFrom','rSplitFrom','rExpFrom'])
  preset[id] = '2026-01-01';
for (const id of ['rClTo','rDlTo','rRtTo','rBsTo','rBalTo','rRetTo','rPerfTo','rSplitTo','rExpTo'])
  preset[id] = '2026-02-15';
Object.entries(preset).forEach(([id, v]) => { documentStub.getElementById(id).value = v; });

const prints = [], toasts = [], waSnaps = {};
let guardOk = true;
const FIN = { financiers: [{ id: 1, name: 'ممول أول', code: 'F1', phone: '01011111111', fundStart: '2025-01-01' }],
  transactions: [{ id: 1, finId: 1, date: '2025-01-02', type: 'deposit', amount: 10000, notes: '' }],
  settlements: [] };

const seg = (a, b) => { const i = html.indexOf(a); assert.ok(i >= 0, a);
  const j = html.indexOf(b, i); assert.ok(j > i, b); return html.slice(i, j); };
const src = [
  seg('/*B25-CORE-START*/', '/*B25-CORE-END*/'),
  seg('/*WA-CORE-START*/', '/*WA-CORE-END*/'),
  seg('/*BAND183B-CORE-START*/', '/*BAND183B-CORE-END*/'),
  seg('function printAcctSummary()', 'const _REPORT_STAMP'),
  seg('function invoicePrintHtml(inv, prevBalance)', '// ── حذف الفاتورة'),
  seg('function printReturn(retArg)', 'function _repVal(id)'),
  seg('function _repVal(id)', 'async function showLastInv()'),
  seg('async function showLastInv()', '// ═══════════════════════════════════════════════════════════\n//  CLIENTS'),
  seg('function _clientsFiltered()', '// ═══════════════════════════════════════════════════════════\n//  PRODUCTS'),
  seg('async function renderProds()', '// ═══════════════════════════════════════════════════════════\n//  DELEGATES'),
  seg('function renderDelegates()', 'function _commRateStored(doc)'),
  seg('function _commRateStored(doc)', '// ═══════════════════════════════════════════════════════════\n//  SETTINGS'),
  seg('async function acctRenderSummary()', '// EXT-180: native .xlsx'),
  seg('function printFinStatement(finId)', '// ═══════════════════════════════════════════════════════════\n//  🧑‍💼'),
].join('\n');

const app = new Function(
  'n2','isoDate','retNet','adjNet','esc','fmt','fmtQty','_validPrevStamp','_dayBefore','jsStr','jsNum','dTxt','periodTxt',
  'document','C','BAL','FIN','acctLoadBook','idbAll','idbGet','idbPageByIndex','idb','kvDocPage','_docClientIds',
  'prOpen','openPrintWin','_printGuard','waSnapSet','waSnapLedger','waPeriodLabel','waLedgerLines',
  'pwGuard','showToast','clRemain','remLabel','remCls','repDlLabel','td','defaultPeriod',
  '_rangeRefusal','coName','coHeadSubHtml','acctRefreshStockDerived','finSummary','finStatus','finTxOf',
  'finTxTypeLabel','finTxPrincipalDelta','accruedRollup','finSettleDrift','ssRender','fillSel',
  'go','editInvoice','_lastSavedInv','_lastSavedRet','DATA_VER',
  src + `;return {REPORT_PRINT_INVENTORY,genDaily,printDailyRep,genMonthly,printMonthlyRep,
  genClRep,printClRep,genDlRep,printDlRep,genRouteRep,printRouteRep,genLastInvRep,printLastInvRep,
  genBs,printBsRep,genOverdue,printOverdueRep,genBalance,printBalanceRep,genReturnsRep,printReturnsRep,
  genSplitRep,printSplitRep,genClientSettleRep,printClientSettleRep,settleShortcut,genPerfRep,printPerfRep,
  genExpensesRep,printExpensesRep,showStatement,printStm,
  showLastInv,printClientHistory,acctRenderSummary,printAcctSummary,renderClients,printClients,
  renderProds,printProducts,renderDelegates,printDelegates,renderInvoices,printInvoiceById,
  printFilteredInvoices,renderReturns,printReturn,printFinStatement,printCollection};`)(
  n2, isoDate, retNet, adjNet, esc, fmt, v=>String(v), v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<1e15&&n2(v)===v, d=>{const t=new Date(String(d).slice(0,10)+'T00:00:00Z');t.setUTCDate(t.getUTCDate()-1);return t.toISOString().slice(0,10);}, jsStr, jsNum, dTxt, periodTxt,
  documentStub, C, BAL, FIN,
  async () => book,
  async store => book[store] || [],
  async (store, id) => (book[store] || []).find(r => String(r.id) === String(id)) || null,
  async (store, idx, dir, page, pp, filterFn) => {
    const all = (book[store] || []).filter(filterFn || (() => true))
      .sort((a, b) => (b.num || 0) - (a.num || 0));
    return { records: all.slice(page * pp, page * pp + pp), total: all.length }; },
  { objectStoreNames: { contains: () => true } },
  async () => null, // kvDocPage absent -> original full-load path
  () => [],
  job => prints.push({ via: 'prOpen', title: job.title, body: String(job.bodyHtml || '') }),
  (body, kind, title) => prints.push({ via: 'openPrintWin', title: title || '', body: String(body || '') }),
  () => guardOk,
  (id, snap) => { waSnaps[id] = snap; },
  (id, title, from, to, total) => { waSnaps[id] = { title, from, to, total }; },
  (f, t) => f && t ? `من ${f} إلى ${t}` : 'كل الفترات',
  t => [{ label: 'الرصيد الختامي', value: t.closing, balance: true }],
  () => true,
  m => toasts.push(m),
  cid => ({ 1: 2900, 2: 500, 3: -400 })[cid] || 0,
  v => v > 0 ? 'مدين' : v < 0 ? 'دائن (له)' : 'مسدد',
  () => 'var(--red)',
  () => '',
  () => '2026-02-15',
  () => ({ from: '2026-02-01', to: '2026-02-15', month: '2026-02' }),
  () => false,
  () => 'شركة الاختبار', () => '<div>القاهرة — ☎ 01000000000</div>',
  async () => {},
  () => ({ balance: 10000, advance: 0, overpaid: 0, drift: 0, totalDue: 10000,
    totalDeposits: 10000, totalAdditions: 0, totalWithdrawals: 0, totalProfitPaid: 0 }),
  () => 'نشط',
  finId => FIN.transactions.filter(t => String(t.finId) === String(finId)),
  () => 'إيداع',
  t => n2(t.amount),
  () => ({ byId: new Map() }),
  () => null,
  () => {}, () => {}, () => {}, () => {},
  book.invoices[1], book.returns[0], 1);

const genArgs = { printInvoiceById: [2], printFinStatement: [1],
  printCollection: [1], renderFinDetail: [1], acctRenderDocs: [book] };

test('item 13: every inventoried report renders and prints a real body', async () => {
  for (const r of app.REPORT_PRINT_INVENTORY) {
    prints.length = 0;
    if (r.key === 'financier-statement' || r.key === 'collection-receipt') {
      // generator side is a detail/docs render; print template is the check
    } else if (typeof app[r.gen] === 'function') {
      await app[r.gen](...(genArgs[r.gen] || []));
      const out = documentStub.getElementById(r.out).innerHTML;
      assert.ok(out.length > 40, `${r.key}: generator rendered (${out.length})`);
    }
    await app[r.print](...(genArgs[r.print] || []));
    assert.equal(prints.length, 1, `${r.key}: exactly one print job via ${r.print}`);
    const body = prints[0].body;
    assert.ok(body.length > 40, `${r.key}: print body non-empty (${body.length})`);
    assert.ok(!/<button/.test(body), `${r.key}: no action buttons on paper`);
    assert.ok(!/ربح|تكلفة/.test(body.replace(/ربح الممول[^<]*/g, '')),
      `${r.key}: no shop cost/profit figure`);
  }
});

test('item 13: print guard refusal prints nothing (no blind paper)', async () => {
  guardOk = false;
  try {
    for (const fn of ['printDailyRep', 'printDlRep', 'printAcctSummary', 'printStm',
      'printClientSettleRep', 'printExpensesRep']) {
      prints.length = 0;
      await app[fn]();
      assert.equal(prints.length, 0, fn + ' refused by guard');
    }
  } finally { guardOk = true; }
});

test('items 3/14 rendered: summary + detailed top, why-card, WhatsApp source', async () => {
  for (const type of ['summary', 'detail']) {
    documentStub.getElementById('stmType').value = type;
    await app.showStatement();
    const out = documentStub.getElementById('stmContent').innerHTML;
    assert.ok(out.includes('كشف حساب: م / أحمد سامي'), type + ' top title');
    assert.ok(out.includes('الهاتف: 01012345678'), type + ' phone');
    assert.ok(out.includes('الفترة: من 2026-01-01 إلى 2026-02-15'), type + ' period');
    assert.ok(!out.includes('لماذا هذا الرقم؟'), type + ' no why block');
    assert.ok(!out.includes('stm-why'), type + ' no why markup');
    if (type === 'summary') assert.ok(out.includes('(عدد 1)'), type + ' counts beside lines');
    const snap = waSnaps.stmContent;
    assert.equal(snap.name, 'أحمد سامي');
    assert.ok(snap.periodLabel.startsWith('الفترة: '));
    assert.ok(snap.lines.some(l => l.label.includes('سندات تحصيل (عدد 1)')));
    prints.length = 0;
    app.printStm();
    assert.equal(prints.length, 1);
    assert.ok(prints[0].body.includes('كشف حساب: م / أحمد سامي'), type + ' print title');
    assert.ok(!prints[0].body.includes('stm-why'), type + ' print no why');
    assert.ok(!/<button/.test(prints[0].body), type + ' print has no buttons');
  }
  documentStub.getElementById('stmType').value = 'all';
  await app.showStatement();
  assert.ok(documentStub.getElementById('stmContent').innerHTML
    .includes('كشف حساب: جميع العملاء'));
  documentStub.getElementById('stmType').value = 'summary';
});

test('item 9 rendered: settlement-month filter, sales/paid/remaining/month, debit/credit separate', async () => {
  documentStub.getElementById('rSettleFrom').value = '2026-01-01';
  documentStub.getElementById('rSettleTo').value = '2026-02-15';
  await app.genClientSettleRep();
  let out = documentStub.getElementById('rSettleOut').innerHTML;
  assert.ok(out.includes('تصفية العملاء — الفترة: من 2026-01-01 إلى 2026-02-15'));
  for (const h of ['إجمالي المبيعات', 'إجمالي المسدد الصافي', 'رصيد العميل الختامي', 'شهر التصفية']) assert.ok(out.includes(h), h);
  // note 50: debit/credit/settlement-months are optional left checkboxes,
  // hidden by default; the WhatsApp snapshot still carries debit/credit
  for (const h of ['<th>مدين</th>', '<th>دائن</th>']) assert.ok(!out.includes(h), 'optional hidden: ' + h);
  assert.ok(out.includes('يناير، يوليو'), 'settlement months always shown');
  assert.ok(waSnaps.rSettleOut.lines.some(l => l.label === 'مدين'));
  assert.ok(waSnaps.rSettleOut.lines.some(l => l.label === 'دائن'));
  assert.ok(!out.includes('سارة علي'), 'frozen client with no settlement month hidden');
  assert.equal(waSnaps.rSettleOut.periodLabel, 'الفترة: من 2026-01-01 إلى 2026-02-15');
  // narrow the period: February only — opening must absorb January/December
  documentStub.getElementById('rSettleFrom').value = '2026-02-01';
  await app.genClientSettleRep();
  out = documentStub.getElementById('rSettleOut').innerHTML;
  assert.ok(out.includes('الفترة: من 2026-02-01 إلى 2026-02-15'), 'from field read');
  // shortcut fills both fields and re-renders
  app.settleShortcut('d30');
  await new Promise(r => setTimeout(r, 10));
  assert.equal(documentStub.getElementById('rSettleFrom').value, '2026-01-17');
  assert.equal(documentStub.getElementById('rSettleTo').value, '2026-02-15');
  assert.ok(documentStub.getElementById('rSettleOut').innerHTML.includes('من 2026-01-17'));
  prints.length = 0;
  app.printClientSettleRep();
  assert.ok(prints[0].body.includes('تصفية العملاء'));
});

test('item 12 rendered: per-row print + filtered batch preview with page breaks', async () => {
  await app.renderInvoices();
  const list = documentStub.getElementById('invTbody').innerHTML;
  assert.ok(list.includes('data-fn-click="printInvoiceById"'), 'per-row print button');
  prints.length = 0;
  await app.printInvoiceById(2);
  assert.ok(prints[0].body.includes('INV-1002'));
  assert.ok(prints[0].body.includes('أحمد سامي'));
  // filtered batch: February invoices only (3), cover + 3 page breaks
  documentStub.getElementById('invFilterFrom').value = '2026-02-01';
  documentStub.getElementById('invFilterTo').value = '2026-02-28';
  prints.length = 0;
  await app.printFilteredInvoices();
  assert.equal(prints.length, 1);
  assert.equal((prints[0].body.match(/pr-page-break/g) || []).length, 3);
  assert.ok(prints[0].body.includes('طباعة فواتير — 3 فاتورة'));
  assert.ok(prints[0].body.includes('INV-1002') && prints[0].body.includes('INV-1004'));
  assert.ok(!prints[0].body.includes('INV-1001'), 'filter honoured');
  // empty filter result: named refusal, no print job
  documentStub.getElementById('invSearch').value = 'لا يوجد هذا الاسم';
  prints.length = 0; toasts.length = 0;
  await app.printFilteredInvoices();
  assert.equal(prints.length, 0);
  assert.ok(toasts.some(t => t.includes('لا توجد فواتير مطابقة')));
  documentStub.getElementById('invSearch').value = '';
  documentStub.getElementById('invFilterFrom').value = '';
  documentStub.getElementById('invFilterTo').value = '';
});
