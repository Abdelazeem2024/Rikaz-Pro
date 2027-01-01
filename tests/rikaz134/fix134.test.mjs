// Rikaz 1.3.4 — owner decisions 2026-12-24:
// (1) program password = encrypted-export + auto-backup password (no separate prompt)
// (2) auto backup = encrypted, literally everything
// (3) plain JSON = literally everything incl. secrets, explicit warned choice
// (4) assistant pack download stops alone / resume stops: HF Xet-bridge redirect
//     host was missing from CSP; plus auto-retry/resume + stall watchdog.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');
const coreSrc = html.split('/*B1-CORE-START*/')[1].split('/*B1-CORE-END*/')[0];
const core = new Function(coreSrc + ';return {B1_STORES,B1_EXTRA_STORES,B1_SECRET_SETTINGS,'
  + 'b1ValidateBackup,b1SanitizeSettings,b1SecretsInExport,b1EncryptBackup,b1DecryptBackup,'
  + 'b1EncryptBackupProgram,b1DecryptBackupProgram,b1DecryptBackupProgramHash,b1PwRecordParts,'
  + 'b1EncEnvelopeValidate,b1Diff};')();
const b8 = new Function(html.split('/*B8-CORE-START*/')[1].split('/*B8-CORE-END*/')[0]
  + ';return {asstPackRetryDelay};')();
const clone = v => JSON.parse(JSON.stringify(v));

// a real admin hash record exactly as pwHash writes it
function hashRecord(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.pbkdf2Sync(password, salt, 120000, 32, 'sha256');
  return 'pbkdf2-sha256$120000$' + salt.toString('base64') + '$' + hash.toString('base64');
}
const HASH = hashRecord('program-pass-134');
const PROFIT = hashRecord('profit-pass-134');
function completeData() {
  const data = {
    app: 'Rikaz Pro', version: 13, appVersion: '1.3.4', exportDate: '2026-12-24T00:00:00Z',
    completeSecrets: true,
    settings: { company: 'شركة 134', logo: 'data:image/png;base64,' + Buffer.from('LOGO134').toString('base64'),
      adminUser: 'admin', adminPassHash: HASH, profitPassHash: PROFIT, backupKey: 'a'.repeat(64),
      pwFails: 1, loginFails: 2, autoBackup: { enabled: true, dir: 'D:\\backups134', lastDate: '2026-12-24' },
      updateSkipVersion: '1.3.0', printSettings: { paper: '80mm' }, nextInvNum: 1002, seeded: true },
    clients: [{ id: 1, name: 'عميل 134' }], products: [], delegates: [], invoices: [], returns: [],
    adjustments: [], financiers: [], finTransactions: [], finSettlements: [], suppliers: [],
    purchases: [], purchaseReturns: [], expenses: [], expenseItems: [], collections: [],
    supplierPayments: [], commissionPayments: [], openings: [], custodyMoves: [], reminders: [{ id: 'rem-134', text: 'تذكير 134', at: 1798761600000, done: false, firedAt: null, createdAt: 1798675200000 }],
    extraStores: {
      license: [{ id: 'main', installId: 'A'.repeat(32), code: 'LIC-134' }],
      drafts: [{ id: 'current', clName: 'مسودة 134' }], priceHistory: [],
      counters: [{ id: 'nextInvNum', value: 1002 }],
      revocations: [{ id: 'main', entries: [{ codeSha256: 'b'.repeat(64) }] }], trashInvoices: [{ id: 'inv-trash-1', deletedAt: '2026-12-30T00:00:00.000Z', invoice: { id: 'inv-trash-1', num: 999, clientId: 7, date: '2026-12-29', net: 10, paid: 0, items: [{ prodId: 9, qty: 1, price: 10, total: 10 }] } }] },
    localState: { rikazLic_v1: '{"code":"LIC-134"}', rikazNotify_v1: '[]',
      rosettaHCLog_v3: '[]', rosettaDraft: '{}', anyFutureKey: 'plain-text-value' },
    quarantine: { rows: [], stores: {} },
  };
  data.counts = {};
  for (const st of core.B1_STORES) data.counts[st] = data[st].length;
  for (const st of core.B1_EXTRA_STORES) data.counts['extra:' + st] = data.extraStores[st].length;
  return data;
}

test('program password: encrypted export/auto round-trip incl. secrets, typed password opens on any device', async () => {
  const data = completeData();
  const env = await core.b1EncryptBackupProgram(data, HASH);
  assert.equal(env.encrypted, true);
  assert.ok(env.enc.pwSalt && env.enc.pwIter === 120000, 'public hash-record params in envelope');
  assert.deepEqual(core.b1EncEnvelopeValidate(env), []);
  const text = JSON.stringify(env);
  for (const secret of [HASH, PROFIT, 'a'.repeat(64), 'LIC-134', 'شركة 134'])
    assert.ok(!text.includes(secret), 'no plaintext in envelope');
  // typed program password (another device: no hash record known) opens it
  const back = await core.b1DecryptBackupProgram(clone(env), 'program-pass-134');
  assert.deepEqual(core.b1Diff(data, back, 'backup'), [], 'field-by-field incl. secrets/license/logo/local keys');
  assert.deepEqual(core.b1ValidateBackup(back, { encrypted: true }).errors, []);
  // same device silent open via its own hash record (auto-backup restore)
  const back2 = await core.b1DecryptBackupProgramHash(clone(env), HASH);
  assert.deepEqual(core.b1Diff(data, back2, 'backup'), []);
  // wrong password refuses, both paths
  await assert.rejects(() => core.b1DecryptBackupProgram(clone(env), 'wrong-pass'), /غير صحيحة أو الملف تالف/);
  await assert.rejects(() => core.b1DecryptBackupProgramHash(clone(env), hashRecord('other-pass')), /غير صحيحة أو الملف تالف/);
  // no program password set: refuse, never invent one
  await assert.rejects(() => core.b1EncryptBackupProgram(data, ''), /لا توجد كلمة مرور للبرنامج/);
  await assert.rejects(() => core.b1EncryptBackupProgram(data, 'pbkdf2-sha256$1000$AA$AA'), /لا توجد كلمة مرور للبرنامج/);
  assert.equal(core.b1PwRecordParts(''), null);
  // tampered pw params break decryption (AAD) and out-of-bounds params refuse pre-derive
  const tamper = clone(env); tamper.enc.pwIter = 120001;
  await assert.rejects(() => core.b1DecryptBackupProgram(tamper, 'program-pass-134'));
  const oob = clone(env); oob.enc.pwIter = 1000;
  assert.ok(core.b1EncEnvelopeValidate(oob).length > 0);
  const half = clone(env); delete half.enc.pwSalt;
  assert.ok(core.b1EncEnvelopeValidate(half).length > 0, 'pwSalt without pwIter refused');
});

test('legacy separate-password encrypted file still opens with its own password', async () => {
  const env = await core.b1EncryptBackup(completeData(), 'old-export-pass');
  assert.equal(env.enc.pwSalt, undefined);
  const back = await core.b1DecryptBackupProgram(clone(env), 'old-export-pass');
  assert.equal(back.settings.adminPassHash, HASH);
  await assert.rejects(() => core.b1DecryptBackupProgram(clone(env), 'program-pass-134'));
});

test('plain JSON complete: secrets/license/settings/local keys travel, validate, and apply', () => {
  const data = completeData();
  const text = JSON.stringify(data);
  for (const secret of [HASH, PROFIT, 'a'.repeat(64), 'LIC-134', 'anyFutureKey'])
    assert.ok(text.includes(secret), 'plain complete carries ' + secret.slice(0, 16));
  assert.ok(core.b1SecretsInExport(data).length >= 4);
  assert.deepEqual(core.b1ValidateBackup(clone(data)).errors, [],
    'complete plain validates (incl. counters/revocations/any local key)');
  const device = { adminPassHash: 'device', backupKey: 'f'.repeat(64),
    autoBackup: { dir: 'D:\\device' }, updateSkipVersion: '9.9.9' };
  const out = core.b1SanitizeSettings(data.settings, device, true,
    { applySecrets: true, applyDeviceSettings: true }).settings;
  assert.equal(out.adminPassHash, HASH);
  assert.equal(out.profitPassHash, PROFIT);
  assert.equal(out.backupKey, 'a'.repeat(64));
  assert.deepEqual(out.autoBackup, data.settings.autoBackup, 'device state from complete file');
  assert.equal(out.updateSkipVersion, '1.3.0');
  // malformed secret in a complete plain file hard-fails, zero writes
  const bad = completeData(); bad.settings.adminPassHash = 'plain-text';
  assert.ok(core.b1ValidateBackup(bad).errors.length > 0);
  const badKey = completeData(); badKey.settings.backupKey = 'xyz';
  assert.ok(core.b1ValidateBackup(badKey).errors.length > 0);
  // older complete file without counters/revocations still imports (device rows kept)
  const old = completeData(); delete old.extraStores.counters; delete old.extraStores.revocations;
  delete old.counts['extra:counters']; delete old.counts['extra:revocations'];
  assert.deepEqual(core.b1ValidateBackup(old).errors, []);
});

test('wiring: encrypted+auto use program password, no separate prompt, no-pw plain-complete (PDF19 owner), plain warned', () => {
  assert.ok(html.includes('saveDialogMetaStreamed(filename,meta,(encrypted&&!_plainNoPw)?_pwRecord:null)'), 'manual encrypted = program password, B9 meta-streamed; no-pw plain-complete (owner 2027-01-01)');
  assert.ok(html.includes('prepareBackupMeta({includeSecrets:true,'), 'manual prepares complete meta');
  assert.ok(!html.includes("encPwOpen('export')"), 'no separate export-password prompt');
  assert.ok(html.includes('_plainNoPw'), 'no program password: message + save normally plain (owner 2027-01-01)');
  assert.ok(html.includes('اضبطها من الإعدادات'), 'refusal names where to set it');
  const auto = html.slice(html.indexOf('async function autoBackupRun'),
    html.indexOf('async function autoBackupKickoff'));
  assert.ok(auto.includes('prepareBackupMeta({includeSecrets:true})'), 'auto builds complete meta (B9 streamed)');
  assert.ok(auto.includes('backupDirMetaStreamed(dir,filename,meta,_pwRecord||null)'), 'auto encrypted with program password, meta-streamed');
  assert.ok(auto.includes('b1NoPwBackupPlan'), 'PDF19: no password = plain-complete daily + one-time notice, never no backup');
  assert.ok(auto.includes('b1DecryptBackupProgramHash(rbEnv,_pwRecord)'),
    'auto read-back decrypts + verifies before any old copy is deleted');
  assert.ok(html.includes('من يملك هذا الملف يملك البرنامج وبياناته'), 'plain JSON warning explicit incl signing key (RK08)');
  assert.ok(html.includes("data.completeSecrets===true"), 'complete plain applies secrets');
  assert.ok(html.includes('EVERY outside-DB key travels'), 'every local key travels');
  assert.ok(html.includes("'counters','revocations'"), 'every store travels');
  const doc = read('docs/backup-export.md');
  assert.ok(doc.includes('قرار المالك 2026-12-24') && doc.includes('كلمة مرور البرنامج هي كلمة النسخ'));
  assert.ok(read('README.md').includes('قرار المالك 2026-12-24'));
  // counters travel since 1.3.4: known rows written once (counterOp), never duplicated in the tx
  assert.ok(html.includes('_knownCounter'), 'counters duplicate-key guard');
});

test('assistant pack: CSP names HF redirect hosts; auto-retry/resume + stall watchdog', () => {
  const require = createRequire(import.meta.url);
  const csp = require(path.join(root, 'tools/update/csp.cjs'));
  const policy = csp.buildCsp({});
  const conf = JSON.parse(read('src-tauri/tauri.conf.json')).app.security.csp;
  for (const host of ['huggingface.co', 'cdn-lfs.huggingface.co', 'us.aws.cdn.hf.co',
                      'eu.aws.cdn.hf.co', 'ap.aws.cdn.hf.co', 'cas-bridge.xethub.hf.co',
                      'cdn-lfs-us-1.hf.co', 'cdn-lfs-eu-1.hf.co']) {
    assert.ok(policy.includes('https://' + host), 'csp.cjs names ' + host);
    assert.ok(conf.includes('https://' + host), 'shipped conf names ' + host);
  }
  assert.ok(!policy.includes('*.hf.co') && !conf.includes('*.hf.co'), 'still no wildcard (M-04)');
  // retry policy: backoff, gives up only after 12 progress-free failures
  assert.equal(b8.asstPackRetryDelay(1), 2000);
  assert.equal(b8.asstPackRetryDelay(2), 4000);
  assert.equal(b8.asstPackRetryDelay(12), 30000);
  assert.equal(b8.asstPackRetryDelay(13), -1);
  const dl = html.slice(html.indexOf('async function asstPackDownload()'),
    html.indexOf('async function asstPackRephrase'));
  assert.ok(dl.includes('asstPackRetryDelay(failures)'), 'auto-retry loop');
  assert.ok(dl.includes('failures=(offset>attemptStart)?1:failures+1'), 'progress resets failure budget');
  assert.ok(dl.includes('AbortController') && dl.includes('60000'), 'stall watchdog aborts + resumes');
  assert.ok(dl.includes('استئناف تلقائي'), 'user sees automatic resume');
  assert.ok(dl.includes('i+=1048576'), 'chunks sliced under the Rust cap');
  assert.ok(dl.includes('res.status===416'), '416 handled');
  assert.ok(read('docs/assistant-pack.md').includes('Xet bridge'), 'root cause documented');
});
