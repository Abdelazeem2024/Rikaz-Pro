// Owner 2027-01-01: trash expands to returns/collections/purchases,
// three calendar months then permanent. قاعدة اليقين: shipped functions,
// worked numbers, export/import, negative controls. Held, no version.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
function fnSrc(name) {
  let st = html.indexOf('async function ' + name + '(');
  if (st < 0) st = html.indexOf('function ' + name + '(');
  assert.ok(st >= 0, name);
  let i = html.indexOf('{', st), d = 0, inS = null, esc = false;
  for (; i < html.length; i++) { const ch = html[i];
    if (inS) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === inS) inS = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inS = ch; continue; }
    if (ch === '{') d++; else if (ch === '}' && --d === 0) return html.slice(st, i + 1); }
  throw new Error(name);
}
const seg = html.slice(html.indexOf('const _TRASH_KINDS'),
  html.indexOf('async function _freeDocNum'))
  + html.slice(html.indexOf('const B1_TRASH_STORES'), html.indexOf('function b1IsoOk'));
const make = (name, deps) => new Function(...Object.keys(deps),
  seg + fnSrc(name) + ';return ' + name + ';')(...Object.values(deps));
const pure = new Function(seg + ';return{_trashDocOf,_trashExpiryMs,_trashExpired};')();
const sameId = (a, b) => String(a) === String(b);
const b1core = new Function(html.split('/*B1-CORE-START*/')[1].split('/*B1-CORE-END*/')[0]
  + ';return{b1DocErrors,b1ValidateBackup,b1TrashDocOf,b1TrashKey};')();

test('expiry: three calendar months, month-end clamp, future/invalid never purge', () => {
  const exp = pure._trashExpiryMs('2027-01-31T10:00:00.000Z');
  assert.equal(new Date(exp).toISOString(), '2027-04-30T10:00:00.000Z');
  assert.equal(new Date(pure._trashExpiryMs('2026-11-30T00:00:00.000Z')).toISOString(),
    '2027-02-28T00:00:00.000Z');
  const row = { deletedAt: '2027-01-01T00:00:00.000Z' };
  assert.equal(pure._trashExpired(row, Date.parse('2027-03-31T23:59:59Z')), false);
  assert.equal(pure._trashExpired(row, Date.parse('2027-04-01T00:00:00Z')), true);
  assert.equal(pure._trashExpired({ deletedAt: '2999-01-01T00:00:00Z' }, Date.now()), false);
  assert.equal(pure._trashExpired({ deletedAt: 'garbage' }, Date.now()), false);
  assert.equal(pure._trashExpired({}, Date.now()), false);
  // unknown kind / mismatched store never reads as a document
  assert.equal(pure._trashDocOf({ kind: 'reminder', store: 'reminders', doc: { id: 1 } }), null); // B6: expense IS a trash kind now
  assert.equal(pure._trashDocOf({ kind: 'expense', store: 'expenses', doc: { id: 1 } }).kind, 'expense');
  assert.equal(pure._trashDocOf({ kind: 'return', store: 'collections', doc: { id: 1 } }), null);
  assert.equal(pure._trashDocOf({ invoice: { id: 1 } }).kind, 'invoice', 'legacy row');
});

test('delete return/collection/purchase moves atomically to trash with expiry', async () => {
  const ops = [];
  const ret = { id: 'r1', num: 7, date: '2027-01-01', clientId: 1, total: 200, items: [] };
  const delRet = make('deleteReturn', {
    licGuardWrite: () => true, idbGet: async store => store === 'returns' ? ret : null, idbAll: async () => [],
    C: { settings: {}, clients: [{ id: 1 }] }, acctSameId: sameId, isoDate: d => d,
    acctLoadBook: async () => ({ returns: [ret] }), acctEditGuardProblems: () => [],
    td: () => '2027-01-01', appConfirm: async m => { ops.msg = m; return true; },
    idbAtomicSingle: async o => ops.push(...o),
    rebuildClientBAL: async () => {}, acctRefreshStockDerived: async () => {},
    showToast: m => { ops.toast = m; }, renderReturns: () => {}, refreshDash: () => {},
    scheduleAutoBackup: () => {}, _lastSavedRet: null, window: {},
  });
  await delRet('r1');
  assert.match(ops.msg, /سلة المحذوفات ٣ شهور/);
  const put = ops.find(o => o.store === 'trashInvoices');
  assert.equal(put.key, 'trash.return.r1'); assert.equal(put.data.doc.total, 200);
  assert.ok(Date.parse(put.data.expiresAt) > Date.parse(put.data.deletedAt));
  assert.deepEqual(ops.find(o => o.op === 'delete'),
    { op: 'delete', store: 'returns', key: 'r1' });
  assert.match(ops.toast, /اتنقل المرتجع لسلة المحذوفات/);
  // negative control: old permanent delete is gone from deleteReturn
  assert.ok(!fnSrc('deleteReturn').includes("idbDel('returns'"), 'no permanent return delete');

  for (const [store, doc, kind] of [
    ['collections', { id: 'c1', num: 12, date: '2027-01-01', clientId: 1, amount: 600 }, 'collection'],
    ['purchases', { id: 'p1', num: 3, date: '2027-01-01', supplierId: 2, net: 900, total: 1000 }, 'purchase']]) {
    const o2 = [];
    const fn = make('acctDeleteDoc', {
      licGuardWrite: () => true, acctSameId: sameId,
      acctLoadBook: async () => ({ [store]: [doc] }), blIsFrozen: () => false,
      C: { settings: {}, clients: [{ id: 1, name: 'محمد' }], suppliers: [{ id: 2, name: 'مورد' }] },
      isoDate: d => d, appConfirm: async m => { o2.msg = m; return true; },
      _acctGuardedWrite: async () => null, _ACCT_KIND: { collections: 'collection', purchases: 'purchase' },
      BACKUP_LABELS: { collections: 'سند تحصيل', purchases: 'فاتورة مشتريات' },
      idbGet: async () => null, idbAll: async () => [], idbAtomicSingle: async o => o2.push(...o),
      idbDel: async () => { o2.permanent = true; },
      rebuildAllBalances: async () => {}, acctRefreshStockDerived: async () => {},
      refreshDash: () => {}, showToast: () => {}, acctRenderPage: () => {},
      scheduleAutoBackup: () => {}, fmt: n => String(n), n2: n => Number(n) || 0,
    });
    await fn(store, doc.id);
    assert.match(o2.msg, /سلة المحذوفات ٣ شهور/, store);
    assert.equal(o2.find(o => o.store === 'trashInvoices').data.kind, kind);
    assert.equal(o2.permanent, undefined, store + ' never permanent');
  }
  // B6: expenses trash too now (every document kind)
  const o3 = { msg: '' };
  const fn3 = make('acctDeleteDoc', {
    licGuardWrite: () => true, acctSameId: sameId,
    acctLoadBook: async () => ({ expenses: [{ id: 'e1', num: 1, date: '2027-01-01', amount: 50 }] }),
    blIsFrozen: () => false, C: { settings: {}, clients: [], suppliers: [] },
    isoDate: d => d, appConfirm: async m => { o3.msg = m; return false; },
    _acctGuardedWrite: async () => null, _ACCT_KIND: { expenses: 'expense' }, BACKUP_LABELS: { expenses: 'مصروف' },
    idbAtomicSingle: async () => {}, idbDel: async () => {},
    rebuildAllBalances: async () => {}, acctRefreshStockDerived: async () => {},
    refreshDash: () => {}, showToast: () => {}, acctRenderPage: () => {},
    scheduleAutoBackup: () => {}, fmt: n => String(n), n2: n => Number(n) || 0,
  });
  await fn3('expenses', 'e1');
  assert.match(o3.msg, /سلة المحذوفات ٣ شهور/, 'expenses trash like every document (B6)');
});

function restoreHarness(row, book, confirm = true) {
  const st = { written: null, toast: '', msg: '' };
  const C = { clients: [{ id: 1, name: 'محمد' }], delegates: [{ id: 7 }],
    products: [{ id: 10 }], suppliers: [{ id: 2 }],
    settings: { nextRetNum: 8, nextColNum: 13, nextPurNum: 4 } };
  const fn = make('_trashRestoreDoc', {
    idbGet: async (store, id) => (book[store] || []).find(r => String(r.id) === String(id)),
    C, acctSameId: sameId, isoDate: d => d,
    acctLoadBook: async () => book, acctEditGuardProblems: () => [],
    td: () => '2027-01-01', idbAll: async () => [row],
    appConfirm: async m => { st.msg = m; return confirm; },
    idbAtomicSingle: async o => { st.written = o; },
    counterOp: (n, v) => ({ store: 'counters', op: 'put', key: n, data: { id: n, value: v } }),
    rebuildAllBalances: async () => {}, acctRefreshStockDerived: async () => {},
    renderReturns: () => {}, acctRenderPage: () => {}, refreshDash: () => {},
    scheduleAutoBackup: () => {}, closeModal: () => {},
    showToast: m => { st.toast = m; }, b1DocErrors: b1core.b1DocErrors,
  });
  return { fn, st, C };
}

test('restore numbers: return 200 / collection 600 / purchase 900 back exactly', async () => {
  const cases = [
    [{ id: 'trash.return.r1', kind: 'return', store: 'returns', deletedAt: '2027-01-01T00:00:00Z',
       doc: { id: 'r1', num: 7, date: '2027-01-01', clientId: 1, total: 200, items: [{ prodId: 10, qty: 2, price: 100, total: 200 }] } },
     { returns: [], invoices: [], suppliers: [] }, 'returns', 200],
    [{ id: 'trash.collection.c1', kind: 'collection', store: 'collections', deletedAt: '2027-01-01T00:00:00Z',
       doc: { id: 'c1', num: 12, date: '2027-01-01', clientId: 1, delegateId: 7, amount: 600 } },
     { collections: [], suppliers: [] }, 'collections', 600],
    [{ id: 'trash.purchase.p1', kind: 'purchase', store: 'purchases', deletedAt: '2027-01-01T00:00:00Z',
       doc: { id: 'p1', num: 3, date: '2027-01-01', supplierId: 2, net: 900, items: [{ prodId: 10, qty: 9, price: 100, total: 900 }] } },
     { purchases: [], suppliers: [{ id: 2 }] }, 'purchases', 900]];
  for (const [row, book, store, amt] of cases) {
    const h = restoreHarness(row, book);
    await h.fn(row);
    const put = h.st.written.find(o => o.store === store);
    assert.equal(put.data.id, row.doc.id);
    assert.equal(put.data.total ?? put.data.amount ?? put.data.net, amt);
    assert.ok(h.st.written.some(o => o.store === 'trashInvoices' && o.op === 'delete'));
    assert.match(h.st.toast, /تم استرجاع/);
  }
});

test('restore refusals write nothing; duplicate number renumbers or stays', async () => {
  const col = { id: 'trash.collection.c1', kind: 'collection', store: 'collections', deletedAt: '2027-01-01T00:00:00Z',
    doc: { id: 'c1', num: 12, date: '2027-01-01', clientId: 1, amount: 600 } };
  const book = { collections: [{ id: 'c9', num: 12, clientId: 1, amount: 100 }], suppliers: [] };
  let h = restoreHarness(col, book, false);
  await h.fn(col);
  assert.equal(h.st.written, null, 'cancel renumber writes nothing');
  assert.match(h.st.toast, /بقي في السلة/);
  h = restoreHarness(col, book, true);
  await h.fn(col);
  const put = h.st.written.find(o => o.store === 'collections');
  assert.equal(put.data.num, 13); assert.equal(put.data.origNum, 12);
  assert.deepEqual(h.st.written.find(o => o.store === 'counters').data,
    { id: 'nextColNum', value: 14 });
  const refusals = [
    [{ ...col, doc: { ...col.doc, kind: 'reversal' } }, { collections: [], suppliers: [] }, /عكسي/],
    [{ ...col, doc: { ...col.doc, num: 12.5 } }, { collections: [], suppliers: [] }, /بلا رقم صحيح/],
    [{ ...col, doc: { ...col.doc, clientId: 99 } }, { collections: [], suppliers: [] }, /عميل.*مش موجود/],
    [{ ...col, doc: { ...col.doc, delegateId: 99 } }, { collections: [], suppliers: [] }, /مندوب.*مش موجود/],
    [{ id: 'trash.purchase.p1', kind: 'purchase', store: 'purchases', deletedAt: '2027-01-01T00:00:00Z',
       doc: { id: 'p1', num: 3, date: '2027-01-01', supplierId: 99, net: 900, items: [] } },
     { purchases: [], suppliers: [{ id: 2 }] }, /مورد.*مش موجود/],
    [{ id: 'trash.return.r1', kind: 'return', store: 'returns', deletedAt: '2027-01-01T00:00:00Z',
       doc: { id: 'r1', num: 7, date: '2027-01-01', clientId: 1, total: 200, invoiceId: 'gone', items: [] } },
     { returns: [], invoices: [], suppliers: [] }, /فاتورة غير قائمة/],
    [{ id: 'trash.return.r1', kind: 'return', store: 'returns', deletedAt: '2027-01-01T00:00:00Z',
       doc: { id: 'r1', num: 7, date: '2027-01-01', clientId: 1, total: 200, items: [{ prodId: 99, qty: 2, price: 100, total: 200 }] } },
     { returns: [], invoices: [], suppliers: [] }, /صنف غير موجود/]];
  for (const [row, bk, re] of refusals) {
    const hh = restoreHarness(row, bk);
    await hh.fn(row);
    assert.equal(hh.st.written, null, re.source);
    assert.match(hh.st.toast, re);
  }
});

test('purge: only proven-expired rows, atomically, counted', async () => {
  const rows = [
    { id: 'trash.return.old', deletedAt: '2026-09-01T00:00:00Z' },
    { id: 'trash.collection.new', deletedAt: '2026-12-15T00:00:00Z' },
    { id: 'trash.purchase.bad', deletedAt: 'garbage' },
    { id: 'future', deletedAt: '2999-01-01T00:00:00Z' }];
  const st = { ops: null, toast: '' };
  const fn = make('trashPurgeExpired', {
    idbAll: async () => rows,
    idbAtomicSingle: async o => { st.ops = o; },
    showToast: m => { st.toast = m; }, scheduleAutoBackup: () => {},
  });
  assert.equal(await fn(Date.parse('2027-01-01T00:00:00Z')), 1);
  assert.deepEqual(st.ops, [{ op: 'delete', store: 'trashInvoices', key: 'trash.return.old' }]);
  assert.match(st.toast, /1 مستند مرّت عليه ٣ شهور/);
});

test('numbers owned by trash + import counters/warnings + JSON round-trip', async () => {
  const trash = [
    { id: 'trash.return.r1', kind: 'return', store: 'returns', deletedAt: '2027-01-01T00:00:00Z',
      doc: { id: 'r1', num: 7, clientId: 1, total: 200 } },
    { id: 'trash.collection.c1', kind: 'collection', store: 'collections', deletedAt: '2027-01-01T00:00:00Z',
      doc: { id: 'c1', num: 12, clientId: 1, amount: 600 } },
    { id: 'trash.purchase.p1', kind: 'purchase', store: 'purchases', deletedAt: '2027-01-01T00:00:00Z',
      doc: { id: 'p1', num: 3, supplierId: 2, net: 900 } }];
  const free = make('_freeDocNum', {
    invoke: async (cmd,args) => cmd==='kv_trash_doc_max'?({returns:7,collections:12,purchases:3}[args.store]||0):1, idb: { objectStoreNames: { contains: () => true } },
    idbAll: async () => trash,
  });
  assert.equal(await free('returns', 'num', 7), 8);
  assert.equal(await free('collections', 'num', 12), 13);
  assert.equal(await free('purchases', 'num', 3), 4);
  const counters = make('b1Counters', {});
  const out = counters({ returns: [], collections: [], purchases: [], settings: {},
    extraStores: { trashInvoices: trash } });
  assert.equal(out.nextRetNum, 8); assert.equal(out.nextColNum, 13); assert.equal(out.nextPurNum, 4);
  // literal export/import: rows survive JSON exactly, warnings name stranded
  const round = JSON.parse(JSON.stringify(trash));
  assert.deepEqual(round, trash);
  const warn = make('b1TrashImportWarnings', {});
  assert.deepEqual(warn({ clients: [{ id: 1 }], suppliers: [{ id: 2 }], delegates: [],
    products: [], returns: [], collections: [], purchases: [], invoices: [],
    extraStores: { trashInvoices: round } }, {}), [], 'healthy trash silent');
  const stranded = warn({ clients: [], suppliers: [], delegates: [], products: [],
    returns: [{ id: 'x', num: 7 }], collections: [], purchases: [], invoices: [],
    extraStores: { trashInvoices: round } }, {});
  assert.ok(stranded.some(m => m.includes('مرتجع السلة رقم 7') && m.includes('رقمه مستخدم')), stranded.join('|'));
  assert.ok(stranded.some(m => m.includes('عميله غير موجود')), stranded.join('|'));
  assert.ok(stranded.some(m => m.includes('مورده غير موجود')), stranded.join('|'));
  // absent trash section (old file) keeps device trash and still warns
  const kept = warn({ clients: [{ id: 1 }], suppliers: [{ id: 2 }], returns: [{ id: 'x', num: 7 }],
    collections: [], purchases: [], invoices: [] }, { trashInvoices: trash });
  assert.ok(kept.some(m => m.includes('مرتجع السلة رقم 7')), kept.join('|'));
});

test('entity deletes blocked by new trash kinds (client/product/delegate/supplier)', async () => {
  const trash = [
    { id: 'trash.return.r1', kind: 'return', store: 'returns',
      doc: { id: 'r1', num: 7, clientId: 1, delegateId: 7, items: [{ prodId: 10 }] } },
    { id: 'trash.purchase.p1', kind: 'purchase', store: 'purchases',
      doc: { id: 'p1', num: 3, supplierId: 2, items: [{ prodId: 10 }] } }];
  const base = {
    licGuardWrite: () => true, acctSameId: sameId,
    acctLoadBook: async () => ({ invoices: [], returns: [], adjustments: [], collections: [],
      openings: [], purchases: [], purchaseReturns: [], custodyMoves: [],
      suppliers: [{ id: 2, name: 'مورد' }], supplierPayments: [] }),
    idbAll: async () => trash, showToast: m => { base.toast = m; },
    scheduleAutoBackup: () => {}, document: { getElementById: () => null },
    C: { clients: [{ id: 1 }], products: [{ id: 10 }], delegates: [{ id: 7 }] },
    BAL: new Map(), acctId: x => x, clearCl: () => {}, renderClients: () => {},
    renderProds: () => {}, renderDelegates: () => {}, refreshAllDDs: () => {},
    acctDelegateDeleteProblems: () => [], acctRenderPage: () => {},
    appConfirm: async () => true,
    idbDel: async () => { base.deleted = true; },
  };
  for (const [fn, id, re] of [['deleteClient', 1, /مرتجع في سلة المحذوفات 1/],
      ['deleteProduct', 10, /فاتورة مشتريات في سلة المحذوفات 1/],
      ['deleteDelegate', 7, /مرتجع في سلة المحذوفات 1/],
      ['acctDeleteSupplier', 2, /لا يُحذف مورد/]]) {
    base.deleted = false; base.toast = '';
    await make(fn, base)(id);
    assert.equal(base.deleted, false, fn);
    assert.match(base.toast, re, fn);
  }
});

test('planted new-shape invoice row restores through the one door (tree agent)', async () => {
  const row = { id: 'trash.invoice.i1', kind: 'invoice', store: 'invoices',
    deletedAt: new Date().toISOString(),
    doc: { id: 'i1', num: 50, clientId: 1, date: '2027-01-01', net: 1000, items: [] } };
  const st = { written: null, toast: '' };
  const fn = make('trashRestoreInvoice', {
    licGuardWrite: () => true,
    idbGet: async store => store === 'trashInvoices' ? row : null,
    idbAll: async () => [row],
    C: { clients: [{ id: 1, name: 'محمد' }], settings: { nextInvNum: 51, invPrefix: 'INV' } },
    acctSameId: sameId, isoDate: d => d,
    acctLoadBook: async () => ({ invoices: [] }), acctEditGuardProblems: () => [],
    td: () => '2027-01-01', appConfirm: async () => true,
    idbAtomicSingle: async o => { st.written = o; },
    counterOp: (n, v) => ({ store: 'counters', op: 'put', key: n, data: { id: n, value: v } }),
    rebuildClientBAL: async () => {}, acctRefreshStockDerived: async () => {},
    renderInvoices: () => {}, refreshDash: () => {}, scheduleAutoBackup: () => {},
    closeModal: () => {}, showToast: m => { st.toast = m; },
    trashPurgeExpired: async () => 0, _trashRestoreDoc: async () => {}, b1DocErrors: b1core.b1DocErrors,
  });
  await fn('trash.invoice.i1');
  assert.equal(st.written.find(o => o.store === 'invoices').data.net, 1000);
  assert.match(st.toast, /تم استرجاع الفاتورة/);
});

test('import validator judges trash content; own trash file passes (certainty break #1/#2)', () => {
  const healthy = [
    { id: 'trash.return.r1', kind: 'return', store: 'returns', deletedAt: '2027-01-01T00:00:00Z',
      doc: { id: 'r1', num: 7, date: '2027-01-01', clientId: 1, total: 200,
        items: [{ prodId: 10, qty: 2, price: 100, total: 200 }] } },
    { id: 'trash.collection.c1', kind: 'collection', store: 'collections', deletedAt: '2027-01-01T00:00:00Z',
      doc: { id: 'c1', num: 12, date: '2027-01-01', clientId: 1, amount: 600 } },
    { id: 'trash.purchase.p1', kind: 'purchase', store: 'purchases', deletedAt: '2027-01-01T00:00:00Z',
      doc: { id: 'p1', num: 3, date: '2027-01-01', supplierId: 2, net: 900, paid: 400,
        items: [{ prodId: 10, qty: 9, price: 100, total: 900 }] } }];
  const base = rows => ({ app: 'Rikaz Pro', version: 10, settings: {},
    invoices: [], extraStores: { trashInvoices: rows } });
  const trashErrs = rows => b1core.b1ValidateBackup(base(rows)).errors
    .filter(m => m.includes('سلة'));
  assert.deepEqual(trashErrs(healthy), [], 'own trash exports clean, no colon-id exception');
  const planted = [
    { id: 'trash.collection.x', kind: 'collection', store: 'collections', deletedAt: 'junk',
      doc: { id: 'y', num: 1, date: 'junk', clientId: 1, amount: -999999 } },
    { id: 'trash.return.z', kind: 'return', store: 'returns', deletedAt: '2027-01-01T00:00:00Z',
      doc: { num: 2, date: '2027-01-01', clientId: 1, total: 200, items: [] } }];
  const errs = trashErrs(planted);
  assert.ok(errs.some(m => m.includes('لا يطابق مستنده')), errs.join('|'));
  assert.ok(errs.some(m => m.includes('تاريخ حذفه غير صالح')), errs.join('|'));
  assert.ok(errs.some(m => m.includes('مبلغ سند التحصيل')), errs.join('|'));
  assert.ok(errs.some(m => m.includes('معرّفه غير صالح')), errs.join('|'));
  // runtime and B1 mirrors agree
  for (const r of [...healthy, { invoice: { id: 'i1' } }, { kind: 'expense', store: 'expenses', doc: {} }])
    assert.deepEqual(b1core.b1TrashDocOf(r), pure._trashDocOf(r));
  assert.equal(b1core.b1TrashKey('return', 'r1'), 'trash.return.r1');
});

test('certainty round 2: reversal/duplicate-normalized/empty-items trash refused by validator', () => {
  const base = rows => ({ app: 'Rikaz Pro', version: 10, settings: {},
    invoices: [], extraStores: { trashInvoices: rows } });
  const errs = rows => b1core.b1ValidateBackup(base(rows)).errors.filter(m => m.includes('سلة'));
  const ret = id => ({ id: 'trash.return.' + id, kind: 'return', store: 'returns',
    deletedAt: '2027-01-01T00:00:00Z',
    doc: { id, num: 7, date: '2027-01-01', clientId: 1, total: 200,
      items: [{ prodId: 10, qty: 2, price: 100, total: 200 }] } });
  assert.ok(errs([ret('01'), ret(1)]).some(m => m.includes('نسختان لنفس المستند')));
  const rev = { id: 'trash.collection.c9', kind: 'collection', store: 'collections',
    deletedAt: '2027-01-01T00:00:00Z',
    doc: { id: 'c9', num: 9, kind: 'reversal', reversalOf: 'c1', date: '2027-01-01', clientId: 1, amount: -600 } };
  assert.ok(errs([rev]).some(m => m.includes('عكسي في سلة')));
  const empty = { id: 'trash.purchase.p9', kind: 'purchase', store: 'purchases',
    deletedAt: '2027-01-01T00:00:00Z',
    doc: { id: 'p9', num: 9, date: '2027-01-01', supplierId: 2, net: 900, paid: 900, items: [] } };
  assert.ok(errs([empty]).some(m => m.includes('بلا بنود')));
  // delegate blocked by LIVE purchase carrying delegateId (symmetry)
  const probs = make('acctDelegateDeleteProblems', { acctSameId: sameId })(
    { purchases: [{ id: 'p1', num: 3, delegateId: 7, net: 900 }] }, 7);
  assert.ok(probs.some(m => m.includes('مشتريات 1')), probs.join('|'));
});
