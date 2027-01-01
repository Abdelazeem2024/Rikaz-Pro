// rikaz216 held 1.3.48 (NO version/package/upload): وكيل اليقين breaks fixed.
// قاعدة اليقين: shipped code extracted and run with worked numbers;
// negative controls reintroduce each defect in-test (mutant must fail).
// RIKAZ216_INDEX=<mutant> must FAIL.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(process.env.RIKAZ216_INDEX || path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8');
const seg = (a, b) => { const i = html.indexOf(a); assert.ok(i >= 0, a);
  const j = html.indexOf(b, i); assert.ok(j > i, b); return html.slice(i, j); };
const fnSrc = (src, name) => { const i = src.indexOf('function ' + name + '(');
  assert.ok(i >= 0, name); let d = 0;
  for (let j = src.indexOf('{', i); j < src.length; j++) {
    if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) return src.slice(i, j + 1); }
  throw new Error(name); };
const B = new Function(seg('/*B1-CORE-START*/', '/*B1-CORE-END*/') +
  ';return{b1EncErrorKind,b1EncStructuralError,B1_ENC_MAX_ATTEMPTS,b1ApplySecretsGate,' +
  'b1ExceptionGate,b1PendingMarkerClearOnError,b1RawRepairConvert,b1ValidateBackup,' +
  'b1EncryptBackup,b1DecryptBackup,b1Encryptor,b1EncEnvelopeValidate};')();

/* ---------- 1) autoBackup gate release ---------- */
function buildGate(mutant) {
  let gate = seg('let _opHolder=null', 'let _invPress=null;');
  let run = seg('async function autoBackupRun(', 'async function backupRetentionRun(');
  if (mutant) run = run.replace('opEnd(_abOp); abRenderStatus();',
    "if(typeof _abOp==='number') opEnd(_abOp); abRenderStatus();");
  const stubs = `
    const showToast=()=>{}; let _abRunning=false,_abPending=false,_abTimer=null,_abDebounce=null;
    let _cfg={enabled:true,dir:'/tmp',lastDate:'',keep:15,keepPreImport:5};
    const abCfg=()=>_cfg; const localDateStr=()=>'2027-01-01';
    const invoke=async()=>'/tmp'; const BACKUP_STORES=[]; const AUTO_BACKUP_KEEP=15;
    const prepareBackupMeta=async()=>({counts:{},unreadable:[],localState:{}});
    const idbCount=async()=>0; const backupCarried=()=>0;
    const programPwRecord=async()=>'';
    const b1NoPwBackupPlan=()=>({mode:'plain-complete',notice:false});
    const notifyPush=()=>{}; const notifyClose=()=>{};
    const settingsPatch=async()=>{}; const abRenderStatus=()=>{};
    const scheduleAutoBackup=()=>{}; const localDateTimeStr=()=>'2027-01-01_120000';
    const backupDirMetaStreamed=async()=>({bytes:10,sha256:'a'.repeat(64)});
    const readBackupChunked=async()=>({data:{completeSecrets:true,settings:{x:1},extraStores:{},localState:{}},bytes:10,sha256:'a'.repeat(64)});
    const b1DecryptBackupProgramHash=async()=>({}); const B1_EXTRA_STORES=[];
    const b1IsObj=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
    const b1Retention=()=>({deleteAuto:[],deletePre:[],deleteEmail:[]});
    const backupRetentionRun=async()=>0;
  `;
  return new Function(stubs + gate + run +
    ';return{opBegin,opEnd,autoBackupRun,setCfg:v=>{_cfg=v;}};')();
}
test('autoBackup kickoff/hourly/manual then save succeeds (gate released)', async () => {
  for (const [force, sched, label] of [[false, false, 'kickoff'], [true, true, 'hourly/scheduler'], [true, false, 'manual']]) {
    const G = buildGate(false);
    const r = await G.autoBackupRun(force, sched);
    assert.ok(['ok', 'empty', 'done-today', 'disabled'].includes(r.status), label + ' ' + r.status);
    const save = G.opBegin('save', { nestedOf: null });
    assert.ok(save, label + ': save after backup must not be locked forever');
    G.opEnd(save);
    // second backup also runs (not busy-locked)
    const r2 = await G.autoBackupRun(true, sched);
    assert.notEqual(r2.status, 'busy', label + ' second run');
  }
  // disabled + done-today early returns also release
  const G = buildGate(false);
  G.setCfg({ enabled: false, dir: '/tmp', lastDate: '' });
  assert.equal((await G.autoBackupRun(false, false)).status, 'disabled');
  assert.ok(G.opBegin('save', { nestedOf: null }), 'save after disabled backup');
});
test('negative control: typeof-number opEnd mutant locks save forever', async () => {
  const G = buildGate(true);
  await G.autoBackupRun(true, false);
  assert.equal(G.opBegin('save', { nestedOf: null }), null,
    'mutant must reproduce the وكيل اليقين break');
  assert.doesNotMatch(html, /typeof _abOp==='number'/);
});

/* ---------- 2) rawRepair restorable ---------- */
const rawRow = (id, obj) => ({ id: String(id), data: JSON.stringify(obj) });
function rawRepairFile() {
  return { app: 'Rikaz Pro', rawRepairCopy: true, forensic: true, restorable: true,
    exportDate: '2027-01-01T00:00:00Z', stores: {
      settings: [{ id: 'main', data: '{corrupt settings' }],
      clients: [rawRow(1, { id: 1, name: 'عميل أ', delegateId: 1 })],
      delegates: [rawRow(1, { id: 1, name: 'مندوب', commRate: 3 })],
      products: [rawRow(1, { id: 1, name: 'صنف', price: 100 })],
      invoices: [rawRow(11, { id: 11, num: 1, clientId: 1, delegateId: 1, date: '2026-01-01',
        net: 1000, paid: 300, remain: 700, items: [{ prodId: 1, qty: 10, price: 100, total: 1000 }] }),
        { id: '99', data: '{broken row' },
        rawRow(98, { id: 77, num: 9, clientId: 1, date: '2026-01-01', net: 5, paid: 0, items: [] })],
      returns: [rawRow(21, { id: 21, num: 1, clientId: 1, delegateId: 1, date: '2026-01-02',
        total: 200, cashRefunded: 50, items: [{ prodId: 1, qty: 2, price: 100, total: 200 }] })],
      collections: [rawRow(31, { id: 31, num: 1, clientId: 1, delegateId: 1, date: '2026-01-03', amount: 100 })],
      openings: [rawRow(41, { id: 41, clientId: 1, openingType: 'client', date: '2025-12-31', amount: 50 })],
      adjustments: [],
      mysteryStore: [rawRow(1, { id: 1, x: 1 })],
    } };
}
test('rawRepair: truly restorable, worked balance 500, quarantine named', () => {
  const rr = B.b1RawRepairConvert(rawRepairFile());
  assert.ok(rr); const d = rr.data;
  assert.equal(d.version, 13);
  assert.deepEqual(d.settings, {}, 'corrupt settings -> device settings kept (overlay of nothing)');
  assert.equal(d.invoices.length, 1, 'broken + id-mismatch rows quarantined, not applied');
  assert.equal(rr.unreadable, 3, 'settings + broken + id-mismatch');
  assert.equal(d.purchases, undefined, 'absent store absent -> device rows kept');
  assert.deepEqual(d.adjustments, [], 'present empty store restores empty');
  assert.ok(d.quarantine.stores.mysteryStore, 'unknown store quarantined raw');
  assert.ok(rr.warnings.some(w => /جنائية/.test(w)), 'forensic warning shown');
  assert.ok(rr.warnings.some(w => /غير مقروء/.test(w)));
  // validator accepts (no integrity/completeSecrets refusal)
  const v = B.b1ValidateBackup(d, { rawRepair: true, encrypted: false });
  assert.deepEqual(v.errors, [], JSON.stringify(v.errors));
  // worked numbers: 1000 - 300 paid - (200-50) return - 100 collection + 50 opening = 500
  const bal = d.invoices[0].net - d.invoices[0].paid
    - (d.returns[0].total - d.returns[0].cashRefunded)
    - d.collections[0].amount + d.openings[0].amount;
  assert.equal(bal, 500);
  // wiring: forensic bypass named, never complete-file wipe, secrets never applied
  assert.match(html, /_completeFile=fileVer>=11&&!_rawRepair/);
  assert.match(html, /_applySecrets=!_rawRepair&&b1ApplySecretsGate/);
  assert.match(html, /_stampState='raw-repair'/);
  assert.match(html, /_validation\.warnings\.unshift\(\.\.\._rawRepairWarnings\)/);
  // empty forensic file refused by name
  assert.throws(() => B.b1RawRepairConvert({ rawRepairCopy: true, stores: {} }), /فارغة/);
  assert.equal(B.b1RawRepairConvert({ app: 'Rikaz Pro', version: 13 }), null, 'normal file untouched');
});

/* ---------- 3) encrypted kinds + retry ---------- */
test('encrypted: wrong-then-right succeeds; structural named, no loop', async () => {
  const data = { app: 'Rikaz Pro', version: 13, pad: 'x'.repeat(2_200_000), n: 42 };
  const env = await B.b1EncryptBackup(data, 'correct-pw');
  assert.equal(env.enc.end, 1);
  assert.ok(env.ciphertext.split('.').length >= 2, 'multi-chunk');
  // wrong password: ambiguous, NOT corrupt (old kind refused retry)
  await assert.rejects(B.b1DecryptBackup(env, 'wrong-pw'),
    e => B.b1EncErrorKind(null, e) === 'wrong-password-or-corrupt' && !e.encStructural);
  assert.equal(B.b1EncErrorKind('كلمة المرور غير صحيحة أو الملف تالف — لم يتغيّر شيء'),
    'wrong-password-or-corrupt');
  // same envelope, right password after wrong: succeeds, numbers exact
  const out = await B.b1DecryptBackup(env, 'correct-pw');
  assert.equal(out.n, 42); assert.equal(out.pad.length, 2_200_000);

  const env2 = await B.b1EncryptBackup(data, 'correct-pw');
  const parts = env2.ciphertext.split('.');
  // truncated: last chunk dropped -> missing end marker, structural
  const trunc = { ...env2, ciphertext: parts.slice(0, -1).join('.') };
  await assert.rejects(B.b1DecryptBackup(trunc, 'correct-pw'),
    e => e.encStructural && B.b1EncErrorKind(null, e) === 'truncated');
  // reordered later chunks: chunk0 proves password, then structural
  const env3 = await B.b1EncryptBackup({ app: 'Rikaz Pro', pad: 'y'.repeat(4_400_000) }, 'pw');
  const p3 = env3.ciphertext.split('.'); assert.ok(p3.length >= 3);
  const reord = { ...env3, ciphertext: [p3[0], p3[2], p3[1], ...p3.slice(3)].join('.') };
  await assert.rejects(B.b1DecryptBackup(reord, 'pw'),
    e => e.encStructural && B.b1EncErrorKind(null, e) === 'reordered');
  // duplicate chunk: envelope structural before any password prompt
  const dup = { ...env2, ciphertext: [parts[0], parts[0], ...parts.slice(1)].join('.') };
  assert.ok(B.b1EncEnvelopeValidate(dup).some(m => /مكرر/.test(m)));
  await assert.rejects(B.b1DecryptBackup(dup, 'correct-pw'),
    e => e.encStructural && B.b1EncErrorKind(null, e) === 'duplicate');
  // missing end marker with enc.end declared
  const enc = await B.b1Encryptor('pw');
  const noEnd = { ...enc.header, ciphertext: await enc.encryptChunk(JSON.stringify({ app: 'Rikaz Pro', n: 1 })) };
  await assert.rejects(B.b1DecryptBackup(noEnd, 'pw'),
    e => e.encStructural && B.b1EncErrorKind(null, e) === 'truncated');
  // bounded retry wiring
  assert.equal(B.B1_ENC_MAX_ATTEMPTS, 5);
  assert.match(html, /_pwAttempts>=B1_ENC_MAX_ATTEMPTS/);
  assert.match(html, /if\(_pw===null\)\{ showToast\('أُلغي الاستيراد/);
});

/* ---------- 4) backend mirror names ---------- */
test('backend.mjs mirror: _plain + email + pre-import legacy names', async () => {
  const m = await import('../import-regression/lib/backend.mjs');
  assert.equal(m.isAutoBackupName('rikaz_auto_backup_2027-01-01_120000_plain.json'), true);
  assert.equal(m.isAutoBackupName('rikaz_auto_backup_2027-13-01_120000_plain.json'), false);
  assert.equal(m.isPreImportName('rikaz_before_import_2027-01-01_120000123_plain.json'), true);
  assert.equal(m.isPreImportName('rikaz_before_import_2027-01-01_120000.json'), true);
  assert.equal(m.isEmailBackupName('rikaz_email_backup_2027-01-01_120000_plain.json'), true);
  assert.equal(m.isEmailBackupName('../rikaz_email_backup_2027-01-01_120000.json'), false);
  assert.equal(m.isEmailBackupName('rikaz_email_backup_2027-02-30_120000.json'), false);
});

/* ---------- 5) partials ---------- */
test('cache cap: unknown memory 120k safe, 2GB 60k, heap signal wins smaller', () => {
  const cap = new Function(fnSrc(html, '_bookCacheCap') + ';return _bookCacheCap;')();
  assert.equal(cap(0, 0), 120000, 'WebView2 no deviceMemory: not blind 200k');
  assert.equal(cap(2, 0), 60000, '2GB');
  assert.equal(cap(8, 0), 120000, 'heap unknown caps at 120k');
  assert.equal(cap(8, 4 * 1073741824), 200000);
  assert.equal(cap(0, 1 * 1073741824), 60000, 'small heap wins');
  assert.equal(cap(16, 2 * 1073741824), 120000);
});
test('onlyClient ledger + restricted liveRemain: identical figures', () => {
  const pre = [fnSrc(html, 'isoDate'), fnSrc(html, 'numStrict'), fnSrc(html, 'n2'), fnSrc(html, 'retNet'), fnSrc(html, 'adjNet')].join('\n');
  const C = new Function(pre + seg('/*B25-CORE-START*/', '/*B25-CORE-END*/') +
    ';return{acctClientLedger,acctInvoiceLiveRemain,acctClientBalanceAsOf};')();
  const book = { clients: [{ id: 1, name: 'أ', delegateId: 1 }, { id: 2, name: 'ب', delegateId: 1 }],
    delegates: [{ id: 1, name: 'م' }], products: [], suppliers: [], settings: {},
    invoices: [{ id: 11, num: 1, clientId: 1, delegateId: 1, date: '2026-01-01', net: 1000, paid: 300, items: [{ prodId: 1, qty: 10, price: 100 }] },
      { id: 12, num: 2, clientId: 2, delegateId: 1, date: '2026-01-01', net: 500, paid: 100, items: [{ prodId: 1, qty: 5, price: 100 }] }],
    returns: [{ id: 21, num: 1, clientId: 1, delegateId: 1, date: '2026-01-02', total: 200, cashRefunded: 50, items: [{ prodId: 1, qty: 2, price: 100 }] }],
    collections: [{ id: 31, num: 1, clientId: 1, date: '2026-01-03', amount: 100 }],
    adjustments: [], openings: [{ id: 41, clientId: 1, openingType: 'client', date: '2025-12-31', amount: 50 }],
    purchases: [], purchaseReturns: [], expenses: [], expenseItems: [], financiers: [],
    finTransactions: [], finSettlements: [], supplierPayments: [], commissionPayments: [], custodyMoves: [] };
  const full = C.acctClientLedger(book, {}).rows.find(r => r.clientId === 1);
  const only = C.acctClientLedger(book, { onlyClientId: 1 }).rows;
  assert.equal(only.length, 1);
  assert.deepEqual({ ...only[0] }, { ...full }, 'one-client row identical to full ledger row');
  assert.equal(full.closing, 500);
  assert.equal(C.acctClientBalanceAsOf(book, 1, null), 500);
  const liveFull = C.acctInvoiceLiveRemain(book, '2026-01-10');
  const liveOnly = C.acctInvoiceLiveRemain(book, '2026-01-10', [1]);
  assert.deepEqual(liveOnly.get('11'), liveFull.get('11'));
  assert.equal(liveOnly.has('12'), false, 'other client not judged');
});
test('exception gate: every سالب variant hard; pending marker; legacy secrets', () => {
  for (const m of ['السعر لا يكون سالبًا', 'التكلفة لا تكون سالبة', 'مبلغ سالب غير مسموح',
    'القيمة يجب أن تكون غير سالب', 'قيمة سالبة في البند', 'كمية سالبة']) {
    const g = B.b1ExceptionGate([m], [m], true);
    assert.equal(g.hard.length, 1, m); assert.equal(g.accepted.length, 0, m);
  }
  assert.equal(B.b1PendingMarkerClearOnError('جلسة التجهيز فارغة — لا شيء يُطبَّق'), true);
  assert.equal(B.b1PendingMarkerClearOnError('انتهت الفترة التجريبية أو الترخيص'), true);
  assert.equal(B.b1PendingMarkerClearOnError('disk I/O error'), false, 'ambiguous keeps marker');
  assert.match(html, /تعذّر وضع علامة الاستيراد المعلّق/, 'set failure named, not silent');
  // legacy encrypted secrets never plant; complete encrypted does
  assert.equal(B.b1ApplySecretsGate(10, true, true, false), false);
  assert.equal(B.b1ApplySecretsGate(11, false, true, false), false);
  assert.equal(B.b1ApplySecretsGate(7, true, true, true), false);
  assert.equal(B.b1ApplySecretsGate(13, false, true, false), true);
  assert.equal(B.b1ApplySecretsGate(13, true, false, false), true);
  assert.equal(B.b1ApplySecretsGate(13, false, false, false), false);
});
test('rust: heavy commands async spawn_blocking; skip_count capped search', () => {
  for (const c of ['kv_atomic_commit', 'kv_get_all', 'kv_dashboard', 'kv_doc_page',
    'kv_stock_events', 'kv_atomic', 'kv_atomic_add', 'kv_balance_totals', 'kv_raw_rows',
    'backup_read', 'backup_write', 'backup_list', 'backup_delete', 'backup_read_chunk',
    'stream_write_chunk']) {
    assert.match(rust, new RegExp('async fn ' + c + '\\('), c + ' async');
    assert.doesNotMatch(rust, new RegExp('\\nfn ' + c + '\\(state'), c + ' not sync');
  }
  assert.match(rust, /struct DbState\(std::sync::Arc<Mutex<Connection>>\)/);
  assert.match(rust, /skip_count: bool/);
  assert.match(rust, /capped_page\.total, -1/);
  assert.match(html, /skipCount:true/);
});
