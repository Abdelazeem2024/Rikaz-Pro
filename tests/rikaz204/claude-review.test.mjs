// Claude review of Rikaz 1.3.48 (2027-01-01) — adjudicated item by item,
// real defects fixed held (no version). قاعدة اليقين: shipped functions run
// with worked numbers + negative controls.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8');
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
const sameId = (a, b) => String(a) === String(b);

function trashHarness({ confirm }) {
  const invoices = [{ id: 'a', num: 49, clientId: 1, date: '2027-01-01', net: 500 },
                    { id: 'b', num: 50, clientId: 1, date: '2027-01-01', net: 700 }];
  const trash = { t1: { id: 't1', deletedAt: '2026-12-30T00:00:00Z', invoice: { id: 't1', num: 50, clientId: 1, date: '2026-12-30', net: 1000, items: [] } } };
  const st = { written: null, toast: '', confirmMsg: '' };
  const C = { clients: [{ id: 1, name: 'محمد' }], settings: { nextInvNum: 51, invPrefix: 'INV' } };
  const fn = make('trashRestoreInvoice', {
    licGuardWrite: () => true,
    idbGet: async (store, id) => store === 'trashInvoices' ? trash[id]
      : invoices.find(i => String(i.id) === String(id)),
    idbAll: async () => Object.values(trash),
    C, acctSameId: sameId, isoDate: d => d,
    acctLoadBook: async () => ({ invoices }), acctEditGuardProblems: () => [],
    td: () => '2027-01-01',
    idbAtomicSingle: async ops => { st.written = ops; },
    rebuildClientBAL: async () => {}, acctRefreshStockDerived: async () => {},
    showToast: m => { st.toast = m; }, closeModal: () => {},
    renderInvoices: () => {}, refreshDash: () => {}, scheduleAutoBackup: () => {},
    appConfirm: async m => { st.confirmMsg = m; return confirm; },
    counterOp: (n, v) => ({ store: 'counters', op: 'put', key: n, data: { id: n, value: v } }),
    b1DocErrors: () => [], trashPurgeExpired: async () => 0, _trashRestoreDoc: async () => {},
  });
  return { fn, st, C };
}

test('Claude #1: duplicate-number restore never writes a second 50', async () => {
  // cancel: stays in trash, nothing written, named
  let h = trashHarness({ confirm: false });
  await h.fn('t1');
  assert.equal(h.st.written, null, 'cancel writes nothing');
  assert.match(h.st.confirmMsg, /INV-50 مستخدم/);
  assert.match(h.st.toast, /لم تُسترجع.*بقيت في السلة/);
  // confirm: renumbered above book+trash+counter, original preserved
  h = trashHarness({ confirm: true });
  await h.fn('t1');
  const put = h.st.written.find(o => o.store === 'invoices');
  assert.equal(put.data.num, 51, 'new number 51, not a second 50');
  assert.equal(put.data.origNum, 50, 'original number preserved on record');
  assert.ok(put.data.restoredRenumberedAt);
  assert.deepEqual(h.st.written.find(o => o.store === 'counters').data,
    { id: 'nextInvNum', value: 52 }, 'counter advanced in same transaction');
  assert.equal(h.C.settings.nextInvNum, 52);
  assert.match(h.st.toast, /برقم جديد 51.*الأصلي 50/);
  // negative control: the pre-fix body had no duplicate check at all
  assert.ok(!fnSrc('trashRestoreInvoice').includes('return showToast(\'✅ تم استرجاع الفاتورة\'); closeModal'),
    'old unconditional success gone');
});

test('Claude #1 root: new invoice number and import counter stand above trash', async () => {
  const free = make('_freeDocNum', {
    invoke: async (cmd,args) => cmd==='kv_trash_doc_max'?(args&&args.store==='invoices'?50:0):49,
    idb: { objectStoreNames: { contains: () => true } },
    idbAll: async store => store === 'trashInvoices'
      ? [{ id: 't1', invoice: { num: 50 } }] : [],
  });
  assert.equal(await free('invoices', 'num', 50), 51, 'counter 50 + trash 50 -> issue 51');
  assert.equal(await free('returns', 'num', 50), 50, 'invoice trash does not own return numbers');
  const counters = make('b1Counters', {});
  const out = counters({ invoices: [{ num: 49 }], settings: { nextInvNum: 50 },
    extraStores: { trashInvoices: [{ invoice: { num: 50 } }] } });
  assert.equal(out.nextInvNum, 51, 'import counter above kept trash');
  const out2 = counters({ invoices: [{ num: 49 }], settings: { nextInvNum: 50 }, extraStores: {} });
  assert.equal(out2.nextInvNum, 50, 'no trash -> unchanged');
});

test('Claude #2: client/product/delegate with only trashed invoices cannot be deleted', async () => {
  const trashRows = [{ id: 't1', invoice: { id: 't1', num: 50, clientId: 1, delegateId: 7,
    items: [{ prodId: 10, qty: 2 }] } }];
  const base = {
    licGuardWrite: () => true, acctSameId: sameId,
    acctLoadBook: async () => ({ invoices: [], returns: [], adjustments: [],
      collections: [], openings: [], purchases: [], purchaseReturns: [], custodyMoves: [] }),
    idbAll: async () => trashRows,
    showToast: m => { base.toast = m; }, scheduleAutoBackup: () => {},
    document: { getElementById: () => null },
    C: { clients: [{ id: 1 }], products: [{ id: 10 }], delegates: [{ id: 7 }] },
    BAL: new Map(), acctId: x => x, clearCl: () => {}, renderClients: () => {},
    renderProds: () => {}, renderDelegates: () => {}, refreshAllDDs: () => {},
    acctDelegateDeleteProblems: () => [],
    idbDel: async () => { base.deleted = true; },
  };
  for (const [fn, id] of [['deleteClient', 1], ['deleteProduct', 10], ['deleteDelegate', 7]]) {
    base.deleted = false; base.toast = '';
    await make(fn, base)(id);
    assert.equal(base.deleted, false, fn + ' blocked by trash');
    assert.match(base.toast, /فاتورة في سلة المحذوفات 1/, fn + ' names the trash');
  }
  // empty trash: deletion proceeds (no false block)
  base.idbAll = async () => []; base.deleted = false;
  await make('deleteClient', base)(1);
  assert.equal(base.deleted, true, 'no trash -> client deletes normally');
});

test('Claude #5: generic document delete confirm names the document; cancel deletes nothing', async () => {
  const st = { msg: '', deleted: false };
  const fn = make('acctDeleteDoc', {
    licGuardWrite: () => true, acctSameId: sameId,
    acctLoadBook: async () => ({ collections: [{ id: 'c1', num: 12, date: '2027-01-01',
      clientId: 1, amount: 600 }] }),
    blIsFrozen: () => false, C: { settings: {}, clients: [{ id: 1, name: 'محمد' }], suppliers: [] },
    isoDate: d => d, appConfirm: async m => { st.msg = m; return false; },
    _acctGuardedWrite: async () => null, _ACCT_KIND: { collections: 'collection' },
    BACKUP_LABELS: { collections: 'سند تحصيل' },
    idbDel: async () => { st.deleted = true; },
    rebuildAllBalances: async () => {}, acctRefreshStockDerived: async () => {},
    refreshDash: () => {}, showToast: () => {}, acctRenderPage: () => {},
    scheduleAutoBackup: () => {}, fmt: n => String(n), n2: n => Number(n) || 0,
  });
  await fn('collections', 'c1');
  assert.match(st.msg, /سند تحصيل رقم 12/);
  assert.match(st.msg, /الطرف: محمد/);
  assert.match(st.msg, /المبلغ: 600/);
  assert.match(st.msg, /سلة المحذوفات ٣ شهور/, 'owner 2027-01-01: collections join trash');
  assert.equal(st.deleted, false);
});

test('Claude #5: plain auto-backup filename says _plain; retention + Rust accept it', () => {
  assert.ok(html.includes("(_plan.mode==='plain-complete'?'_plain':'')"),
    'auto filename marks plain copies');
  const retention = make('b1Retention', {});
  const names = [];
  for (let i = 1; i <= 20; i++)
    names.push('rikaz_auto_backup_2026-12-' + String(i).padStart(2, '0') + '_120000_plain.json');
  const plan = retention(names, 15, 5);
  assert.ok(plan.keptNames.includes('rikaz_auto_backup_2026-12-20_120000_plain.json'));
  assert.ok(plan.keptNames.length >= 15, 'plain day bases retained, not evicted as unparseable');
  assert.ok(rust.includes('strip_suffix("_plain.json")'), 'Rust accepts _plain names');
  assert.ok(rust.includes('rikaz_auto_backup_2026-12-20_120000_plain.json'), 'Rust guard present');
});

test('Claude #1: ledger health check names duplicate document numbers', () => {
  const seg = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
  const H = new Function([fnSrc('isoDate'), fnSrc('numStrict'), fnSrc('n2'),
    fnSrc('retNet'), fnSrc('retCash'), fnSrc('adjNet')].join('\n')
    + ';return{isoDate,n2,retNet,retCash,adjNet};')();
  const C = new Function('n2', 'isoDate', 'retNet', 'retCash', 'adjNet', 'acctToday',
    seg('/*B25-CORE-START*/', '/*B25-CORE-END*/')
    + ';return{acctBookProblems,acctEditGuardProblems};')
    (H.n2, H.isoDate, H.retNet, H.retCash, H.adjNet, () => '2027-01-01');
  const inv = (id, num, extra = {}) => ({ id, num, date: '2026-12-30', clientId: 1,
    net: 100, paid: 0, items: [], ...extra });
  const base = { clients: [{ id: 1 }], returns: [], adjustments: [], collections: [],
    purchases: [], purchaseReturns: [] };
  const dup = { ...base, invoices: [inv('a', 50), inv('b', 50)] };
  assert.ok(C.acctBookProblems(dup, {}).some(m => m.includes('رقم مستند مكرر (50) in invoices'.replace(' in ', ' في '))),
    'duplicate 50 named');
  const rev = { ...base, invoices: [inv('a', 50), inv('r', 50, { kind: 'reversal', reversalOf: 'a' })] };
  assert.ok(!C.acctBookProblems(rev, {}).some(m => m.includes('رقم مستند مكرر')),
    'reversal shares original number by design');
  const before = { ...base, invoices: [inv('b', 50)] };
  assert.ok(C.acctEditGuardProblems(before, dup, {}).some(m => m.includes('رقم مستند مكرر (50)')),
    'edit guard refuses creating the duplicate');
  assert.deepEqual(C.acctEditGuardProblems(dup, dup, {}).filter(m => m.includes('رقم مستند مكرر')), [],
    'pre-existing duplicate does not block unrelated edits');
});

test('Claude #1/#2: import confirmation names stranded trash before any write', () => {
  const warn = make('b1TrashImportWarnings', {});
  // old file (no trash section, invoices up to 50, client 1 only) keeps
  // device trash: num 50 collides, client 2 / delegate 7 / product 10 gone
  const out = warn(
    { invoices: [{ id: 'b', num: 50 }], clients: [{ id: 1 }], products: [], delegates: [] },
    { trashInvoices: [{ id: 't1', invoice: { id: 't1', num: 50, clientId: 2, delegateId: 7,
        items: [{ prodId: 10, qty: 1 }] } }],
      clients: [{ id: 2 }], products: [{ id: 10 }], delegates: [{ id: 7 }], invoices: [] });
  assert.equal(out.length, 4, out.join(' | '));
  assert.match(out[0], /رقمه مستخدم.*إعادة ترقيم/);
  assert.match(out[1], /عميله غير موجود.*لن يُسترجع/);
  assert.match(out[2], /مندوبه غير موجود/);
  assert.match(out[3], /بند بصنف غير موجود/);
  // healthy trash: no warnings
  assert.deepEqual(warn(
    { invoices: [{ id: 'b', num: 49 }], clients: [{ id: 1 }], products: [{ id: 10 }],
      delegates: [{ id: 7 }],
      extraStores: { trashInvoices: [{ id: 't1', invoice: { id: 't1', num: 50, clientId: 1,
        delegateId: 7, items: [{ prodId: 10 }] } }] } },
    {}), []);
  // malformed trash row named, never silent
  assert.match(warn({ extraStores: { trashInvoices: [{ id: 'x' }] } }, {})[0],
    /بلا مستند صالح/);
  assert.ok(html.includes('+numWarn+trashWarn+'), 'warnings reach the confirmation');
});

test('وكيل اليقين breaks: fractional/planted trash numbers never issue or restore', async () => {
  // _freeDocNum: trash 50.5 ignored, counter 51.5 ceils, trash read failure refuses
  const free = make('_freeDocNum', {
    invoke: async (cmd,args) => cmd==='kv_trash_doc_max'?0:49,
    idb: { objectStoreNames: { contains: () => true } },
    idbAll: async () => [{ invoice: { num: 50.5 } }, { invoice: { num: '0x32' } }],
  });
  assert.equal(await free('invoices', 'num', 50), 50, 'no 51.5 chain');
  assert.equal(await free('invoices', 'num', 51.5), 52, 'fractional counter ceils');
  const freeFail = make('_freeDocNum', {
    invoke: async cmd => { if(cmd==='kv_trash_doc_max') throw new Error('no command'); return 49; },
    idb: { objectStoreNames: { contains: () => true } },
    idbAll: async () => { throw new Error('db gone'); },
  });
  await assert.rejects(() => freeFail('invoices', 'num', 50), /سلة المحذوفات/,
    'fail-closed, never a colliding 50');
  // b1Counters strict trash
  const counters = make('b1Counters', {});
  assert.equal(counters({ invoices: [{ num: 49 }], settings: { nextInvNum: 50 },
    extraStores: { trashInvoices: [{ invoice: { num: [50] } }, { invoice: { num: '0x32' } }] } })
    .nextInvNum, 50, 'planted shapes do not raise counter');
  // trash restore: invalid num refused; origNum earliest preserved
  const h = trashHarness({ confirm: true });
  await h.fn('t1');
  assert.equal(h.st.written.find(o => o.store === 'invoices').data.origNum, 50);
  const warn = make('b1TrashImportWarnings', {});
  assert.match(warn({ extraStores: { trashInvoices: [
    { id: 'x', invoice: { id: 'x', num: true, clientId: 1, items: [] } }] } }, {})[0],
    /بلا مستند صالح/, 'num:true is not 1');
  const w2 = warn({ invoices: [{ id: 't1', num: 49 }],
      clients: [{ id: 1, blacklisted: true }], products: [], delegates: [],
      settings: { closedThrough: '2027-01-01' },
      extraStores: { trashInvoices: [{ id: 't1', invoice: { id: 't1', num: 50,
        clientId: 1, date: '2026-12-30', items: {} } },
        { id: 't2', invoice: { id: 't2', num: 51, clientId: null, items: [] } }] } }, {});
  assert.ok(w2.some(m => m.includes('معرّفه يطابق')), w2.join('|'));
  assert.ok(w2.some(m => m.includes('عميله مجمّد')), w2.join('|'));
  assert.ok(w2.some(m => m.includes('فترة مقفلة')), w2.join('|'));
  assert.ok(w2.some(m => m.includes('بنوده تالفة')), w2.join('|'));
  assert.ok(w2.some(m => m.includes('بلا عميل')), w2.join('|'));
});

test('وكيل اليقين breaks: delete naming + items guard + dup false positives', async () => {
  const st = { msg: '' };
  const mk = book => make('acctDeleteDoc', {
    licGuardWrite: () => true, acctSameId: sameId,
    acctLoadBook: async () => book, blIsFrozen: () => false,
    C: { settings: {}, clients: [], suppliers: [], delegates: [{ id: 7, name: 'سامي' }],
      products: [{ id: 10, name: 'سماد' }] },
    isoDate: d => d, appConfirm: async m => { st.msg = m; return false; },
    _acctGuardedWrite: async () => null, _ACCT_KIND: {},
    BACKUP_LABELS: { commissionPayments: 'صرف عمولة', openings: 'رصيد افتتاحي',
      purchases: 'مشتريات' },
    idbDel: async () => {}, rebuildAllBalances: async () => {},
    acctRefreshStockDerived: async () => {}, refreshDash: () => {},
    showToast: () => {}, acctRenderPage: () => {}, scheduleAutoBackup: () => {},
    fmt: n => String(n), n2: n => Number(n) || 0,
  });
  await mk({ commissionPayments: [{ id: 'p1', num: null, date: '2027-01-01',
    delegateId: 7, total: null, amount: 250 }] })('commissionPayments', 'p1');
  assert.match(st.msg, /الطرف: سامي/); assert.match(st.msg, /المبلغ: 250/);
  assert.ok(!st.msg.includes('رقم null'), st.msg);
  await mk({ openings: [{ id: 'o1', date: '2027-01-01', openingType: 'inventory',
    prodId: 10, qty: 40 }] })('openings', 'o1');
  assert.match(st.msg, /الصنف: سماد — الكمية: 40/);
  await mk({ purchases: [{ id: 'b1', num: 3, date: '2027-01-01', total: 1000, net: 900 }] })
    ('purchases', 'b1');
  assert.match(st.msg, /المبلغ: 900/, 'same number as the list (net)');
  // deleteProduct with planted items:{} refuses by name, never throws
  const base = { licGuardWrite: () => true, acctSameId: sameId,
    acctLoadBook: async () => ({ invoices: [], returns: [], purchases: [],
      purchaseReturns: [], openings: [], custodyMoves: [] }),
    idbAll: async () => [{ invoice: { items: {} } }],
    showToast: m => { base.toast = m; }, scheduleAutoBackup: () => {},
    C: { products: [{ id: 10 }] }, renderProds: () => {},
    idbDel: async () => { base.deleted = true; } };
  await make('deleteProduct', base)(10);
  assert.equal(base.deleted, true, 'malformed trash items do not block or throw');
});
