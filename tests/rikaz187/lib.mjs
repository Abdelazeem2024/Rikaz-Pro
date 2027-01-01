// Rikaz 1.1.87 metamorphic/differential simulation — shared harness (in-tree).
// Extracts the PURE cores from this tree's index.html and
// builds one hand-checked business story plus a canonical figure snapshot.
// Run tests:  node --test ~/workspace/rikaz187-sim/metamorphic.test.mjs
// Point at another tree:  RIKAZ_INDEX=/path/to/index.html node --test ...
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';

export const INDEX = process.env.RIKAZ_INDEX
  || path.join(path.dirname(fileURLToPath(import.meta.url)), '../../index.html');
export const html = fs.readFileSync(INDEX, 'utf8').replace(/\r\n/g,'\n');

const seg = (a, b) => {
  const i = html.indexOf(a); if (i < 0) throw new Error('marker missing: ' + a);
  const j = html.indexOf(b, i); if (j < 0) throw new Error('marker missing: ' + b);
  return html.slice(i, j);
};
// Extract one top-level `function name(...) {...}` verbatim (brace matching),
// so helpers are the app's own, not a re-implementation.
export function fnSrc(name) {
  const start = html.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('function missing: ' + name);
  let i = html.indexOf('{', start), depth = 0, inS = null, esc = false;
  for (; i < html.length; i++) {
    const ch = html[i];
    if (inS) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === inS) inS = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inS = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return html.slice(start, i + 1);
  }
  throw new Error('unbalanced: ' + name);
}
export const H = new Function(
  [fnSrc('isoDate'), fnSrc('numStrict'), fnSrc('n2'), fnSrc('retNet'), fnSrc('adjNet')].join('\n')
  + ';return {isoDate,n2,retNet,adjNet};')();
export const { n2, isoDate, retNet, adjNet } = H;
export const fmt = v => n2(v).toFixed(2);
export const esc = v => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const C = new Function('n2', 'isoDate', 'retNet', 'adjNet',
  seg('/*B25-CORE-START*/', '/*B25-CORE-END*/')
  + ';return {acctId,acctSameId,acctKey,acctNormRec,acctBookNorm,acctDocSort,acctLastSale,'
  + 'acctConsumptionProblems,acctCommission,acctCollectionAllocationProblems,acctPeriodLedger,'
  + 'acctExpensesReport,acctSupplierLedger,acctInventory,acctCashLedger,acctClientLedger,'
  + 'acctDelegateLedger,acctProductLedger,acctAging,acctFifoOpen,acctReversalDoc,acctSplitExact,'
  + 'acctCsvSafe,acctCollectionReceiptBalances,acctBookProblems,acctValidateDoc,acctFreezeLegacyCommRates,'
  + 'acctDocDelegate,acctDelegateLabel};')
  (n2, isoDate, retNet, adjNet);
export const WA = new Function(seg('/*WA-CORE-START*/', '/*WA-CORE-END*/')
  + ';return {waNormalizePhone,waBuildUrl,waBalanceText,waReportText,custDisplayName};')();
export const B183 = new Function('n2', seg('/*BAND183B-CORE-START*/', '/*BAND183B-CORE-END*/')
  + ';return {stmBreakdown,stmWaLines};')(n2);
export const CUST = new Function('acctSameId', 'acctKey',
  seg('/*CUSTODY-CORE-START*/', '/*CUSTODY-CORE-END*/')
  + ';return {custodyCompute,custodyReportText,custodyValidateMove};')(C.acctSameId, C.acctKey);
export const XLSX = new Function(seg('/*XLSX-CORE-START*/', '/*XLSX-CORE-END*/')
  + ';return {acctXlsxBase64};')();
export const B1 = new Function(seg('/*B1-CORE-START*/', '/*B1-CORE-END*/')
  + ';return {B1_STORES,B1_EXTRA_STORES,B1_LOCAL_KEYS,B1_SECRET_SETTINGS,b1ValidateBackup,'
  + 'b1SanitizeSettings,b1Counters,b1NormalizeLegacy,b1SecretsInExport,b1EncryptBackup,'
  + 'b1DecryptBackup,b1Diff,b1Stable,b1FindDangerKeys};')();

export const clone = v => JSON.parse(JSON.stringify(v));
export const JAN = { from: '2026-01-01', to: '2026-01-31' };

// ── The story (hand-checked in metamorphic.test.mjs header) ─────────────────
// Company/distributor: delegate 7/8 are the company's own sales reps on
// collection commission; supplier 9 is separate. No cost/profit anywhere.
// Custody is guidance-only. Expenses standalone.
export function story() {
  return {
    clients: [
      { id: 1, name: 'أحمد سامي', phone: '01012345678', delegateId: 7, route: 'خط أ' },
      { id: 2, name: 'سارة محمود', phone: '01112345678', delegateId: 8, route: 'خط ب' },
    ],
    delegates: [
      { id: 7, name: 'مندوب الشركة أ', commRate: 10 },
      { id: 8, name: 'مندوب الشركة ب', commRate: 5 },
    ],
    products: [
      { id: 100, name: 'سماد', itemType: 'مغذي', price: 300, unit: 'شيكارة' },
      { id: 200, name: 'مبيد', itemType: 'حشري', price: 150, unit: 'لتر' },
    ],
    suppliers: [{ id: 9, name: 'مورد الشركة' }],
    expenseItems: [{ id: 1, name: 'إيجار' }, { id: 2, name: 'نقل' }],
    openings: [
      { id: 1, openingType: 'client', clientId: 1, delegateId: 7, date: '2025-12-15', amount: 400, createdAt: 1 },
      { id: 2, openingType: 'inventory', prodId: 100, date: '2026-01-01', qty: 50, amount: 0, createdAt: 2 },
      { id: 3, openingType: 'inventory', prodId: 200, date: '2026-01-01', qty: 20, amount: 0, createdAt: 3 },
    ],
    purchases: [
      { id: 1, num: 1, supplierId: 9, date: '2026-01-02', net: 2500, paid: 1000, method: 'cash', createdAt: 4,
        items: [{ prodId: 100, prodName: 'سماد', qty: 10, price: 200, total: 2000 },
                { prodId: 200, prodName: 'مبيد', qty: 5, price: 100, total: 500 }] },
    ],
    invoices: [
      { id: 1, num: 1, clientId: 1, delegateId: 7, route: 'خط أ', date: '2026-01-05', commRate: 10,
        net: 1800, paid: 500, method: 'cash', remain: 1300, createdAt: 5,
        items: [{ prodId: 100, prodName: 'سماد', qty: 5, price: 300, total: 1500 },
                { prodId: 200, prodName: 'مبيد', qty: 2, price: 150, total: 300 }] },
      { id: 2, num: 2, clientId: 2, delegateId: 8, route: 'خط ب', date: '2026-01-06', commRate: 5,
        net: 1200, paid: 1200, method: 'cash', remain: 0, createdAt: 6,
        items: [{ prodId: 100, prodName: 'سماد', qty: 4, price: 300, total: 1200 }] },
    ],
    collections: [
      { id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-10', amount: 700, method: 'cash', allocations: [], createdAt: 7 },
    ],
    returns: [
      { id: 1, num: 1, clientId: 1, delegateId: 7, invoiceId: 1, date: '2026-01-12', total: 300,
        cashRefunded: 100, method: 'cash', createdAt: 8,
        items: [{ prodId: 100, prodName: 'سماد', qty: 1, price: 300, total: 300, invoiceId: 1, itemIndex: 0, condition: 'ok' }] },
    ],
    adjustments: [
      { id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-13', kind: 'discount', amount: 50, createdAt: 9 },
    ],
    expenses: [
      { id: 1, expenseItemId: 1, itemName: 'إيجار', date: '2026-01-15', amount: 1000, method: 'cash', createdAt: 10 },
      { id: 2, expenseItemId: 2, itemName: 'نقل', date: '2026-01-15', amount: 250.50, method: 'bank', createdAt: 11 },
    ],
    supplierPayments: [
      { id: 1, num: 1, supplierId: 9, date: '2026-01-16', amount: 800, method: 'cash', createdAt: 12 },
    ],
    purchaseReturns: [
      { id: 1, num: 1, supplierId: 9, purchaseId: 1, date: '2026-01-17', total: 100, cashRefunded: 0, createdAt: 13,
        items: [{ prodId: 200, prodName: 'مبيد', qty: 1, price: 100, total: 100, purchaseId: 1, itemIndex: 1 }] },
    ],
    commissionPayments: [
      { id: 1, delegateId: 7, date: '2026-01-20', amount: 40, method: 'cash', createdAt: 14 },
    ],
    custodyMoves: [
      { id: 1, kind: 'load', delegateId: 7, prodId: 100, prodName: 'سماد', unit: 'شيكارة', qty: 20, date: '2026-01-04', createdAt: 15 },
      { id: 2, kind: 'load', delegateId: 7, prodId: 200, prodName: 'مبيد', unit: 'لتر', qty: 5, date: '2026-01-04', createdAt: 16 },
      { id: 3, kind: 'load', delegateId: 8, prodId: 100, prodName: 'سماد', unit: 'شيكارة', qty: 10, date: '2026-01-04', createdAt: 17 },
    ],
    financiers: [], finTransactions: [], finSettlements: [],
  };
}

// Canonical figure snapshot: every surface's numbers, counts excluded where a
// split legitimately changes document counts (kept in `counts` separately).
export function snapshot(book, opts = {}) {
  const from = opts.from ?? JAN.from, to = opts.to ?? JAN.to;
  const cl = C.acctClientLedger(book, { from, to, bl: 'history' });
  const dl = C.acctDelegateLedger(book, from, to);
  const pe = C.acctPeriodLedger(book, from, to);
  const inv = C.acctInventory(book, to);
  const cash = C.acctCashLedger(book, from, to);
  const exp = C.acctExpensesReport(book, from, to, null);
  const prod = C.acctProductLedger(book, from, to, null);
  const aging = C.acctAging(book, to, 30);
  const pick = (r, ks) => Object.fromEntries(ks.map(k => [k, r[k]]));
  const byId = (rows, key) => Object.fromEntries(rows.slice()
    .sort((a, b) => String(a[key]).localeCompare(String(b[key]), 'en', { numeric: true }))
    .map(r => [String(r[key]), r]));
  const custody = {};
  for (const d of book.delegates || []) {
    const comp = CUST.custodyCompute({ moves: book.custodyMoves || [], invoices: book.invoices || [],
      returns: book.returns || [], products: book.products || [], clients: book.clients || [], delegateId: d.id,
      delegateName: d.name, cutoff: opts.custodyCutoff ?? to });
    custody[d.id] = Object.fromEntries(comp.rows.map(r => [String(r.prodId), r.qty]));
  }
  return {
    clients: byId(cl.rows.map(r => ({ clientId: r.clientId,
      ...pick(r, ['opening', 'sales', 'paidOnInvoices', 'collections', 'paid', 'returnsGross',
        'retDeducted', 'cashRefund', 'adjIncrease', 'adjDeduct', 'openingsIn', 'netSales', 'closing']) })), 'clientId'),
    clientTotal: pick(cl.total, ['opening', 'sales', 'paid', 'returnsGross', 'retDeducted', 'closing', 'debit', 'credit']),
    delegates: byId(dl.rows.filter(r => r.delegateId !== null).map(r => ({ delegateId: r.delegateId,
      ...pick(r, ['opening', 'sales', 'paid', 'returnsGross', 'retDeducted', 'closing', 'comm',
        'commBase', 'commCollected', 'commCashBack', 'accrued', 'paidCommission', 'payable', 'commUnallocated']) })), 'delegateId'),
    period: pick(pe, ['opening', 'sales', 'paid', 'collections', 'returnsGross', 'retDeducted',
      'cashRefund', 'adjustments', 'otherIncome', 'openings', 'netSales', 'closing']),
    suppliers: Object.fromEntries((book.suppliers || []).map(s =>
      [String(s.id), C.acctSupplierLedger(s.id, book, from, to)])),
    stock: Object.fromEntries([...inv.byProduct.values()]
      .sort((a, b) => String(a.prodId).localeCompare(String(b.prodId), 'en', { numeric: true }))
      .map(r => [String(r.prodId), r.qty])),
    stockProblems: inv.problems,
    cash: { opening: cash.opening, movement: cash.movement, closing: cash.closing,
      byMethod: cash.byMethod, allMethods: cash.allMethods },
    expenses: { total: exp.total,
      byName: Object.fromEntries(exp.byName.map(g => [g.name, g.total])) },
    products: Object.fromEntries(prod.rows.filter(r => r.lines || r.retLines)
      .map(r => [String(r.prodId), pick(r, ['soldQty', 'soldValue', 'retQty', 'retValue', 'netQty', 'netValue'])])),
    productTotals: pick(prod, ['salesTotal', 'returnsGross', 'netSales']),
    aging: byId(aging.rows.map(r => ({ clientId: r.clientId, balance: r.balance, buckets: r.buckets })), 'clientId'),
    custody,
  };
}

// Deep-diff two snapshots -> ["path: A != B", ...] (numbers compared exactly).
export function diffSnap(a, b, path = '', out = []) {
  if (typeof a !== typeof b || (a === null) !== (b === null)
      || Array.isArray(a) !== Array.isArray(b)) {
    out.push(`${path || '$'}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`); return out;
  }
  if (a && typeof a === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
      diffSnap(a[k], b[k], path ? path + '.' + k : k, out);
    return out;
  }
  if (a !== b) out.push(`${path}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
  return out;
}
