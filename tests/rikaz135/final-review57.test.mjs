// Rikaz 1.3.5 note 57 — final independent review defects.
// Hand numbers; each case fails on the pre-57 tree.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { KvBackend } from '../import-regression/lib/backend.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');
const seg = (a, b) => {
  const i = html.indexOf(a); assert.ok(i >= 0, a);
  const j = html.indexOf(b, i); assert.ok(j > i, b);
  return html.slice(i, j);
};
function fnSrc(name) {
  const start = html.indexOf('function ' + name + '(');
  assert.ok(start >= 0, name);
  let i = html.indexOf('{', start), depth = 0, inS = null, esc = false;
  for (; i < html.length; i++) {
    const ch = html[i];
    if (inS) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === inS) inS = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inS = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return html.slice(start, i + 1);
  }
  throw new Error('unbalanced ' + name);
}
const H = new Function([fnSrc('isoDate'), fnSrc('numStrict'), fnSrc('n2'),
  fnSrc('retNet'), fnSrc('adjNet')].join('\n') + ';return {isoDate,n2,retNet,adjNet};')();
const { n2, isoDate, retNet, adjNet } = H;
const C = new Function('n2', 'isoDate', 'retNet', 'adjNet',
  seg('/*B25-CORE-START*/', '/*B25-CORE-END*/')
  + ';return {acctKey,acctSameId,acctDelegateLedger,acctPerfLedger,acctReturnAllocations,acctCustodyBalanceOf};')
  (n2, isoDate, retNet, adjNet);
const CUST = new Function('acctSameId', 'acctKey',
  seg('/*CUSTODY-CORE-START*/', '/*CUSTODY-CORE-END*/')
  + ';return {custodyCompute,custodyReportText};')(C.acctSameId, C.acctKey);
const B1 = new Function(seg('/*B1-CORE-START*/', '/*B1-CORE-END*/')
  + ';return {b1DuplicateBackupKey,b1ParseBackupText,b1ValidateBackup};')();

const book = () => ({
  clients: [{ id: 1, name: 'عميل', delegateId: 8, route: 'خط ب' }],
  delegates: [{ id: 7, name: 'بائع', commRate: 5 }, { id: 8, name: 'مستلم', commRate: 5 }],
  products: [{ id: 100, name: 'صنف', unit: 'عبوة' }],
  invoices: [{ id: 10, num: 1010, clientId: 1, delegateId: 7, route: 'خط أ',
    date: '2026-01-05', net: 1000, paid: 0, commRate: 5, createdAt: 1,
    items: [{ prodId: 100, prodName: 'صنف', qty: 10, price: 100, total: 1000 }] }],
  returns: [], collections: [], adjustments: [], openings: [],
  commissionPayments: [], suppliers: [], purchases: [], purchaseReturns: [],
  supplierPayments: [], expenses: [], expenseItems: [], financiers: [],
  finTransactions: [], finSettlements: [], custodyMoves: [], settings: {},
});

test('57-acct1/4 line-linked return belongs to invoice seller in delegate AND performance', () => {
  const b = book();
  // return stamped delegate 8, NO header link, line links invoice 10 (seller 7)
  b.returns = [{ id: 20, num: 1, clientId: 1, delegateId: 8, route: 'خط ب',
    date: '2026-01-10', total: 300, cashRefunded: 50, createdAt: 2,
    items: [{ prodId: 100, prodName: 'صنف', qty: 3, price: 100, total: 300, invoiceId: 10 }] }];
  const dl = C.acctDelegateLedger(b, null, null);
  const r7 = dl.rows.find(r => r.delegateId === 7);
  const r8 = dl.rows.find(r => r.delegateId === 8);
  assert.equal(r7.returnsGross, 300); assert.equal(r7.retDeducted, 250);
  assert.equal(r7.cashRefund, 50); assert.equal(r8.returnsGross, 0);
  assert.equal(r7.routes.find(rt => rt.route === 'خط أ').returnsGross, 300);
  const pe = C.acctPerfLedger(b, null, null);
  const p7 = pe.rows.find(r => r.delegateId === 7);
  const p8 = pe.rows.find(r => r.delegateId === 8);
  assert.equal(p7.sales, 1000); assert.equal(p7.returnsGross, 300);
  assert.equal(p7.paid, -50); // cash refunded, owner remaining formula unchanged
  assert.equal(p7.netSales, 700); assert.equal(p7.remaining, 750);
  assert.equal(p8.returnsGross, 0);
  // unlinked return falls back to the return delegate, both ledgers
  b.returns[0].items = [{ prodId: 100, prodName: 'صنف', qty: 3, price: 100, total: 300 }];
  const dl2 = C.acctDelegateLedger(b, null, null);
  assert.equal(dl2.rows.find(r => r.delegateId === 8).returnsGross, 300);
  assert.equal(C.acctPerfLedger(b, null, null).rows.find(r => r.delegateId === 8).returnsGross, 300);
  // split lines across two sellers foot exactly
  const b2 = book();
  b2.invoices.push({ id: 11, num: 1011, clientId: 1, delegateId: 8, route: 'خط ب',
    date: '2026-01-06', net: 500, paid: 0, commRate: 5, createdAt: 3,
    items: [{ prodId: 100, prodName: 'صنف', qty: 5, price: 100, total: 500 }] });
  b2.returns = [{ id: 21, num: 2, clientId: 1, delegateId: 8, date: '2026-01-10',
    total: 400, cashRefunded: 40, createdAt: 4, items: [
      { prodId: 100, prodName: 'صنف', qty: 3, price: 100, total: 300, invoiceId: 10 },
      { prodId: 100, prodName: 'صنف', qty: 1, price: 100, total: 100, invoiceId: 11 }] }];
  const allocs = C.acctReturnAllocations(b2.returns[0],
    new Map(b2.invoices.map(i => [C.acctKey(i.id), i])));
  assert.equal(n2(allocs.reduce((s, a) => s + a.gross, 0)), 400);
  assert.equal(n2(allocs.reduce((s, a) => s + a.net, 0)), 360);
  assert.equal(n2(allocs.reduce((s, a) => s + a.cash, 0)), 40);
  const dl3 = C.acctDelegateLedger(b2, null, null);
  assert.equal(dl3.rows.find(r => r.delegateId === 7).returnsGross, 300);
  assert.equal(dl3.rows.find(r => r.delegateId === 8).returnsGross, 100);
  const pe3 = C.acctPerfLedger(b2, null, null);
  assert.equal(pe3.rows.find(r => r.delegateId === 7).returnsGross, 300);
  assert.equal(pe3.rows.find(r => r.delegateId === 8).returnsGross, 100);
});

test('57-acct2 custody report: damaged separate, excess unload/transfer named and capped', () => {
  const moves = [
    { id: 1, kind: 'load', delegateId: 7, prodId: 100, qty: 10, date: '2026-01-01', createdAt: 1 },
    { id: 2, kind: 'unload', delegateId: 7, prodId: 100, qty: 14, date: '2026-01-03', createdAt: 3 },
  ];
  const returns = [{ id: 30, clientId: 1, delegateId: 7, date: '2026-01-02', createdAt: 2,
    items: [{ prodId: 100, prodName: 'صنف', qty: 3, price: 0, total: 0, condition: 'damaged' }] }];
  const comp = CUST.custodyCompute({ moves, invoices: [], returns,
    products: book().products, clients: book().clients, delegateId: 7,
    delegateName: 'بائع', cutoff: '2026-01-03', today: '2026-01-03' });
  const row = comp.rows.find(r => r.prodId === 100);
  // sound 10 loaded, damaged +3, unload capped at sound 10 -> car = 3 damaged
  assert.equal(row.sound, 0); assert.equal(row.damaged, 3); assert.equal(row.qty, 3);
  assert.equal(row.excessUnload, 4);
  assert.deepEqual(comp.damagedRows.map(r => r.qty), [3]);
  assert.deepEqual(comp.excessRows.map(r => [r.kind, r.qty]), [['unload', 4]]);
  assert.equal(comp.deductions[0].excess, 4);
  assert.ok(comp.warnings.some(w => /يتجاوز العهدة السليمة/.test(w)), comp.warnings.join('|'));
  const txt = CUST.custodyReportText({ delegateName: 'بائع', date: '2026-01-03',
    loadedToday: comp.loadedToday, oldRows: comp.oldRows, damagedRows: comp.damagedRows,
    excessRows: comp.excessRows, deductions: comp.deductions, rows: comp.rows,
    warnings: comp.warnings });
  // owner 2026-12-26: only new/deduct/in-car sections; excess stays named
  // inside the deduct line, never a fourth section. Owner 2026-12-28:
  // warning sentences are filler — out of the report, internal only.
  assert.ok(!txt.includes('تالف/عينة في العربية'),'no damaged section');
  assert.ok(!txt.includes('زيادة مرفوضة'),'no excess section');
  assert.match(txt, /\(منها زيادة 4\)/);
  assert.ok(!txt.includes('يتجاوز العهدة السليمة'),'no warning filler in report');
  // ledger agrees
  const bal = C.acctCustodyBalanceOf({ custodyMoves: moves, invoices: [], returns,
    clients: book().clients }, 7, 100, '2026-01-03');
  assert.equal(bal.sound, row.sound); assert.equal(bal.damaged, row.damaged);
  assert.equal(bal.excessUnload, row.excessUnload);
  // transfer-in beyond sender custody: capped + named
  const moves2 = [
    { id: 1, kind: 'load', delegateId: 7, prodId: 100, qty: 2, date: '2026-01-01', createdAt: 1 },
    { id: 2, kind: 'transferOut', delegateId: 7, toDelegateId: 8, pairId: 'p1', prodId: 100, qty: 5, date: '2026-01-02', createdAt: 2 },
    { id: 3, kind: 'transferIn', delegateId: 8, fromDelegateId: 7, pairId: 'p1', prodId: 100, qty: 5, date: '2026-01-02', createdAt: 3 },
  ];
  const comp8 = CUST.custodyCompute({ moves: moves2, invoices: [], returns: [],
    products: book().products, clients: [], delegateId: 8, cutoff: '2026-01-02', today: '2026-01-02' });
  const row8 = comp8.rows.find(r => r.prodId === 100);
  assert.equal(row8.qty, 2); assert.equal(row8.excessTransfer, 3);
  assert.deepEqual(comp8.excessRows.map(r => [r.kind, r.qty]), [['transfer', 3]]);
});

test('57-backup3 duplicate JSON keys rejected inside records and nested lines', () => {
  assert.equal(B1.b1DuplicateBackupKey('{"a":1,"a":2}'), 'a');
  assert.equal(B1.b1DuplicateBackupKey('{"invoices":[{"id":1,"net":5,"net":9}]}'), 'net');
  assert.equal(B1.b1DuplicateBackupKey('{"returns":[{"items":[{"qty":1,"qty":2}]}]}'), 'qty');
  assert.equal(B1.b1DuplicateBackupKey('{"extraStores":{"drafts":[{"id":1,"id":2}]}}'), 'id');
  assert.equal(B1.b1DuplicateBackupKey('{"a":{"b":1},"c":[{"b":2}]}'), null);
  assert.throws(() => B1.b1ParseBackupText('{"invoices":[{"id":1,"id":2}]}'), /مفتاح مكرر/);
});

test('57-backup1 localState stage/verify + whole rollback on apply failure', () => {
  const src = [html.slice(html.indexOf('const B1_LOCAL_STAGE_PREFIX'),
    html.indexOf('async function importText'))].join('\n');
  const L = new Function(src + ';return {b1LocalSnapshot,b1LocalStageVerify,b1LocalApply};')();
  const mkStorage = failKey => {
    const m = new Map([['old', '1'], ['keep', 'x']]);
    return { get length() { return m.size; },
      key: i => [...m.keys()][i] ?? null,
      getItem: k => m.has(k) ? m.get(k) : null,
      setItem: (k, v) => { if (k === failKey) throw new Error('quota'); m.set(k, String(v)); },
      removeItem: k => m.delete(k), _m: m };
  };
  const st = mkStorage('boom');
  const snap = L.b1LocalSnapshot(st);
  L.b1LocalStageVerify([['a', '1'], ['b', '2']], st); // staging keys cleaned
  assert.deepEqual([...st._m.keys()].sort(), ['keep', 'old']);
  const res = L.b1LocalApply({ apply: [['a', '1'], ['boom', '2']], remove: ['old'] }, st, snap);
  assert.equal(res.ok, false); assert.equal(res.rolledBack, true);
  assert.deepEqual([...st._m.entries()].sort(), [['keep', 'x'], ['old', '1']],
    'no partial localState survives');
  // wiring: stage before commit, apply under snapshot
  // B9 staged import: stage+verify localState BEFORE staging/commit;
  // the one commit is idbStageCommit after the pre-import backup
  assert.match(html, /b1LocalStageVerify\(_localPlan\.apply,localStorage\); \}[\s\S]{0,600}idbStageBegin\(\)/);
  assert.match(html, /writePreImportBackup\(\);[\s\S]{0,1600}__rikaz_pending_import__[\s\S]{0,1400}idbStageCommit\(_stageToken/); // rikaz216 marker set (named on failure) between pre-import backup and commit
  assert.match(html, /b1LocalApply\(_localPlan,localStorage,_localSnap\)/);
});

test('57-backup4/6/7 string amounts refuse aggregate; readback whole; wipe files; raw loud', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz57-'));
  let be = null;
  try {
    be = new KvBackend(path.join(dir, 'rosetta.db'));
    const put = be.db.prepare('INSERT INTO kv_store (store,id,data) VALUES (?,?,?)');
    put.run('invoices', '1', JSON.stringify({ clientId: 7, net: '1,234.56', paid: 0 }));
    await assert.rejects(async () => be.invoke('kv_balance_totals', {}), /غير رقمية/);
    put.run('invoices', '2', JSON.stringify({ clientId: 7, net: '١٢٣٤', paid: 0 }));
    await assert.rejects(async () => be.invoke('kv_balance_totals', {}), /غير رقمية/);
    // frontend fallback stays wired
    assert.match(html, /fall through to the original computation/);
    const rust = read('src-tauri/src/main.rs');
    assert.match(rust, /CASE WHEN json_valid\(data\) THEN json_type\(data,'\$\.net'\) END\) NOT IN \('integer','real'\)/); // CI230: guarded — WHERE json_valid alone let SQLite throw malformed JSON on a corrupt row
    // wipe files mirror + rust
    for (const n of ['rikaz_db_before_v1_123.db', 'crash.log', 'startup-error.log',
      'integrity-warning.log', 'rosetta.db.before-repair-9'])
      fs.writeFileSync(path.join(dir, n), 'x');
    fs.mkdirSync(path.join(dir, 'updates'));
    fs.writeFileSync(path.join(dir, 'updates', 'update-install.log'), 'x');
    const _wt = await be.invoke('wipe_confirm_token', {}); // Band E RK28
    const r = await be.invoke('wipe_app_files', { token: _wt });
    assert.equal(r.deleted.length, 6, JSON.stringify(r));
    assert.ok(fs.existsSync(path.join(dir, 'rosetta.db')));
    assert.match(rust, /fn wipe_app_files_in/);
    assert.match(html, /invoke\('wipe_app_files',\{token:/);
    // _rawRows failure loud at wipe/import/repair/pre-import copy
    assert.ok(!/_rawRows\(st\)/.test(html.replace(/async function _rawRows\(store\)[\s\S]*?\n\}/, '')),
      'no silent [] raw read remains');
    // auto-backup readback covers extraStores/settings/localState
    const ab = html.slice(html.indexOf('const rbEnv=rb.data;'),
      html.indexOf('verifiedNew=true;', html.indexOf('const rbEnv=rb.data;'))); // chunked read-back (owner 2027-01-01)
    assert.match(ab, /B1_EXTRA_STORES/);
    assert.match(ab, /rbData\.settings/);
    assert.match(ab, /rbData\.localState/);
    // coalesce
    assert.match(html, /_abPending=true/);
    assert.match(html, /if\(_abPending\)\{ _abPending=false; scheduleAutoBackup\(60000\); \}/);
  // Windows: SQLite holds rosetta.db/-wal/-shm without FILE_SHARE_DELETE,
  // so rmSync on the open DB throws EPERM there (Linux unlinks happily).
  // Close first, then delete — same pattern as buttons-license.
  } finally { if (be) be.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('57-ui commissions page deleted, ledger/report kept; reminders import cap', () => {
  for (const gone of ['page-commissions', 'calcComm', 'printComm', 'commResult',
    'commDl', 'commFrom', "key:'commission'"])
    assert.ok(!html.includes(gone), gone + ' still present');
  assert.match(html, /function acctCommission\(/);
  assert.match(html, /async function genDlRep\(\)/);
  assert.match(html, /عمولة المندوب/);
  // reminders >50 rejected by validator
  const data = { app: 'x', version: 13, settings: {}, localState: {}, extraStores: {},
    reminders: Array.from({ length: 51 }, (_, i) =>
      ({ id: 'r' + i, text: 't', at: 1893456000000, done: false, color: 0 })) };
  for (const st of ['clients','products','delegates','invoices','returns','adjustments',
    'financiers','finTransactions','finSettlements','suppliers','purchases',
    'purchaseReturns','expenses','expenseItems','collections','supplierPayments',
    'commissionPayments','openings','custodyMoves']) data[st] = [];
  for (const st of ['license','drafts','priceHistory','counters','revocations'])
    data.extraStores[st] = [];
  const v = B1.b1ValidateBackup(data, {});
  assert.ok(v.errors.some(e => /الحد الأقصى 50/.test(e)), v.errors.join(' | '));
});

test('57-build light downgrade explicit, identity gate, locked explained, llama licence+retry', () => {
  const light = JSON.parse(read('src-tauri/tauri.light.conf.json'));
  assert.equal(light.bundle.windows.allowDowngrades, false);
  assert.equal(light.bundle.windows.wix.upgradeCode,
    '86a4f37d-2b9d-53df-b380-f4cc54a3893f');
  const wf = read('.github/workflows/tests.yml');
  assert.match(wf, /node tools\/check-identity\.mjs/);
  // Cargo.lock lacks ed25519-dalek: --locked would break the build, so it
  // stays off with the reason named and the regenerated lock uploaded.
  assert.ok(!/cargo[^\n]*--locked/.test(wf));
  assert.match(wf, /does not contain ed25519-dalek/);
  assert.match(wf, /Cargo\.lock-regenerated/);
  const fetchPs = read('tools/fetch-llama-engine.ps1');
  assert.match(fetchPs, /foreach \(\$attempt in 1\.\.3\)/);
  assert.match(fetchPs, /LICENSE-LLVM-OpenMP missing[\s\S]*throw|throw 'LICENSE-LLVM-OpenMP missing/);
  assert.ok(!/if \(Test-Path \$ompLicense\) \{ Copy-Item/.test(fetchPs),
    'licence must be required, not optional');
});

test('57-merge shard meta validation rejects missing/inconsistent shards', () => {
  const merge = read('tests/import-regression/merge-mutations.mjs');
  assert.match(merge, /duplicate mutation ids defined/);
  assert.match(merge, /sourceExcludedParked/);
  assert.match(merge, /shard-0\.\.shard-7/);
  assert.match(merge, /missing part meta/);
  // integration: one shard only -> refused named, before any record claim
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz57-merge-'));
  try {
    fs.writeFileSync(path.join(out, 'mutations.shard-0.json'), '[]');
    fs.writeFileSync(path.join(out, 'mutations.shard-0.meta.json'), '{}');
    assert.throws(() => execFileSync(process.execPath,
      ['--no-warnings', path.join(root, 'tests/import-regression/merge-mutations.mjs'),
        '--parts=shard-0', '--out=' + out], { encoding: 'utf8', stdio: 'pipe' }),
      /shard meta validation failed|exactly shard-0/);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});
