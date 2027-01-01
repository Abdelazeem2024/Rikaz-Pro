// rikaz210 (held 1.3.48, NO version/package/upload): BAND
// IMPORT-MEMORY+TRASH+AUDIT. B9 practical memory root reductions, B6 trash
// for every document kind, B7 invoice edit audit.
// قاعدة اليقين أو التأكد + وكيل اليقين: shipped functions extracted and run
// with worked numbers; وكيل الشجرة: every delete path, restore party,
// counter and export/import surface carries the same trash kinds.
// Negative controls reintroduce each defect; RIKAZ210_INDEX=<mutated> FAILS.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const htmlPath = process.env.RIKAZ210_INDEX || path.join(root, 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8').replace(/\r\n/g, '\n');
const seg = (a, b) => { const i = html.indexOf(a); assert.ok(i >= 0, a);
  const j = html.indexOf(b, i); assert.ok(j > i, b); return html.slice(i, j); };
function fnSrc(name) {
  let st = html.indexOf('async function* ' + name + '(');
  if (st < 0) st = html.indexOf('async function ' + name + '(');
  if (st < 0) st = html.indexOf('function ' + name + '(');
  assert.ok(st >= 0, name);
  let i = html.indexOf('{', st), d = 0, inS = null, esc = false;
  for (; i < html.length; i++) { const ch = html[i];
    if (inS) { if (esc) esc = false; else if (ch === '\\') esc = true;
      else if (ch === inS) inS = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inS = ch; continue; }
    if (ch === '{') d++; else if (ch === '}' && --d === 0) return html.slice(st, i + 1); }
  throw new Error(name);
}
const stubs = `const n2=v=>{const x=Number(v);if(!Number.isFinite(x))return 0;
  return Math.sign(x)*Math.round((Math.abs(x)+Number.EPSILON)*100)/100;};
const isoDate=v=>{if(!v)return null;const s=String(v).trim();
  const m=s.match(/^(\\d{4})-(\\d{2})-(\\d{2})/);return m?s.slice(0,10):null;};
const retNet=r=>n2(n2(r&&r.total)-n2(r&&r.cashRefunded));
const adjNet=a=>{const v=n2(a&&a.amount);return a&&a.kind==='increase'?n2(-v):v;};
const fmt=v=>n2(v).toFixed(2);`;
const b1 = new Function(stubs + seg('/*B1-CORE-START*/', '/*B1-CORE-END*/') +
  `;return{b1ImportMemoryGate,b1ValidateBackup,b1Counters,b1TrashImportWarnings,
  b1DocErrors,b1TrashDocOf,b1StableChunks,b1Sha256Stream,b1DecryptBackup,
  b1ChunkedJsonParser,B1_STORES};`)();
const acct = new Function(stubs + seg('/*B25-CORE-START*/', '/*B25-CORE-END*/') +
  `;return{acctNormRec,acctNormRecInPlace,acctBookNorm,acctBookProblems,acctSameId};`)();
const trashSeg = html.slice(html.indexOf('const _TRASH_KINDS'),
  html.indexOf('async function _freeDocNum'));
const make = (name, deps, extra = '') => new Function(...Object.keys(deps),
  stubs + trashSeg + extra + fnSrc(name) + ';return ' + name + ';')(...Object.values(deps));
const sameId = (a, b) => String(a) === String(b);
const MB = 1024 * 1024;

// ── B9 memory gate ────────────────────────────────────────────────────────
test('B9 gate: owner 53MB/50k never refused on 4GB; huge file refused by name before read', () => {
  const owner = b1.b1ImportMemoryGate(55881829, 4);
  assert.equal(owner.reject, false);
  assert.equal(owner.msg, '', 'no warning either: estimate ~1.0GB of 4GB');
  assert.ok(owner.estimate > 900 * MB && owner.estimate < 1100 * MB, owner.estimate);
  const huge = b1.b1ImportMemoryGate(250 * MB, 4);
  assert.equal(huge.reject, true);
  assert.match(huge.msg, /رُفض قبل قراءته ولم يتغيّر شيء/);
  assert.match(huge.msg, /٢٥٠|250/);
  const warn = b1.b1ImportMemoryGate(120 * MB, 4);
  assert.equal(warn.reject, false); assert.match(warn.msg, /هل تريد المتابعة/);
  const small2 = b1.b1ImportMemoryGate(55881829, 2);
  assert.equal(small2.reject, false, 'owner file still importable on 2GB (warned)');
  assert.match(small2.msg, /هل تريد المتابعة/);
  // gate is wired BEFORE reading on both entry paths
  const imp = fnSrc('importData');
  assert.ok(imp.indexOf('b1ImportMemoryGate') < imp.indexOf('b1ParseBackupChunked'),
    'file picker gates before parse');
  const abr = fnSrc('abRestore');
  assert.ok(abr.indexOf('b1ImportMemoryGate') < abr.indexOf('readBackupChunked'),
    'restore gates before readBackupChunked');
  assert.ok(abr.indexOf('backup_stat') < abr.indexOf('readBackupChunked'));
});

test('B9 normalize in place + marked reuse: same fields, no copy wave, mark invisible', () => {
  const rec = { id: 'i1', date: '2026-02-01', clientId: 1, net: 1500,
    items: [{ prodId: 10, qty: 5, price: 300, total: 1500 }] };
  const out = acct.acctNormRecInPlace(rec);
  assert.equal(out, rec, 'in place: same object');
  assert.equal(rec.date, '2026-02-01');
  assert.equal(rec.items[0].lineId, 'Li1-1');
  assert.equal(acct.acctNormRec(rec), rec, 'marked record reused, never re-copied');
  assert.equal(JSON.stringify(rec).includes('__acctNormedRec'), false);
  assert.equal(Object.keys(rec).includes('__acctNormedRec'), false);
  const copy = acct.acctNormRec({ id: 'i2', items: [{ prodId: 1, qty: 1, price: 2, total: 2 }] });
  assert.equal(acct.acctNormRec(copy), copy, 'copy marked too');
  // book norm reuses arrays/records on second load
  const book = { invoices: [rec], returns: [] };
  const n1 = acct.acctBookNorm(book);
  assert.equal(n1.invoices, book.invoices);
  assert.equal(acct.acctBookNorm(n1), n1);
  // figures unchanged through book problems on marked book
  const probs = acct.acctBookProblems(
    { clients: [{ id: 1 }], delegates: [], products: [{ id: 10 }], suppliers: [],
      invoices: [{ id: 'i1', num: 1, date: '2026-01-01', clientId: 1, net: 1500, paid: 1500,
        items: [{ prodId: 10, qty: 5, price: 300, total: 1500, lineId: 'L1' }] }],
      returns: [], collections: [], adjustments: [], openings: [], purchases: [],
      purchaseReturns: [], expenses: [], supplierPayments: [], commissionPayments: [],
      financiers: [], finTransactions: [], finSettlements: [], custodyMoves: [] }, {});
  assert.deepEqual(probs.filter(p => /مكرر|يتجاوز/.test(p)), []);
});

test('B9 staged import order: stage+free -> pre-import backup -> one commit; abort on failure', () => {
  const imp = fnSrc('importText');
  const iStage = imp.indexOf('idbStageBegin');
  const iBackup = imp.indexOf('writePreImportBackup');
  const iCommit = imp.indexOf('idbStageCommit');
  assert.ok(iStage > 0 && iStage < iBackup && iBackup < iCommit,
    'pre-import backup runs after import book staged+freed, before commit');
  assert.match(imp, /plan\[_pi\]\[1\]=null/, 'plan frees each store');
  assert.match(imp, /data=null; \/\/ B9: import book freed BEFORE caches/);
  assert.match(imp, /idbStageAbort/, 'failure aborts the stage');
  assert.ok(!imp.includes("idbAtomicSingle(ops,'الاستيراد')"), 'no giant ops array');
  // stage add batches at 4000
  const add = fnSrc('idbStageAdd');
  assert.match(add, /i\+=4000/);
});

test('B9 streamed backup pieces: literal file, integrity matches, encrypted round-trip', async () => {
  const stores = {
    clients: [{ id: 1, name: 'محمد' }], products: [{ id: 10, name: 'كالسيوم' }],
    delegates: [], invoices: [{ id: 'i1', num: 1, date: '2026-01-01', clientId: 1,
      net: 1500, paid: 900, items: [{ prodId: 10, qty: 5, price: 300, total: 1500 }],
      editLog: [{ at: '2026-01-02T10:00:00.000Z',
        changes: [{ field: 'المدفوع', before: '1500.00', after: '900.00' }] }] }],
    returns: [], adjustments: [], financiers: [], finTransactions: [], finSettlements: [],
    suppliers: [], purchases: [], purchaseReturns: [], expenses: [], expenseItems: [],
    collections: [], supplierPayments: [], commissionPayments: [], openings: [],
    custodyMoves: [], reminders: [],
    trashInvoices: [{ id: 'trash.expense.e1', kind: 'expense', store: 'expenses',
      deletedAt: '2026-01-01T00:00:00.000Z',
      doc: { id: 'e1', docNum: 9, date: '2026-01-01', expenseItemId: 3, amount: 250 } }],
    license: [], drafts: [], priceHistory: [], counters: [], revocations: [],
    quarantineReview: [] };
  const counts = {}; for (const st of b1.B1_STORES) counts[st] = stores[st].length;
  for (const st of ['license', 'drafts', 'priceHistory', 'counters', 'revocations',
    'trashInvoices', 'quarantineReview']) counts['extra:' + st] = stores[st].length;
  const meta = { counts, unreadable: [], exportDate: '2026-01-03T00:00:00.000Z',
    completeSecrets: true, settings: { company: 'شركة', backupKey: 'a'.repeat(64) },
    localState: { k: 'v' }, localStateSkipped: [],
    quarantine: { rows: [], stores: {}, note: 'حجر' }, ownExceptions: null,
    extraStores: ['license', 'drafts', 'priceHistory', 'counters', 'revocations',
      'trashInvoices', 'quarantineReview'] };
  const deps = {
    invoke: async (cmd, a) => {
      assert.equal(cmd, 'kv_raw_rows_page');
      const rows = (stores[a.store] || []).map(r => ({ id: String(r.id), data: JSON.stringify(r) }));
      return { rows: a.afterId ? [] : rows, done: true, next_after: null };
    },
    BACKUP_STORES: b1.B1_STORES, BACKUP_APP: 'Rikaz Pro', APP_VERSION: '1.3.48',
    BACKUP_FORMAT_VERSION: 13, b1StableChunks: b1.b1StableChunks,
    b1Sha256Stream: b1.b1Sha256Stream, backupSignStamp: h => 'sig:' + h.slice(0, 8),
    b1PwRecordParts: null, b1Encryptor: null, B1_ENC_CHUNK_CHARS: 2097152,
    B1_ENC_TRAILER: '\n__RIKAZ_ENC_END__:',
  };
  const piecesFn = new Function(...Object.keys(deps),
    stubs + fnSrc('_storePieces') + fnSrc('backupMetaPieces') + ';return backupMetaPieces;'
  )(...Object.values(deps));
  let text = ''; for await (const p of piecesFn(meta)) text += p;
  const parsed = JSON.parse(text);
  assert.equal(parsed.invoices[0].editLog[0].changes[0].after, '900.00', 'editLog literal');
  assert.equal(parsed.extraStores.trashInvoices[0].doc.amount, 250, 'trash literal');
  assert.equal(parsed.counts.invoices, 1);
  // integrity = stable hash of body without integrity fields
  const clone = { ...parsed }; delete clone.integrity; delete clone.integritySig;
  const h = b1.b1Sha256Stream(); let buf = '';
  for (const p of b1.b1StableChunks(clone)) { buf += p; if (buf.length > 1e6) { h.update(buf); buf = ''; } }
  if (buf) h.update(buf);
  assert.equal(parsed.integrity, h.digestHex(), 'streamed integrity exact');
  const v = b1.b1ValidateBackup(parsed, { encrypted: false });
  assert.deepEqual(v.errors.filter(e => /سلة|سجل تعديل/.test(e)), [], v.errors.join('|'));
});

// ── B6 trash every kind ───────────────────────────────────────────────────
const KINDS = [
  ['adjustment', 'adjustments', { id: 'a1', num: 40, date: '2026-01-01', clientId: 1, kind: 'deduct', amount: 250 }],
  ['purchaseReturn', 'purchaseReturns', { id: 'pr1', num: 7, date: '2026-01-01', supplierId: 2, total: 300, items: [{ prodId: 10, qty: 3, price: 100, total: 300 }] }],
  ['expense', 'expenses', { id: 'e1', docNum: 9, date: '2026-01-01', expenseItemId: 3, itemName: 'بنزين', amount: 250 }],
  ['supplierPayment', 'supplierPayments', { id: 'sp1', date: '2026-01-01', supplierId: 2, amount: 700 }],
  ['commissionPayment', 'commissionPayments', { id: 'cp1', date: '2026-01-01', delegateId: 7, amount: 120 }],
  ['opening', 'openings', { id: 'o1', date: '2026-01-01', openingType: 'client', clientId: 1, amount: 1000 }],
  ['custody', 'custodyMoves', { id: 'cu1', date: '2026-01-01', kind: 'load', delegateId: 7, prodId: 10, qty: 20 }],
  ['finTx', 'finTransactions', { id: 'ft1', date: '2026-01-01', finId: 5, type: 'deposit', amount: 5000 }],
  ['finSettlement', 'finSettlements', { id: 'fs1', finId: 5, periodFrom: '2026-01-01', periodTo: '2026-01-31', profitDue: 800 }],
];
test('B6 kinds registered in both mirrors; counters stand above trashed numbers', () => {
  const pure = new Function(trashSeg + ';return{_TRASH_KINDS,_trashDocOf,_trashPutOp};')();
  for (const [kind, store, doc] of KINDS) {
    assert.equal(pure._TRASH_KINDS[kind].store, store, kind);
    const t = pure._trashDocOf({ id: 'trash.' + kind + '.' + doc.id, kind, store, doc });
    assert.equal(t.kind, kind);
    const op = pure._trashPutOp(kind, doc, '2026-01-01T00:00:00.000Z');
    assert.equal(op.data.expiresAt, '2026-04-01T00:00:00.000Z', kind + ' 3 months');
    assert.equal(b1.b1TrashDocOf({ kind, store, doc }).kind, kind, 'B1 mirror ' + kind);
  }
  const trash = KINDS.map(([kind, store, doc]) =>
    ({ id: 'trash.' + kind + '.' + doc.id, kind, store, deletedAt: '2026-01-01T00:00:00Z', doc }));
  const counters = b1.b1Counters({ adjustments: [], purchaseReturns: [], expenses: [],
    settings: {}, extraStores: { trashInvoices: trash } });
  assert.equal(counters.nextAdjId, 41, 'adjustment 40 in trash -> next 41');
  assert.equal(counters.nextPurRetNum, 8);
  assert.equal(counters.nextExpDocNum, 10, 'expense docNum 9 in trash -> next 10');
  // import validation accepts every kind literally (no trash errors)
  const data = { app: 'Rikaz Pro', version: 13, settings: {}, extraStores: { trashInvoices: trash },
    clients: [{ id: 1, name: 'محمد' }], suppliers: [{ id: 2, name: 'مورد' }],
    delegates: [{ id: 7, name: 'سامي' }], products: [{ id: 10, name: 'كالسيوم' }],
    financiers: [{ id: 5, name: 'ممول', code: 'FIN-1' }], invoices: [] };
  for (const st of b1.B1_STORES) if (!data[st]) data[st] = [];
  const v = b1.b1ValidateBackup(data, { encrypted: false });
  assert.deepEqual(v.errors.filter(e => /سلة/.test(e)), [], v.errors.join('|'));
  const round = JSON.parse(JSON.stringify(trash));
  assert.deepEqual(round, trash, 'literal JSON round-trip');
});

function restoreHarness(rows, book, confirm = true) {
  const st = { written: null, toast: '', msg: '' };
  const C = { clients: [{ id: 1, name: 'محمد' }], delegates: [{ id: 7 }],
    products: [{ id: 10 }], suppliers: [{ id: 2 }],
    settings: { nextAdjId: 41, nextPurRetNum: 8, nextExpDocNum: 10 } };
  const fn = make('_trashRestoreDoc', {
    idbGet: async (store, id) => (book[store] || []).find(r => String(r.id) === String(id)),
    C, acctSameId: sameId,
    acctLoadBook: async () => book, acctEditGuardProblems: () => [],
    td: () => '2026-02-01', idbAll: async s => s === 'trashInvoices' ? rows
      : s === 'financiers' ? [{ id: 5, name: 'ممول' }] : [],
    appConfirm: async m => { st.msg = m; return confirm; },
    idbAtomicSingle: async o => { st.written = o; },
    counterOp: (n, v) => ({ store: 'counters', op: 'put', key: n, data: { id: n, value: v } }),
    rebuildAllBalances: async () => {}, acctRefreshStockDerived: async () => {},
    renderReturns: () => {}, acctRenderPage: () => {}, refreshDash: () => {},
    scheduleAutoBackup: () => {}, closeModal: () => {},
    showToast: m => { st.toast = m; }, b1DocErrors: b1.b1DocErrors,
    acctFinSettlementProblems: () => [], finLoadAll: async () => {},
    finDepositYearScan: () => {},
  });
  return { fn, st, C };
}
const trashRow = (kind, store, doc) => ({ id: 'trash.' + kind + '.' + doc.id, kind, store,
  deletedAt: '2026-01-01T00:00:00Z', doc });

test('B6 restore every new kind with exact amounts; party refusals write nothing', async () => {
  const book = { adjustments: [], purchaseReturns: [], expenses: [], supplierPayments: [],
    commissionPayments: [], openings: [], custodyMoves: [], finTransactions: [],
    finSettlements: [], invoices: [], purchases: [], suppliers: [{ id: 2 }] };
  for (const [kind, store, doc] of KINDS) {
    const row = trashRow(kind, store, doc);
    const h = restoreHarness([row], book);
    await h.fn(row);
    const put = (h.st.written || []).find(o => o.store === store && o.op === 'put');
    assert.ok(put, kind + ' restored: ' + h.st.toast);
    assert.equal(put.data.id, doc.id);
    assert.equal(put.data.amount ?? put.data.total ?? put.data.profitDue ?? put.data.qty,
      doc.amount ?? doc.total ?? doc.profitDue ?? doc.qty, kind + ' amount exact');
    assert.ok(h.st.written.some(o => o.store === 'trashInvoices' && o.op === 'delete'), kind);
  }
  // refusals: missing financier / supplier / delegate / client
  const refusals = [
    ['finTx', 'finTransactions', { id: 'ft9', date: '2026-01-01', finId: 99, type: 'deposit', amount: 5 }, /ممول.*مش موجود/],
    ['supplierPayment', 'supplierPayments', { id: 'sp9', date: '2026-01-01', supplierId: 99, amount: 5 }, /مورد.*مش موجود/],
    ['commissionPayment', 'commissionPayments', { id: 'cp9', date: '2026-01-01', delegateId: 99, amount: 5 }, /مندوب.*مش موجود/],
    ['adjustment', 'adjustments', { id: 'a9', num: 41, date: '2026-01-01', clientId: 99, kind: 'deduct', amount: 5 }, /عميل.*مش موجود/],
    ['opening', 'openings', { id: 'o9', date: '2026-01-01', openingType: 'inventory', prodId: 99, qty: 5 }, /صنف.*مش موجود/],
  ];
  for (const [kind, store, doc, re] of refusals) {
    const row = trashRow(kind, store, doc);
    const h = restoreHarness([row], book);
    await h.fn(row);
    assert.equal(h.st.written, null, kind);
    assert.match(h.st.toast, re, kind);
  }
  // other income (no client) restores
  const oi = trashRow('adjustment', 'adjustments',
    { id: 'oi1', num: 42, date: '2026-01-01', clientId: null, kind: 'increase', category: 'otherIncome', amount: 300 });
  const h = restoreHarness([oi], book);
  await h.fn(oi);
  assert.equal(h.st.written.find(o => o.store === 'adjustments').data.amount, 300);
  // duplicate adjustment number renumbers with counter
  const dupBook = { ...book, adjustments: [{ id: 'a9', num: 40, clientId: 1, amount: 1 }] };
  const dup = trashRow('adjustment', 'adjustments', KINDS[0][2]);
  const hd = restoreHarness([dup], dupBook, true);
  await hd.fn(dup);
  assert.equal(hd.st.written.find(o => o.store === 'adjustments').data.num, 41);
  assert.equal(hd.st.written.find(o => o.store === 'adjustments').data.origNum, 40);
  assert.deepEqual(hd.st.written.find(o => o.store === 'counters').data,
    { id: 'nextAdjId', value: 42 });
});

test('B6 custody pair restores together; half pair refused', async () => {
  const out = { id: 'cu1', date: '2026-01-01', kind: 'transferOut', delegateId: 7, toDelegateId: 7, prodId: 10, qty: 20, pairId: 'p1' };
  const inn = { id: 'cu2', date: '2026-01-01', kind: 'transferIn', delegateId: 7, prodId: 10, qty: 20, pairId: 'p1' };
  const book = { custodyMoves: [], invoices: [], suppliers: [] };
  const rows = [trashRow('custody', 'custodyMoves', out), trashRow('custody', 'custodyMoves', inn)];
  const h = restoreHarness(rows, book);
  await h.fn(rows[0]);
  const puts = h.st.written.filter(o => o.store === 'custodyMoves' && o.op === 'put');
  assert.equal(puts.length, 2, 'both legs restored atomically');
  assert.equal(h.st.written.filter(o => o.store === 'trashInvoices').length, 2);
  const half = restoreHarness([rows[0]], book);
  await half.fn(rows[0]);
  assert.equal(half.st.written, null);
  assert.match(half.st.toast, /نصف تحويل/);
});

test('B6 delete paths trash (acctDeleteDoc kinds, adjustment, custody, fin, orphan)', async () => {
  // acctDeleteDoc for expense/supplierPayment/commissionPayment/opening/purchaseReturn
  for (const [store, doc, kind] of [
    ['expenses', { id: 'e1', docNum: 9, date: '2026-01-01', amount: 250 }, 'expense'],
    ['supplierPayments', { id: 'sp1', date: '2026-01-01', supplierId: 2, amount: 700 }, 'supplierPayment'],
    ['commissionPayments', { id: 'cp1', date: '2026-01-01', delegateId: 7, amount: 120 }, 'commissionPayment'],
    ['openings', { id: 'o1', date: '2026-01-01', openingType: 'client', clientId: 1, amount: 1000 }, 'opening'],
    ['purchaseReturns', { id: 'pr1', num: 7, date: '2026-01-01', supplierId: 2, total: 300, items: [] }, 'purchaseReturn'],
  ]) {
    const ops = []; let msg = '';
    const fn = make('acctDeleteDoc', {
      licGuardWrite: () => true, acctSameId: sameId,
      acctLoadBook: async () => ({ [store]: [doc] }), blIsFrozen: () => false,
      C: { settings: {}, clients: [{ id: 1, name: 'محمد' }], suppliers: [{ id: 2, name: 'مورد' }],
        delegates: [{ id: 7, name: 'سامي' }], products: [] },
      appConfirm: async m => { msg = m; return true; },
      _acctGuardedWrite: async () => null,
      _ACCT_KIND: { purchases: 'purchase', purchaseReturns: 'purchaseReturn', expenses: 'expense',
        collections: 'collection', supplierPayments: 'supplierPayment',
        commissionPayments: 'commissionPayment', openings: 'opening', adjustments: 'adjustment' },
      BACKUP_LABELS: {}, idbAll: async () => [],
      idbAtomicSingle: async o => ops.push(...o),
      idbDel: async () => { ops.permanent = true; },
      rebuildAllBalances: async () => {}, acctRefreshStockDerived: async () => {},
      refreshDash: () => {}, showToast: () => {}, acctRenderPage: () => {},
      scheduleAutoBackup: () => {},
    });
    await fn(store, doc.id);
    assert.match(msg, /سلة المحذوفات ٣ شهور/, store);
    assert.equal(ops.find(o => o.store === 'trashInvoices').data.kind, kind, store);
    assert.equal(ops.permanent, undefined, store + ' never permanent');
  }
  // orphan invoice -> trash, restore refuses while client missing
  const ops = []; let msg = '';
  const orphan = { id: 'i9', num: 99, date: '2026-01-01', clientId: 99, net: 500, items: [] };
  const del = make('deleteOrphanInvoice', {
    licGuardWrite: () => true, idbGet: async () => orphan, idbAll: async () => [],
    appConfirm: async m => { msg = m; return true; },
    idbAtomicSingle: async o => ops.push(...o),
    showToast: () => {}, rebuildAllBalances: async () => {}, refreshDash: () => {},
    document: { querySelectorAll: () => [] },
  });
  await del('i9');
  assert.match(msg, /سلة المحذوفات ٣ شهور/);
  assert.equal(ops.find(o => o.store === 'trashInvoices').data.doc.net, 500);
  assert.ok(ops.some(o => o.op === 'delete' && o.store === 'invoices'));
});

// ── B7 edit audit ─────────────────────────────────────────────────────────
test('B7 editLog: worked changes, no-change silent, text, literal export/import', () => {
  const oldInv = { id: 'i1', num: 1, date: '2026-01-01', clientId: 1, clientName: 'محمد',
    delegateId: 7, delegateName: 'سامي', net: 1500, paid: 1500, discount: 0,
    items: [{ prodId: 10, prodName: 'كالسيوم', qty: 5, price: 300, total: 1500, lineId: 'L1' }] };
  const newInv = { ...oldInv, date: '2026-01-02', net: 900, paid: 900,
    items: [{ prodId: 10, prodName: 'كالسيوم', qty: 3, price: 300, total: 900, lineId: 'L1' }] };
  const fns = new Function(stubs + 'const acctSameId=(a,b)=>String(a)===String(b);'
    + fnSrc('invEditChanges') + fnSrc('invEditLogText')
    + ';return{invEditChanges,invEditLogText};')();
  const changes = fns.invEditChanges(oldInv, newInv, 'محمد', 'سامي');
  assert.deepEqual(changes.map(c => c.field),
    ['التاريخ', 'بند: كالسيوم', 'صافي الفاتورة', 'المدفوع']);
  assert.equal(changes[1].before, 'كمية 5 × سعر 300.00');
  assert.equal(changes[1].after, 'كمية 3 × سعر 300.00');
  assert.equal(changes[3].before, '1500.00'); assert.equal(changes[3].after, '900.00');
  assert.deepEqual(fns.invEditChanges(oldInv, { ...oldInv }, 'محمد', 'سامي'), [],
    'no financial change -> no log entry');
  const edited = { ...newInv, editLog: [{ at: '2026-01-02T10:30:00.000Z', changes }] };
  assert.match(fns.invEditLogText(edited), /معدّلة 1 مرة/);
  assert.match(fns.invEditLogText(edited), /المدفوع: 1500\.00 ← 900\.00/);
  assert.equal(fns.invEditLogText(oldInv), '', 'old invoice: no mark');
  // literal export/import + malformed refused
  const data = { app: 'Rikaz Pro', version: 13, settings: {}, extraStores: {},
    clients: [{ id: 1, name: 'محمد' }], delegates: [{ id: 7, name: 'سامي' }],
    products: [{ id: 10, name: 'كالسيوم' }], invoices: [edited] };
  for (const st of b1.B1_STORES) if (!data[st]) data[st] = [];
  const round = JSON.parse(JSON.stringify(data));
  assert.deepEqual(round.invoices[0].editLog, edited.editLog);
  assert.deepEqual(b1.b1ValidateBackup(round, { encrypted: false })
    .errors.filter(e => /سجل تعديل/.test(e)), []);
  const bad = JSON.parse(JSON.stringify(data));
  bad.invoices[0].editLog = [{ at: 5, changes: 'x' }];
  assert.ok(b1.b1ValidateBackup(bad, { encrypted: false })
    .errors.some(e => /سجل تعديل/.test(e)), 'malformed editLog refused by name');
  // update path appends, list marks, form shows
  assert.match(fnSrc('_doUpdateInvoice'), /updated\.editLog=/);
  assert.match(fnSrc('renderInvoices'), /معدّلة/);
  assert.match(html, /id="invEditLog"/);
});
