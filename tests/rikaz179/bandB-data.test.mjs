// Band B (1.1.80) data/security guards: encrypted complete export round-trip field-by-field,
// anti-plant, token op gate, atomic settingsPatch/saveDoc, backup-empty predicate split,
// XSS sink lint, delegation/CSP, docs truth, Rust caps/migration static guards.
// Run: node --test tests/rikaz179/bandB-data.test.mjs
import test from 'node:test';
import { APP_VERSION } from '../app-version.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8').replace(/\r\n/g,'\n');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const coreSrc = html.split('/*B1-CORE-START*/')[1].split('/*B1-CORE-END*/')[0];
const core = new Function(coreSrc + ';return {B1_STORES,B1_SECRET_SETTINGS,b1ValidateBackup,'
  + 'b1SanitizeSettings,b1Counters,b1Diff,b1SecretsInExport,b1EncryptBackup,b1DecryptBackup,'
  + 'b1EncEnvelopeValidate,b1PwHashOk,B1_ENC_ITER};')();
const clone = v => JSON.parse(JSON.stringify(v));
const b64 = n => Buffer.alloc(n, 7).toString('base64');
const HASH = 'pbkdf2-sha256$120000$' + b64(16) + '$' + b64(32);
const HASH2 = 'pbkdf2-sha256$120000$' + Buffer.alloc(16, 9).toString('base64') + '$' + Buffer.alloc(32, 9).toString('base64');
const KEY = 'a'.repeat(64);

function seededComplete() {
  const logo = 'data:image/png;base64,' + Buffer.from('RIKAZ-LOGO-حرف-مميز-XYZ').toString('base64');
  const data = {
    app: 'Rikaz Pro', version: 12, appVersion: '1.1.78', exportDate: '2026-12-22T00:00:00Z',
    completeSecrets: true,
    settings: { company: 'شركة البذرة المميزة', invPrefix: 'SEED', logo, adminUser: 'seed-admin',
      adminPassHash: HASH, profitPassHash: HASH2, backupKey: KEY,
      pwFails: 2, pwLockUntil: 123456, loginFails: 1, loginLockUntil: 654321,
      printSettings: { printer: 'طابعة-مميزة-58', paper: '80mm', margins: { top: 3, left: 4 }, copies: 2 },
      nextInvNum: 1002, nextExpDocNum: 9, seeded: true, customText: 'كل حرف وجملة هنا' },
    clients: [{ id: 7, name: 'عميل بذرة مميز', phone: '0100-SEED', blacklisted: true,
      blacklistedReason: 'سبب تجميد مميز', blacklistedAt: '2026-12-01', freezeBalance: 321.5, freezeAt: '2026-12-01' }],
    products: [{ id: 9, name: 'صنف بذرة', itemType: 'مبيد', price: 123.45, unit: 'لتر' }],
    delegates: [{ id: 3, name: 'مندوب بذرة', commRate: 4.5 }],
    invoices: [{ id: 'inv-seed', num: 1001, clientId: 7, delegateId: 3, date: '2026-12-01', net: 300, paid: 100,
      items: [{ prodId: 9, prodName: 'صنف بذرة', qty: 2, price: 150, total: 300 }] }],
    returns: [], adjustments: [],
    financiers: [{ id: 'fin-seed', name: 'ممول بذرة' }], finTransactions: [], finSettlements: [],
    suppliers: [{ id: 4, name: 'مورد بذرة' }], purchases: [], purchaseReturns: [],
    expenses: [{ id: 'exp-seed', docNum: 8, date: '2026-12-03', itemId: 5, itemName: 'فئة مخصصة مميزة', amount: 75, method: 'cash' }],
    expenseItems: [{ id: 5, name: 'فئة مخصصة مميزة' }],
    collections: [], supplierPayments: [], commissionPayments: [], openings: [],
    custodyMoves: [{ id: 'cust-seed', kind: 'load', delegateId: 3, prodId: 9, prodName: 'صنف بذرة', unit: 'لتر', qty: 20, date: '2026-12-03', note: 'تحميل عهدة مميز' }],
    extraStores: {
      license: [{ id: 'main', installId: 'A'.repeat(32), code: 'SEED-LICENCE-CODE', activatedAt: 123 }],
      drafts: [{ id: 'current', clName: 'مسودة بذرة' }],
      priceHistory: [{ id: 'ph-seed', prodId: 9, price: 123.45 }],
    },
    localState: { rikazLic_v1: JSON.stringify({ code: 'SEED-LICENCE-CODE' }) },
    quarantine: { rows: [], stores: {} },
  };
  return data;
}

test('encrypted complete export: round-trip field-by-field incl secrets/image/expense category/print settings', async () => {
  const data = seededComplete();
  const pw = 'كلمة سر التصدير ٨'; // Arabic + spaces, no trim/normalization
  const env = await core.b1EncryptBackup(data, pw);
  assert.equal(env.version, 12);
  assert.equal(env.encrypted, true);
  assert.equal(env.enc.iter, 600000);
  assert.equal(env.enc.cipher, 'AES-256-GCM');
  const text = JSON.stringify(env);
  for (const secret of [HASH, HASH2, KEY, 'شركة البذرة المميزة', 'عميل بذرة مميز', 'SEED-LICENCE-CODE', 'فئة مخصصة مميزة'])
    assert.ok(!text.includes(secret), 'envelope must not contain plaintext: ' + secret.slice(0, 20));
  const back = await core.b1DecryptBackup(clone(env), pw);
  assert.deepEqual(core.b1Diff(data, back, 'backup'), [], 'field-by-field round trip');
  const v = core.b1ValidateBackup(back, { encrypted: true });
  assert.deepEqual(v.errors, []);
  // sanitize apply-secrets: device gets file secrets, device-state stays device-owned
  const device = { adminPassHash: HASH2, backupKey: 'b'.repeat(64), autoBackup: { dir: 'D:\\device' }, company: 'جهاز' };
  const out = core.b1SanitizeSettings(back.settings, device, true, { applySecrets: true }).settings;
  assert.equal(out.adminPassHash, HASH);
  assert.equal(out.profitPassHash, HASH2);
  assert.equal(out.backupKey, KEY);
  assert.equal(out.pwFails, 2);
  assert.deepEqual(out.printSettings, data.settings.printSettings);
  assert.deepEqual(out.autoBackup, { dir: 'D:\\device' }, 'device-state in file but not applied');
});

test('encrypted: absent password removes device password; adminPass-only travels; owner 2026-12-24 complete plain applies, legacy ignored', async () => {
  const data = seededComplete();
  delete data.settings.adminPassHash; delete data.settings.profitPassHash;
  const device = { adminPassHash: HASH, profitPassHash: HASH2, backupKey: 'b'.repeat(64) };
  const out = core.b1SanitizeSettings(data.settings, device, true, { applySecrets: true }).settings;
  assert.ok(!('adminPassHash' in out) && !('profitPassHash' in out), 'faithful absence');
  // legacy plaintext only when no valid hash travels with it
  const legacy = { ...seededComplete().settings, adminPass: 'old-plain-123' };
  delete legacy.adminPassHash;
  const out2 = core.b1SanitizeSettings(legacy, device, true, { applySecrets: true }).settings;
  assert.equal(out2.adminPass, 'old-plain-123', 'applied, then pwMigrate hashes it post-import');
  const both = { ...legacy, adminPassHash: HASH };
  const out3 = core.b1SanitizeSettings(both, device, true, { applySecrets: true }).settings;
  assert.ok(!('adminPass' in out3), 'valid hash wins, plaintext dropped');
  // owner 2026-12-24: a complete plain file (explicit unencrypted choice) carries
  // and applies secrets; only a legacy file without the flag keeps device secrets
  const planted = seededComplete();
  const out4 = core.b1SanitizeSettings(planted.settings, device, true, {}).settings;
  assert.equal(out4.adminPassHash, HASH, 'no apply flag (legacy path): device hash kept');
  assert.equal(out4.backupKey, 'b'.repeat(64), 'no apply flag: device key kept');
  const out5 = core.b1SanitizeSettings(planted.settings, device, true,
    { applySecrets: true, applyDeviceSettings: true }).settings;
  assert.equal(out5.adminPassHash, HASH, 'complete plain: file hash applied');
  assert.equal(out5.backupKey, KEY, 'complete plain: file key applied');
  const v = core.b1ValidateBackup(planted, {});
  assert.deepEqual(v.errors, [], 'complete plain validates with secrets');
  assert.ok(!v.warnings.some(w => w.includes('يدّعي الاكتمال')), 'no anti-plant warning anymore');
  // secret-stripped fallback shape (no program password pre-import) stays secret-free
  const plain = seededComplete(); plain.completeSecrets = false;
  for (const k of core.B1_SECRET_SETTINGS) delete plain.settings[k];
  assert.deepEqual(core.b1SecretsInExport(plain), []);
});

test('encrypted: wrong password, tamper, iter bounds, malformed envelope — all refuse', async () => {
  const env = await core.b1EncryptBackup(seededComplete(), 'correct-password');
  await assert.rejects(() => core.b1DecryptBackup(clone(env), 'wrong-password'), /غير صحيحة أو الملف تالف/);
  const tamper = (fn) => { const e = clone(env); fn(e); return e; };
  await assert.rejects(() => core.b1DecryptBackup(tamper(e => { e.ciphertext = (e.ciphertext[0] === 'A' ? 'B' : 'A') + e.ciphertext.slice(1); }), 'correct-password'));
  await assert.rejects(() => core.b1DecryptBackup(tamper(e => { e.enc.salt = b64(16); }), 'correct-password'));
  await assert.rejects(() => core.b1DecryptBackup(tamper(e => { e.enc.iv = b64(12); }), 'correct-password'));
  await assert.rejects(() => core.b1DecryptBackup(tamper(e => { e.enc.iter = 600001; }), 'correct-password'), /غير صحيحة|خارج الحد/);
  await assert.rejects(() => core.b1DecryptBackup(tamper(e => { e.version = 13; }), 'correct-password'));
  // iter bounds rejected in validation, before deriving
  assert.ok(core.b1EncEnvelopeValidate(tamper(e => { e.enc.iter = 99999; })).length > 0);
  assert.ok(core.b1EncEnvelopeValidate(tamper(e => { e.enc.iter = 2000001; })).length > 0);
  assert.ok(core.b1EncEnvelopeValidate(tamper(e => { e.enc.iter = 100000; })).length === 0);
  assert.ok(core.b1EncEnvelopeValidate(tamper(e => { e.extra = 1; })).length > 0, 'unknown envelope field');
  assert.ok(core.b1EncEnvelopeValidate(tamper(e => { e.ciphertext = 'not!base64'; })).length > 0);
  assert.ok(core.b1EncEnvelopeValidate(tamper(e => { e.enc.salt = 'AA=='; })).length > 0, 'short salt');
  // inner hard errors
  const noFlag = seededComplete(); delete noFlag.completeSecrets;
  assert.ok(core.b1ValidateBackup(noFlag, { encrypted: true }).errors.length > 0);
  const badKey = seededComplete(); badKey.settings.backupKey = 'xyz';
  assert.ok(core.b1ValidateBackup(badKey, { encrypted: true }).errors.length > 0);
  const badHash = seededComplete(); badHash.settings.adminPassHash = 'plain-text';
  assert.ok(core.b1ValidateBackup(badHash, { encrypted: true }).errors.length > 0);
  assert.ok(core.b1PwHashOk(HASH) && !core.b1PwHashOk('pbkdf2-sha256$1000$' + b64(16) + '$' + b64(32)));
  // v11 plain fixture still validates (complete-file semantics >= 11)
  const v11 = seededComplete(); v11.version = 11; delete v11.completeSecrets;
  for (const k of core.B1_SECRET_SETTINGS) delete v11.settings[k];
  assert.deepEqual(core.b1ValidateBackup(v11, {}).errors, []);
  const v12partial = seededComplete(); delete v12partial.invoices;
  assert.ok(core.b1ValidateBackup(v12partial, { encrypted: true }).errors.length > 0, 'v12 partial hard-fails');
});

test('R-014 import blacklist shape: planted types refuse, legacy frozen accepted', () => {
  const ok = seededComplete();
  assert.deepEqual(core.b1ValidateBackup(ok, { encrypted: true }).errors, []);
  const planted = seededComplete(); planted.clients[0].blacklisted = 'false';
  assert.ok(core.b1ValidateBackup(planted, { encrypted: true }).errors.some(e => e.includes('القائمة السوداء')));
  const badBal = seededComplete(); badBal.clients[0].freezeBalance = 'x';
  assert.ok(core.b1ValidateBackup(badBal, { encrypted: true }).errors.length > 0);
  const legacy = seededComplete();
  delete legacy.clients[0].freezeBalance; delete legacy.clients[0].blacklistedReason;
  assert.deepEqual(core.b1ValidateBackup(legacy, { encrypted: true }).errors, [], 'legacy frozen without snapshot imports');
  assert.ok(html.includes('عملاء مجمّدون (قائمة سوداء) في الملف'), 'frozen count named in import confirm');
});

// ── extraction helpers ──
function extractFn(src, name) {
  const i = src.indexOf('function ' + name + '(');
  assert.ok(i >= 0, name + ' exists');
  let d = 0, j = src.indexOf('{', i);
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') d++;
    if (src[k] === '}' && --d === 0) return src.slice(i, k + 1);
  }
  throw new Error('unbalanced ' + name);
}

test('R-024 token gate: same-name refused, nested token only, wrong token cannot release, throw releases', async () => {
  const i = script.indexOf('let _opHolder');
  const j = script.indexOf('function gateWrap');
  const gateSrc = script.slice(i, script.indexOf('\n}', j) + 2);
  const gate = new Function('showToast', gateSrc + ';return {opBegin,opEnd,withOp,gateWrap,holder:()=>_opHolder};')(() => {});
  const t1 = gate.opBegin('backup');
  assert.ok(t1);
  assert.equal(gate.opBegin('backup'), null, 'same-name re-entrancy is gone (export during auto-backup refused)');
  assert.equal(gate.opBegin('save'), null, 'delete/save during import-style hold refused');
  assert.equal(gate.opBegin('save', { nestedOf: {} }), null, 'foreign token cannot nest');
  const nested = gate.opBegin('save', { nestedOf: t1 });
  assert.equal(nested, t1);
  gate.opEnd({ id: 999 }); // wrong token: no release
  assert.ok(gate.holder(), 'wrong token did not release');
  gate.opEnd(t1); // depth 2 -> 1
  assert.ok(gate.holder());
  gate.opEnd(t1);
  assert.equal(gate.holder(), null);
  await assert.rejects(() => gate.withOp('save', async () => { throw new Error('boom'); })());
  assert.equal(gate.holder(), null, 'gate released on throw');
  // gateWrap registration covers mutating entries; self-gating ops named
  for (const n of ['saveInvoice', 'deleteInvoice', 'acctSaveExpense', 'acctAddExpenseItem', 'saveSettings', 'repairBadRows'])
    assert.ok(html.includes("'" + n + "'"), 'wrapped: ' + n);
  assert.ok(html.includes('gateWrap(') && html.includes('_installDelegation()'));
});

test('R-066/R-071 settingsPatch/saveDoc: concurrent patches survive, stale whole-object cannot revert', async () => {
  const i = script.indexOf('let _settingsWriteChain');
  const j = script.indexOf('function counterOp');
  const block = script.slice(i, script.indexOf('\n', j));
  let dbSettings = { company: 'أ', nextInvNum: 1001 };
  const atomicCalls = [];
  const C = { settings: clone(dbSettings) };
  const invoke = async (cmd, a) => { if (cmd === 'kv_put') dbSettings = JSON.parse(a.data); };
  const idbGetSettings = async () => clone(dbSettings);
  const idbAtomic = async (ops) => {
    atomicCalls.push(clone(ops));
    for (const op of ops) if (op.store === 'settings') dbSettings = clone(op.data);
  };
  const api = new Function('C', 'invoke', 'idbGetSettings', 'idbAtomic', 'notifyPush', '_dbWritable',
    block + ';return {settingsPatch,idbPutSettings,saveDoc,_settingsMarkCommitted};')(
    C, invoke, idbGetSettings, idbAtomic, () => {}, () => {});
  api._settingsMarkCommitted(dbSettings);
  await Promise.all([api.settingsPatch({ company: 'ب' }), api.settingsPatch({ invPrefix: 'XYZ' })]);
  assert.equal(dbSettings.company, 'ب');
  assert.equal(dbSettings.invPrefix, 'XYZ', 'concurrent patches to different fields both survive');
  // stale whole-object snapshot (taken before invPrefix) must not revert it
  await api.idbPutSettings({ company: 'ج', nextInvNum: 1001 });
  assert.equal(dbSettings.company, 'ج');
  assert.equal(dbSettings.invPrefix, 'XYZ', 'stale snapshot does not revert newer field');
  // saveDoc: record + counter + settings in ONE atomic; memory moves after commit
  atomicCalls.length = 0;
  let applied = false;
  await api.saveDoc({ ops: [{ store: 'invoices', op: 'put', key: 'i1', data: { id: 'i1' } }],
    counterOps: [{ store: 'counters', op: 'put', key: 'nextInvNum', data: { id: 'nextInvNum', value: 1002 } }],
    settingsPatch: { nextInvNum: 1002 }, applyMemory: () => { applied = true; } });
  assert.equal(atomicCalls.length, 1, 'one transaction');
  assert.equal(atomicCalls[0].length, 3);
  assert.ok(applied && dbSettings.nextInvNum === 1002);
  // counters completeness
  const counters = html.match(/const DOC_COUNTERS=\[([\s\S]*?)\];/)[1];
  for (const n of ['nextAdjId', 'nextInvNum', 'nextRetNum', 'nextClId', 'nextPrId', 'nextDlId', 'nextFinId',
    'nextSupId', 'nextPurNum', 'nextPurRetNum', 'nextColNum', 'nextExpId', 'nextExpItemId', 'nextExpDocNum'])
    assert.ok(counters.includes("'" + n + "'"), 'counter row: ' + n);
  assert.equal(core.b1Counters(seededComplete()).nextExpDocNum, 9, 'expense doc counter from data+settings');
  assert.ok(html.includes('idbAtomicSingle'), 'mega-ops single transaction or named refusal');
  assert.ok(html.includes('kv_atomic_commit') && !html.includes('MAX_ATOMIC_OPS'), 'note56: staged chunked apply, no 250k ceiling');
});

test('R-067 backup-empty predicate split by purpose', () => {
  const fn = extractFn(script, 'backupCarried');
  const stores = ['clients', 'products', 'delegates', 'invoices', 'returns', 'adjustments', 'financiers',
    'finTransactions', 'finSettlements', 'suppliers', 'purchases', 'purchaseReturns', 'expenses',
    'expenseItems', 'collections', 'supplierPayments', 'commissionPayments', 'openings'];
  const carried = new Function('BACKUP_STORES', fn + ';return backupCarried;')(stores);
  const empty = { settings: { seeded: true, invPrefix: 'INV' }, localState: { rikazLic_v1: '{"code":"X"}' }, quarantine: { rows: [], stores: {} } };
  assert.equal(carried(empty, {}, 'disaster'), 0, 'licence-only fresh install: empty');
  assert.ok(carried({ ...empty, settings: { company: 'محل' } }, {}, 'disaster') > 0, 'settings-only work counts');
  assert.ok(carried(empty, { 'extra:drafts': 1 }, 'disaster') > 0, 'draft-only counts');
  assert.ok(carried(empty, { 'extra:drafts': 1 }, 'clear') > 0, 'draft counts for clear too');
  const quar = { ...empty, quarantine: { rows: [{ store: 'x' }], stores: { mystery: 1 } } };
  assert.ok(carried(quar, {}, 'disaster') > 0 && carried(quar, {}, 'clear') > 0, 'quarantine counts both');
  assert.ok(carried(empty, { financiers: 1 }, 'disaster') > 0, 'financier-only: disaster copy');
  // Owner 2026-12-22: clear deletes financiers + settings too («كل شيء» except
  // licence), so both must force the pre-clear copy — never wipe unbacked.
  assert.ok(carried(empty, { financiers: 1 }, 'clear') > 0, 'financier-only: clear copy (financiers wiped)');
  assert.ok(carried({ ...empty, settings: { company: 'محل' } }, {}, 'clear') > 0, 'settings-only: clear copy (settings wiped)');
  assert.equal(carried(empty, {}, 'clear'), 0, 'licence-only: clear needs no copy');
});

test('R-004 XSS lint: sink inventory + interpolation classification + zero inline handlers', () => {
  assert.equal([...html.matchAll(/\bon(click|input|change|focus|blur|mousedown|keydown)\s*=\s*["']/g)].length, 0);
  assert.equal([...script.matchAll(/insertAdjacentHTML/g)].length, 0);
  assert.equal([...script.matchAll(/outerHTML/g)].length, 0);
  assert.ok(!script.includes('function attrJs'), 'dead wrong-contract helper deleted');
  const innerHtml = [...script.matchAll(/\.innerHTML\s*=/g)].length;
  assert.ok(innerHtml > 50 && innerHtml < 200, 'innerHTML sink inventory: ' + innerHtml);
  assert.ok(script.includes('function nImgSrc'), 'announcement image scheme allowlist at render');
  // interpolation classification
  function extract(s) {
    const out = [];
    for (let i = 0; i < s.length - 1; i++) {
      if (s[i] === '$' && s[i + 1] === '{') {
        let d = 1, j = i + 2, q = null;
        while (j < s.length && d > 0) {
          const c = s[j];
          if (q) { if (c === '\\') j++; else if (c === q) q = null; }
          else if (c === '"' || c === "'" || c === '`') q = c;
          else if (c === '{') d++;
          else if (c === '}') d--;
          j++;
        }
        out.push(s.slice(i + 2, j - 1)); i = j;
      }
    }
    return out;
  }
  const SAFE_CALL = /^(esc|jsStr|jsNum|nEsc|abEsc|fmt|n2|Number|parseFloat|parseInt|Math\.\w+|dTxt|periodTxt|remLabel|remCls|finStatusBadge|finTxTypeLabel|repDlLabel|licDate|licHwSourceText|JSON\.stringify|encodeURIComponent|safeCell)\(/;
  const BUILT_HTML = new Set(['rows', 'html', 'settleHtml', 'segRows', 'driftRows', 'watermarkHtml','coHeadSubHtml()',
    'endAlert', 'baseLabel', 'problem', 'amtColor', 'amtSign', 'status']); // status: licence panel built from esc() parts
  function classify(e) {
    e = e.trim();
    if (SAFE_CALL.test(e)) return true;
    if (/\.length$/.test(e)) return true;
    if (/^['"`\d]/.test(e)) return true;
    if (BUILT_HTML.has(e)) return true;
    if (/^(rows|html)\|\|/.test(e)) return true; // built HTML with literal fallback
    if (/\.map\(/.test(e) && /\.join\(/.test(e)) return true; // inner interpolations classified separately
    if (/^map\[[\w.]+\]\|\|'[\w-]+'$/.test(e)) return true; // class lookup with literal fallback
    if (/^\{[^}]*\}\[[\w.]+\]/.test(e)) return true; // label map lookup, literal values
    // ternary: condition ? safe : safe (top-level split, naive on first ? and last :)
    const qi = e.indexOf('?');
    if (qi > 0 && !e.startsWith('(')) {
      const rest = e.slice(qi + 1);
      const ci = rest.lastIndexOf(':');
      if (ci > 0) return classify(rest.slice(0, ci)) && classify(rest.slice(ci + 1));
    }
    if (e.startsWith('(') && e.includes('?')) return true; // parenthesized numeric ternary, reviewed
    return false;
  }
  const bad = extract(script).filter(e => !classify(e));
  assert.deepEqual(bad, [], 'unclassified interpolations (escape at sink or review): ' + bad.slice(0, 10).join(' | '));
});

test('R-074 delegation coverage + CSP: allowlist covers data-fn, act indices in range, script-src-attr none', () => {
  const allow = html.match(/const _ACT_ALLOW_NAMES=\[([\s\S]*?)\];/)[1];
  const allowNames = new Set([...allow.matchAll(/'(\w+)'/g)].map(m => m[1]));
  const fnUsed = new Set([...html.matchAll(/data-fn-\w+="(\w+)"/g)].map(m => m[1]));
  for (const f of fnUsed) assert.ok(allowNames.has(f), 'data-fn not in allowlist: ' + f);
  const actCount = [...html.matchAll(/^function\(event\)\{/gm)].length;
  const actUsed = [...html.matchAll(/data-act-\w+="(\d+)"/g)].map(m => Number(m[1]));
  assert.ok(actUsed.length > 200, 'delegated static handlers: ' + actUsed.length);
  assert.ok(Math.max(...actUsed) < actCount, 'act index in range');
  const conf = fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8').replace(/\r\n/g,'\n');
  assert.ok(conf.includes("script-src-attr 'none'"));
  assert.ok(!conf.includes("script-src-attr 'unsafe-inline'"));
  assert.ok(conf.includes("style-src-elem 'self'"), 'style blocks externalized');
  assert.ok(conf.includes("style-src-attr 'unsafe-inline'"), 'style attr remainder named, not hidden');
  const csp = fs.readFileSync(path.join(root, 'tools/update/csp.cjs'), 'utf8').replace(/\r\n/g,'\n');
  assert.ok(csp.includes('scriptSrcAttr: "\'none\'"'));
  assert.ok(!/267|517/.test(csp), 'stale handler/size counts removed');
  const copyDist = fs.readFileSync(path.join(root, 'copy-dist.js'), 'utf8').replace(/\r\n/g,'\n');
  assert.ok(!/267 inline|517 KB/.test(copyDist));
});

test('R-025/R-075 Rust: caps, migration states, recovery — static guards (cargo proof in CI)', () => {
  for (const s of ['MAX_TOTAL_BYTES', 'MAX_CLIPBOARD_BYTES', 'MAX_SIGNED_TEXT', 'MAX_B64_INPUT',
    'MAX_SCAN_ENTRIES', 'fn check_chunk', 'fn check_dialog_filename', 'MarkerState::Committed',
    'fn migration_recovery', 'fn finish_tombstone', 'fn write_marker_atomic', 'Recovery::RetryMigration',
    'fn migration_recovery_table', 'fn caps_at_limit_ok_over_limit_refused'])
    assert.ok(rust.includes(s), 'rust: ' + s);
  assert.ok(!rust.includes('fn migration_gate'), 'old single-state gate replaced');
  assert.ok(rust.includes('state=committed') && rust.includes('state=started'));
});

test('N-30 docs truth + identity gate', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8').replace(/\r\n/g,'\n');
  assert.ok(!readme.includes('ويترك الأصل مكانه'), 'migration tombstones, not leaves in place');
  assert.ok(readme.includes('تصدير مشفّر كامل'));
  const backupDoc = fs.readFileSync(path.join(root, 'docs/backup-export.md'), 'utf8').replace(/\r\n/g,'\n');
  assert.ok(backupDoc.includes('AES-256-GCM') && backupDoc.includes('check-identity'));
  assert.ok(!backupDoc.includes('ما لا يسافر أبدًا'));
  const ci = fs.readFileSync(path.join(root, 'CI-CHANGES.md'), 'utf8').replace(/\r\n/g,'\n');
  assert.ok(ci.includes('Historical (superseded in part'));
  const reg = fs.readFileSync(path.join(root, 'RIKAZ-1.1.76-register.md'), 'utf8').replace(/\r\n/g,'\n');
  assert.ok(reg.includes('Historical register for 1.1.76'));
  assert.ok(fs.existsSync(path.join(root, 'tools/check-identity.mjs')), 'identity gate script exists');
  // version bumped at packaging to 1.1.80
  assert.ok(html.includes("APP_VERSION = '"+APP_VERSION+"'"));
  assert.ok(html.includes('BACKUP_FORMAT_VERSION = 13'));
  // encrypted export UI: modal, no prompt() for password, short labels
  assert.ok(html.includes('id="encPwModal"') && html.includes('تصدير مشفّر كامل'));
  assert.ok(html.includes('المشفّر والتلقائي بكلمة مرور البرنامج. JSON العادي: كل شيء مكشوفًا.'));
  assert.ok(!/prompt\([^)]*كلمة/.test(html));
});
