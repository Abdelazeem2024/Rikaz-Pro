// Owner 2027-01-01: the startup unsaved-invoice-draft dialog showed on every
// open and OK/Cancel made no visible difference. Root: OK filled the hidden
// invoice page and stayed on the dashboard; Cancel kept the draft silently,
// so the dialog returned forever either way. Behavioral guard over the real
// loadDraft/clearDraft source extracted from index.html, with negative
// controls that reintroduce each half of the defect.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const start = html.indexOf('async function loadDraft()');
const end = html.indexOf('// ═══════════════════════════════════════════════════════════\n//  ↩️ RETURNS SYSTEM');
assert.ok(start > 0 && end > start, 'loadDraft..clearDraft slice found');
const SRC = html.slice(start, end);
// shared predicate + saveDraft live just above loadDraft; pull them verbatim
const pStart = html.indexOf('function _draftMeaningful(x)');
assert.ok(pStart > 0 && pStart < start, 'shared _draftMeaningful found');
const PRED = html.slice(pStart, html.indexOf('function saveDraft()', pStart));
const TODB = html.slice(html.indexOf('function _draftToDb(draft)'), pStart);
const SAVE = html.slice(html.indexOf('function saveDraft()'), start);

function harness({ draft, answers = [], locked = false, src = SRC, lsDraft, pred = PRED, initialEdit = null }) {
  const els = {};
  const mk = () => ({ value: '', textContent: '', innerHTML: '', dataset: {} });
  ['invClSearch','invClId','invRouteLbl','invDl','invDate','invRefNum','invPaidIn','invMethod','invRows','sb-invoice','btnSaveInv','invNum']
    .forEach(id => { els[id] = mk(); });
  const state = {
    dbDraft: draft ? { id: 'current', ...draft } : null,
    lsDraft: lsDraft !== undefined ? (lsDraft ? JSON.stringify(lsDraft) : null)
      : draft ? JSON.stringify(draft) : null,
    rows: [], page: 'dashboard', dialogs: [], toasts: [], editOpened: null,
  };
  const queue = [...answers];
  const fn = new Function(
    'document','localStorage','idbGet','idbDel','idbPut','C','acctSameId','addRow','calcTotals',
    'showToast','appConfirm','licLocked','go','editInvoice','getInvRows','_editInvId','_invEditBase','_invEditStamp','_draftGen','_draftTimer','_draftPending','DRAFT_STORE',
    'let rowCnt=0; ' + TODB + pred + SAVE + src + '; return { loadDraft, saveDraft, getEditId: () => _editInvId };');
  const api = fn(
    { getElementById: id => els[id], querySelector: () => els['sb-invoice'] },
    { getItem: () => state.lsDraft, setItem: (k,v) => { state.lsDraft = v; }, removeItem: () => { state.lsDraft = null; } },
    async () => state.dbDraft,
    async () => { state.dbDraft = null; },
    async (store, row) => { state.dbDraft = row; },
    { clients: [{ id: 1, route: 'خط أ' }], settings: { invPrefix: 'INV', nextInvNum: 2003 } },
    (a, b) => String(a) === String(b),
    (prodId, prodName, qty, price, itemType, lineId, unit) =>
      state.rows.push({ prodId, prodName, qty: Number(qty), price: Number(price), itemType, lineId, unit }),
    () => {},
    msg => state.toasts.push(String(msg)),
    async msg => { state.dialogs.push(String(msg)); return queue.length ? queue.shift() : true; },
    () => locked,
    name => { state.page = name; },
    async id => { state.editOpened = id; api._setEdit && api._setEdit(id); },
    () => state.formRows || [],
    initialEdit, null, null, 0, null, null, 'drafts');
  // editInvoice in the app sets the module-level _editInvId; mirror that by
  // re-binding through a setter the stub above cannot reach, so instead the
  // edit-draft case below drives _editInvId via a patched source line.
  return { state, els, loadDraft: api.loadDraft, saveDraft: api.saveDraft, getEditId: api.getEditId };
}

const DRAFT = {
  clId: 1, clName: 'عميل المسودة', dlId: 2, date: '2026-12-31', refNum: 'A-5',
  paid: '600', payMethod: 'bank',
  items: [{ prodId: 7, prodName: 'مبيد', qty: 2, price: 500, itemType: 'مبيد', lineId: 'L1', unit: 'لتر' }],
};

test('OK restores visibly: invoice page opens, numbers land, draft kept until saved', async () => {
  const { state, els, loadDraft } = harness({ draft: DRAFT, answers: [true] });
  await loadDraft();
  assert.equal(state.page, 'invoice', 'OK must open the invoice page, not fill a hidden one');
  assert.equal(state.rows.length, 1);
  assert.equal(state.rows[0].qty * state.rows[0].price, 1000, '2 x 500 = 1000');
  assert.equal(state.rows[0].lineId, 'L1');
  assert.equal(state.rows[0].unit, 'لتر');
  assert.equal(els.invClSearch.value, 'عميل المسودة');
  assert.equal(els.invPaidIn.value, '600');
  assert.equal(els.invMethod.value, 'bank', 'pay method survives the draft');
  assert.ok(state.dbDraft && state.lsDraft, 'still unsaved: draft kept so a crash loses nothing');
  assert.match(state.toasts.join(' '), /تم استعادة مسودة الفاتورة/);
});

test('Cancel then delete: draft gone from both stores, next start asks nothing', async () => {
  const { state, loadDraft } = harness({ draft: DRAFT, answers: [false, true] });
  await loadDraft();
  assert.equal(state.rows.length, 0, 'nothing restored');
  assert.equal(state.page, 'dashboard');
  assert.equal(state.dbDraft, null, 'db draft deleted');
  assert.equal(state.lsDraft, null, 'local mirror deleted');
  assert.match(state.dialogs[1], /حذف مسودة الفاتورة نهائيًا/);
  const dialogsBefore = state.dialogs.length;
  await loadDraft();
  assert.equal(state.dialogs.length, dialogsBefore, 'second startup: no dialog');
});

test('Cancel then keep: draft stays untouched and is offered again next start', async () => {
  const { state, loadDraft } = harness({ draft: DRAFT, answers: [false, false, false, false] });
  await loadDraft();
  assert.ok(state.dbDraft && state.lsDraft, 'kept draft survives');
  assert.equal(state.rows.length, 0);
  await loadDraft();
  assert.equal(state.dialogs.length, 4, 'offered again, delete asked again');
});

test('blank draft is cleaned silently, never a dialog', async () => {
  const blank = { clId: '', clName: '', paid: '', refNum: '', items: [{ prodId: null, prodName: '', qty: '', price: '' }] };
  const { state, loadDraft } = harness({ draft: blank, answers: [] });
  await loadDraft();
  assert.equal(state.dialogs.length, 0);
  assert.equal(state.dbDraft, null);
  assert.equal(state.lsDraft, null);
});

test('locked licence: no dialog, draft preserved for after activation', async () => {
  const { state, loadDraft } = harness({ draft: DRAFT, answers: [], locked: true });
  await loadDraft();
  assert.equal(state.dialogs.length, 0);
  assert.ok(state.dbDraft && state.lsDraft);
  assert.equal(state.rows.length, 0);
});

test('edit draft returns as an edit of its invoice, overlaying draft values', async () => {
  // The app editInvoice sets module _editInvId; emulate by patching the stub
  // call in a copy of the real source, keeping every other line identical.
  const src = SRC.replace('await editInvoice(d.editInvId,{fromDraft:true});',
    'await editInvoice(d.editInvId,{fromDraft:true}); _editInvId=d.editInvId;');
  assert.notEqual(src, SRC);
  const draft = { ...DRAFT, editInvId: 'inv9', items: [{ ...DRAFT.items[0], qty: 3 }] };
  const { state, loadDraft } = harness({ draft, answers: [true], src });
  await loadDraft();
  assert.equal(state.editOpened, 'inv9', 'original invoice opened for edit, not a new duplicate');
  assert.equal(state.rows[0].qty, 3, 'draft quantity overlays the stored invoice');
  assert.equal(state.rows[0].qty * state.rows[0].price, 1500, '3 x 500 = 1500');
  assert.equal(state.page, 'invoice');
});

test('negative controls: removing navigation or deletion revives the owner defect', async () => {
  const noNav = SRC.replace("if(typeof go==='function') go('invoice',document.getElementById('sb-invoice'));\n", '');
  assert.notEqual(noNav, SRC, 'navigation line present to remove');
  const a = harness({ draft: DRAFT, answers: [true], src: noNav });
  await a.loadDraft();
  assert.equal(a.state.page, 'dashboard', 'without the fix OK is invisible again — guard catches it');

  const noDelete = SRC.replace('clearDraft(); showToast(\'🗑️ تم حذف مسودة الفاتورة\');',
    'showToast(\'🗑️ تم حذف مسودة الفاتورة\');');
  assert.notEqual(noDelete, SRC, 'delete line present to remove');
  const b = harness({ draft: DRAFT, answers: [false, true], src: noDelete });
  await b.loadDraft();
  assert.ok(b.state.dbDraft, 'without the fix Cancel keeps the draft forever — guard catches it');
});

test('newer blank mirror never swallows a meaningful database draft', async () => {
  const blank = { items: [{ prodId: null, prodName: '', qty: '', price: '' }], updatedAt: Date.now() };
  const { state, loadDraft } = harness({ draft: { ...DRAFT }, lsDraft: blank, answers: [true] });
  await loadDraft();
  assert.equal(state.rows.length, 1, 'meaningful draft offered and restored');
  assert.equal(state.rows[0].qty * state.rows[0].price, 1000);
  assert.ok(state.dbDraft, 'not silently erased');
});

test('emptied edit draft: no dialog at all, cleared silently (owner: nothing = no dialog)', async () => {
  const draft = { clId: 1, clName: 'عميل المسودة', dlId: 2, date: '2026-12-31',
    refNum: 'A-5', paid: '', payMethod: 'cash', editInvId: 'inv9', items: [] };
  const { state, loadDraft } = harness({ draft, answers: [] });
  await loadDraft();
  assert.equal(state.dialogs.length, 0, 'customer+delegate+ref+editId alone is not a draft');
  assert.equal(state.dbDraft, null);
  assert.equal(state.lsDraft, null);
  assert.equal(state.page, 'dashboard');
});

test('delegate/customer/ref/date only: never a dialog, both stores cleaned', async () => {
  for (const draft of [
    { dlId: 2, items: [] },
    { clId: 1, clName: 'عميل', items: [{ prodId: null, prodName: '', qty: '', price: '' }] },
    { refNum: 'A-9', date: '2027-01-01', payMethod: 'bank', items: [] },
    { items: [] }, {}, { paid: '0', items: [] },
  ]) {
    const { state, loadDraft } = harness({ draft, answers: [] });
    await loadDraft();
    assert.equal(state.dialogs.length, 0, JSON.stringify(draft));
    assert.equal(state.dbDraft, null);
    assert.equal(state.lsDraft, null);
  }
});

test('real content still offered: paid-only and qty-only drafts open visibly', async () => {
  const a = harness({ draft: { clId: 1, clName: 'عميل', paid: '250', items: [] }, answers: [true] });
  await a.loadDraft();
  assert.equal(a.state.page, 'invoice');
  assert.equal(a.els.invPaidIn.value, '250');
  const b = harness({ draft: { items: [{ prodId: null, prodName: '', qty: 3, price: '' }] }, answers: [true] });
  await b.loadDraft();
  assert.equal(b.state.page, 'invoice');
  assert.equal(b.state.rows[0].qty, 3);
});

test('saveDraft: empty form clears instead of persisting a phantom draft', async () => {
  const { state, els, saveDraft, loadDraft } = harness({ draft: DRAFT, answers: [] });
  els.invClId.value = '1'; els.invDl.value = '2'; els.invRefNum.value = 'A-5';
  state.formRows = [];
  saveDraft();
  assert.equal(state.lsDraft, null, 'mirror cleared, not rewritten empty');
  await new Promise(r => setTimeout(r, 1100));
  assert.equal(state.dbDraft, null, 'no delayed db write resurrects it');
  await loadDraft();
  assert.equal(state.dialogs.length, 0, 'next startup: silence');
});

test('negative control: old predicate (delegate counts) revives the phantom dialog', async () => {
  const oldPred = PRED.replace('||Number(x.paid)>0', '||Number(x.paid)>0||x.dlId||x.clId||x.editInvId');
  assert.notEqual(oldPred, PRED, 'old predicate constructed');
  const bad = harness({ draft: { dlId: 2, items: [] }, answers: [true], pred: oldPred });
  await bad.loadDraft();
  assert.equal(bad.state.dialogs.length, 1, 'old rule: dialog for an empty invoice — guard catches it');
  assert.equal(bad.state.rows.length, 1);
  assert.ok(!bad.state.rows[0].prodId && !bad.state.rows[0].qty, 'and OK opens nothing');
  const good = harness({ draft: { dlId: 2, items: [] }, answers: [] });
  await good.loadDraft();
  assert.equal(good.state.dialogs.length, 0, 'fixed predicate: delegate-only stays silent');
});

test('original invoice unavailable: explicit restore-as-new or keep, never trapped', async () => {
  const draft = { ...DRAFT, editInvId: 'gone1' };
  const a = harness({ draft, answers: [true, true] });
  await a.loadDraft();
  assert.equal(a.state.page, 'invoice', 'restored as a new invoice visibly');
  assert.equal(a.state.rows[0].qty * a.state.rows[0].price, 1000);
  const b = harness({ draft, answers: [true, false] });
  await b.loadDraft();
  assert.equal(b.state.rows.length, 0);
  assert.ok(b.state.dbDraft && b.state.lsDraft, 'kept untouched by explicit choice');
});

test('header/new-invoice wiring: paid, delegate, customer, fresh form all reach the draft', () => {
  // وكيل اليقين round: emptying paid last (act38) and 🆕 new invoice (act42)
  // resurrected a phantom 600/2x500 draft because neither touched saveDraft.
  const aStart = html.indexOf('const _ACT_FNS=[');
  assert.ok(aStart > 0);
  const lines = html.slice(aStart).split('\n').slice(1, 60);
  const calls = [];
  const stub = name => () => calls.push(name);
  const fns = new Function(
    'calcTotals','saveDraft','clearDraft','newInvForm','onInvDlChange','filterInvCl',
    'closeInvClDrop','addRow','printInvoice','saveInvoice','go','document',
    'return [' + lines.slice(0, 43).join('\n') + '];')(
    stub('calcTotals'), stub('saveDraft'), stub('clearDraft'), stub('newInvForm'),
    stub('onInvDlChange'), stub('filterInvCl'), stub('closeInvClDrop'),
    stub('addRow'), stub('printInvoice'), stub('saveInvoice'), stub('go'),
    { getElementById: () => null });
  calls.length = 0; fns[38](); assert.deepEqual(calls, ['calcTotals','saveDraft'], 'paid input saves/clears draft');
  calls.length = 0; fns[42](); assert.deepEqual(calls, ['newInvForm','clearDraft'], 'fresh invoice kills draft');
  calls.length = 0; fns[34](); assert.deepEqual(calls, ['onInvDlChange','saveDraft']);
  calls.length = 0; fns[35](); assert.deepEqual(calls, ['filterInvCl','saveDraft']);
  // ref/method/date header changes also save (change+input listeners)
  assert.match(html, /e\.target\.id==='invRefNum'\|\|e\.target\.id==='invMethod'\)\) saveDraft\(\)/);
  assert.match(html, /refreshInvPrevBal\(\);saveDraft\(\);\} if\(e\.target/);
});

test('new draft over an edit form resets edit mode/header (never overwrites saved invoice)', async () => {
  const { state, els, loadDraft, getEditId } = harness({ draft: DRAFT, answers: [true], initialEdit: 'inv9' });
  els.btnSaveInv.textContent = '💾 تحديث الفاتورة'; els.invNum.value = 'INV-2009';
  await loadDraft();
  assert.equal(getEditId(), null, 'edit mode cleared for a new draft');
  assert.equal(els.btnSaveInv.textContent, '💾 حفظ الفاتورة');
  assert.equal(els.invNum.value, 'INV-2003', 'next new number, not the edited invoice');
  assert.equal(state.rows[0].qty * state.rows[0].price, 1000);
});

test('round-2 wiring: product-name emptying, edit-over-draft guard, reset timer', () => {
  assert.ok(html.split('\n').find(l=>l.startsWith('function filterInvProd')).includes('saveDraft(); }'));
  assert.match(html, /if\(!typed\)\{ calcTotals\(\); saveDraft\(\); return; \}/);
  assert.match(html, /newInvForm\(\); clearDraft\(\); document\.querySelector\('#page-invoice \.page-title'\)/);
  assert.match(html, /if\(!\(_opts&&_opts\.fromDraft\)\)\{[\s\S]{0,1400}حذف المسودة وفتح هذه الفاتورة للتعديل/);
});

test('sequence wins over clock both directions; mirror wins ties', async () => {
  const now = Date.now();
  const db = { ...DRAFT, items: [{ ...DRAFT.items[0], qty: 2 }], updatedAt: now - 5000, seq: 10 };
  const ls = { ...DRAFT, items: [{ ...DRAFT.items[0], qty: 3 }], updatedAt: now + 3 * 86400000, seq: 11 };
  const a = harness({ draft: db, lsDraft: ls, answers: [true] });
  await a.loadDraft();
  assert.equal(a.state.rows[0].qty, 3, 'higher seq 3x500=1500 offered despite future stamp');
  const b = harness({ draft: { ...db, updatedAt: now + 3 * 86400000, seq: 10 },
    lsDraft: { ...ls, updatedAt: now - 1000, seq: 11 }, answers: [true] });
  await b.loadDraft();
  assert.equal(b.state.rows[0].qty, 3, 'future-stamped db does not swallow newer mirror');
  const tie = harness({ draft: { ...db, updatedAt: now }, lsDraft: { ...ls, updatedAt: now }, answers: [true] });
  await tie.loadDraft();
  assert.equal(tie.state.rows[0].qty, 3, 'mirror wins equal stamps');
});
