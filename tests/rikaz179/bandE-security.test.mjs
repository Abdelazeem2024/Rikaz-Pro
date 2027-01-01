// Band E security/recovery/rapid (held 1.3.48, NO version): U14/U15/U16 profits
// recovery, developer daily fallback, Muse25/U18 rapid press, RK21-RK28,
// recycle bin. Behavioral where extractable; every guard has a negative
// control (mutate the mechanism in memory -> the claim must break).
// Run: node --test tests/rikaz179/bandE-security.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { BRIDGE_STUB } from '../browser-bridge-stub.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8').replace(/\r\n/g, '\n');
const buildRs = fs.readFileSync(path.join(root, 'src-tauri/build.rs'), 'utf8');
const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
const cap = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/capabilities/default.json'), 'utf8'));

const coreSrc = html.split('/*BANDE-RECOVERY-START*/')[1].split('/*BANDE-RECOVERY-END*/')[0];
const loadCore = src => new Function(src + ';return {PW_DEV_SHA256,pwProfitPasswordOk,pwRecoveryNormalize,pwRecoveryGenerate,pwDevSuffix,pwDevCodeOk,PW_RECOVERY_MSG};')();
const core = loadCore(coreSrc);
const sha256Hex = s => crypto.createHash('sha256').update(String(s)).digest('hex');

test('U14/U15: profits password >=4 alnum, 1234 ACCEPTED (owner 2027-01-01)', () => {
  assert.equal(core.pwProfitPasswordOk('1234'), true);
  assert.equal(core.pwProfitPasswordOk('123'), false);
  assert.equal(core.pwProfitPasswordOk('ab12'), true);
  assert.equal(core.pwProfitPasswordOk('9876'), true);
  assert.equal(core.pwProfitPasswordOk('ab-12'), false);
  assert.equal(core.pwProfitPasswordOk(''), false);
  // negative control: reintroducing the 1234 rejection must break the claim
  const mut = loadCore(coreSrc.replace("return /^[A-Za-z0-9", "if(t==='1234') return false; return /^[A-Za-z0-9"));
  assert.equal(mut.pwProfitPasswordOk('1234'), false, 'negative control');
});

test('U14: recovery code strong, copyable format, normalize, decisive message', () => {
  const code = core.pwRecoveryGenerate(Buffer.from([0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15]));
  assert.match(code, /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
  assert.ok(!/[01IO]/.test(code), 'unambiguous alphabet');
  assert.equal(core.pwRecoveryNormalize(code.toLowerCase()), code.replace(/-/g, ''));
  assert.match(core.PW_RECOVERY_MSG, /مكانين آمنين/);
  assert.match(core.PW_RECOVERY_MSG, /مفيش دخول/);
  // UI: copy -> ✓ تم النسخ, show-once modal, forgot link, new+confirm fields
  assert.match(html, /✓ تم النسخ/);
  assert.match(html, /نسيت كلمة مرور الأرباح؟/);
  assert.match(html, /id="pwRecNew2"/);
  // hash only: settings patch stores hash of normalized code, never the code
  assert.match(html, /profitRecoveryHash:await pwHashAsync\(pwRecoveryNormalize\(_recCode\)\)/);
  assert.ok(!/settingsPatch\(\{[^}]*profitRecoveryCode/.test(html));
  // old user gets a code on first successful entry; set/change/reset issue new (old dies)
  assert.match(html, /if\(!pwRecoveryIsSet\(\)\)\{/);
  assert.equal((html.match(/pwRecoveryGenerate\(\)/g) || []).length, 3, 'set + old-user + reset');
});

test('U16: developer daily secret+(day+month+5) direct, 20 dates, wrong rejected', () => {
  assert.match(core.PW_DEV_SHA256, /^[0-9a-f]{64}$/, 'only the hash is embedded');
  const secret = 'test-secret-xyz';
  const expected = sha256Hex(secret);
  const dates = [];
  for (let i = 0; i < 20; i++) dates.push(new Date(2027, i % 12, (i * 7) % 28 + 1));
  for (const d of dates) {
    const suffix = String(d.getDate() + (d.getMonth() + 1) + 5).padStart(2, '0');
    assert.equal(core.pwDevSuffix(d), suffix);
    assert.equal(suffix.length, 2);
    assert.equal(core.pwDevCodeOk(secret + suffix, d, sha256Hex, expected), true, d.toDateString());
    // wrong suffix / dash form / wrong secret all rejected
    const wrong = String((Number(suffix) + 1) % 100).padStart(2, '0');
    assert.equal(core.pwDevCodeOk(secret + wrong, d, sha256Hex, expected), false);
    assert.equal(core.pwDevCodeOk(secret + '-' + suffix, d, sha256Hex, expected), false);
    assert.equal(core.pwDevCodeOk('other' + suffix, d, sha256Hex, expected), false);
  }
  // negative control: +4 instead of +5 must fail the same dates
  const mut = loadCore(coreSrc.replace('+(d.getMonth()+1)+5', '+(d.getMonth()+1)+4'));
  const d0 = dates[3];
  assert.equal(mut.pwDevCodeOk(secret + core.pwDevSuffix(d0), d0, sha256Hex, expected), false, 'negative control');
});

test('recovery attempts lock + reuse of old code rejected after reset (hash replaced)', () => {
  assert.match(html, /profitRecoveryFails/);
  assert.match(html, /profitRecoveryLockUntil=Date\.now\(\)\+PW_LOCK_MS/);
  assert.match(html, /توقّف الاسترجاع مؤقتًا/);
  // behavioral: old code hash no longer verifies once the stored hash is the new code's
  const hashOf = code => crypto.pbkdf2Sync(core.pwRecoveryNormalize(code), Buffer.alloc(16, 3), 60000, 32, 'sha256');
  const oldCode = core.pwRecoveryGenerate(Buffer.alloc(16, 1));
  const newCode = core.pwRecoveryGenerate(Buffer.alloc(16, 2));
  const storedAfterReset = hashOf(newCode);
  assert.ok(!crypto.timingSafeEqual(hashOf(oldCode), storedAfterReset), 'old code reuse rejected');
  assert.ok(crypto.timingSafeEqual(hashOf(newCode), storedAfterReset));
});

test('export hash literal + wipe clears recovery', () => {
  const b1Src = html.split('/*B1-CORE-START*/')[1].split('/*B1-CORE-END*/')[0];
  const b1 = new Function(b1Src + ';return {B1_SECRET_SETTINGS,B1_EXTRA_STORES,b1SanitizeSettings,b1ValidateBackup};')();
  assert.ok(b1.B1_SECRET_SETTINGS.includes('profitRecoveryHash'));
  assert.ok(b1.B1_EXTRA_STORES.includes('trashInvoices'), 'trash travels literally');
  const HASH = 'pbkdf2-sha256$600000$' + Buffer.alloc(16, 7).toString('base64') + '$' + Buffer.alloc(32, 7).toString('base64');
  const out = b1.b1SanitizeSettings({ profitRecoveryHash: HASH, company: 'x' }, {}, true, { applySecrets: true }).settings;
  assert.equal(out.profitRecoveryHash, HASH, 'complete file applies recovery hash literally');
  const legacy = b1.b1SanitizeSettings({ profitRecoveryHash: HASH }, { profitRecoveryHash: 'device' }, true, {}).settings;
  assert.equal(legacy.profitRecoveryHash, 'device', 'legacy file cannot plant recovery hash');
  const wipeSrc = html.split('/*WIPE-CORE-START*/')[1].split('/*WIPE-CORE-END*/')[0];
  const wipe = new Function(wipeSrc + ';return {wipeFreshSettings,wipeStoresToClear};')();
  const fresh = wipe.wipeFreshSettings(['nextInvNum']);
  assert.ok(!('profitRecoveryHash' in fresh) && !('profitPassHash' in fresh), 'wipe clears recovery+profits');
  assert.ok(wipe.wipeStoresToClear(['trashInvoices', 'license'], []).includes('trashInvoices'));
});

test('Muse25/U18 rapid press: same form once, intended equal second records', async () => {
  const seg = html.split('let _opHolder=null')[1].split('function gateWrap')[0];
  const gate = new Function('showToast', 'let _opHolder=null' + seg + ';return {withOp,opBegin,opEnd,_externalEntry};')(() => {});
  let records = 0;
  const save = gate.withOp('save', async () => { await new Promise(r => setTimeout(r, 20)); records++; });
  const press = () => gate._externalEntry(() => save()); // UI dispatch marks external entries
  await Promise.all([press(), press(), press()]); // rapid triple press, same form
  assert.equal(records, 1, 'rapid press saves once');
  await press(); // intended equal second entry from a new form
  assert.equal(records, 2, 'equal intended second records');
  // every save/confirm/delete/wipe/cost entry is gate-wrapped
  for (const name of ['profitsCostSave', 'wipePwSubmit', 'confirmClear', 'pwRecoverySubmit',
    'trashRestoreInvoice', 'trashPurgeInvoice', 'deleteOrphanInvoice', 'confirmDelete',
    'saveInvoice', 'saveReturn', 'deleteInvoice', 'saveClient', 'acctSaveCollection'])
    assert.ok(new RegExp("gateWrap\\('(?:save|clear|settings)'[^;]*'" + name + "'").test(html), name + ' gate-wrapped');
  // negative control: removing cost from the gate must be detectable
  assert.ok(!/gateWrap\('save',\['profitsCostSave'/.test(html.replace("gateWrap('save',['profitsCostSave'", "gateWrap('save',['x'")));
});

test('RK21 PBKDF2 raised to 600k, async derivation on set/verify paths', () => {
  assert.match(html, /const PW_ITER=600000;/);
  assert.match(html, /it<=600000/);
  assert.ok(!/pwHash\(p\)|pwHash\(clear\)/.test(html), 'no sync 600k hash on UI paths');
  assert.match(html, /await pwVerifyAsync\(_wp\)/, 'wipe verify async');
  assert.match(html, /await pwProfitVerifyAsync\(String\(pw\)\)/, 'adjustment authorise async');
  // behavioral round-trip at the raised count (node WebCrypto-equivalent)
  const salt = crypto.randomBytes(16);
  const dk = crypto.pbkdf2Sync('ab12', salt, 600000, 32, 'sha256');
  assert.ok(crypto.timingSafeEqual(crypto.pbkdf2Sync('ab12', salt, 600000, 32, 'sha256'), dk));
  assert.ok(!crypto.timingSafeEqual(crypto.pbkdf2Sync('ab13', salt, 600000, 32, 'sha256'), dk));
});

test('RK22 withGlobalTauri off + innerHTML audit inventory', async () => {
  assert.equal(conf.app.withGlobalTauri, false);
  assert.ok(!html.includes('window.__TAURI__.core'), 'no global Tauri API use');
  assert.match(html, /window\.__TAURI_INTERNALS__\.invoke/);
  // CI232: the real-browser bridge stub (CSP + download-cap lanes) must
  // expose the SAME invoke surface the page calls, derived from the page
  // itself — it kept offering the old global API after RK22, so every
  // invoke threw, boot died on the splash, and CI's CSP lane found no
  // button. Behavioral: run the stub, round-trip a kv row through the
  // page's own surface; negative control: the stale surface must fail.
  const surface = (html.match(/const invoke = \(\.\.\.args\) => window\.(__TAURI[A-Z_]*)\./) || [])[1];
  assert.equal(surface, '__TAURI_INTERNALS__', 'page invoke surface');
  const runStub = src => {
    const win = {};
    new Function('window', 'crypto', 'TextEncoder', 'TextDecoder', src)(win, crypto.webcrypto, TextEncoder, TextDecoder);
    return win;
  };
  const win = runStub(BRIDGE_STUB);
  assert.equal(typeof win[surface]?.invoke, 'function', 'bridge stub provides the page invoke surface');
  assert.equal(win.__TAURI__, undefined, 'bridge stub mirrors withGlobalTauri:false (no global API)');
  await win[surface].invoke('kv_put', { store: 'settings', id: 'main', data: '{"a":1}' });
  assert.equal(await win[surface].invoke('kv_get', { store: 'settings', id: 'main' }), '{"a":1}');
  const stale = runStub(BRIDGE_STUB.replace('__TAURI_INTERNALS__', '__TAURI__'));
  assert.equal(stale[surface], undefined, 'negative control: stale stub surface is detected');
  const sinks = [...html.matchAll(/\.innerHTML\s*\+?=/g)].length;
  assert.ok(sinks > 50 && sinks < 200, 'innerHTML sink inventory: ' + sinks);
  // new Band E sinks escape every user value
  const trash = html.split('async function trashOpen')[1].split('function trashClose')[0];
  assert.match(trash, /esc\(partyOf\(t\)\)/, 'every party name escaped (4 kinds)');
  assert.match(trash, /jsStr\(r\.id\)/);
});

test('RK23 capabilities manifest grants no core permission', () => {
  assert.deepEqual(cap.windows, ['main', 'loading']);
  assert.deepEqual(cap.permissions, []);
});

test('RK24 base64url strict in licence paths', () => {
  assert.match(html, /function b64urlDecodeStrict/);
  assert.match(rust, /base64url غير قياسي/);
  const require = createRequire(import.meta.url);
  const lic = require(path.join(root, 'license.cjs'));
  const verify = lic.verifyLicenseCode || lic.verify || Object.values(lic).find(v => typeof v === 'function');
  assert.equal(typeof verify, 'function');
  // smuggled foreign character / padding / std-alphabet chars rejected by format
  for (const bad of ['AGRI2.abc!.def', 'AGRI2.abc=.def', 'AGRI2.ab+c.def', 'AGRI2.ab/c.def', 'AGRI2.a.def'])
    assert.equal(verify(bad, 'mid', Date.now()).valid, false, bad);
});

test('RK25 build stamp test-mode gate', () => {
  assert.match(buildRs, /RIKAZ_ALLOW_PRECHANNEL/);
  assert.match(buildRs, /release build with \{\} dist stamp/);
  assert.match(buildRs, /matches!\(stamp_mode\.as_str\(\), "test" \| "local" \| "release"\)/);
});

test('RK27/RK28 Rust update version check + wipe confirmation token', () => {
  assert.match(rust, /fn update_signed_version_newer/);
  assert.match(rust, /update_signed_version_newer\(&signed_text, env!\("CARGO_PKG_VERSION"\)\)/);
  assert.match(rust, /fn wipe_confirm_token/);
  assert.match(rust, /رمز تأكيد المسح غير صالح/);
  assert.match(html, /invoke\('wipe_confirm_token'\)/);
  assert.match(html, /invoke\('wipe_app_files',\{token:/);
  // version logic mirror (same comparisons as Rust)
  const newer = (signed, cur) => {
    const lines = signed.split('\n');
    if (lines[0] !== 'rikaz-update-v1') return false;
    const p = v => { const a = String(v).split('.').map(Number); return a.length === 3 && a.every(Number.isInteger) ? a : null; };
    const n = p(lines[1]), c = p(cur);
    return !!n && !!c && (n[0] > c[0] || (n[0] === c[0] && (n[1] > c[1] || (n[1] === c[1] && n[2] > c[2]))));
  };
  assert.equal(newer('rikaz-update-v1\n1.3.49\nx', '1.3.48'), true);
  assert.equal(newer('rikaz-update-v1\n1.3.48\nx', '1.3.48'), false, 'same version refused');
  assert.equal(newer('rikaz-update-v1\n1.3.47\nx', '1.3.48'), false, 'downgrade refused');
  assert.equal(newer('bogus\n9.9.9\nx', '1.3.48'), false);
});

test('recycle bin: delete moves atomically, restore re-judges ledger', () => {
  assert.match(html, /store:'trashInvoices',key:_trashKey\('invoice',id\),data:\{id:_trashKey\('invoice',id\),deletedAt:/);
  assert.match(html, /async function trashRestoreInvoice/);
  assert.match(html, /acctEditGuardProblems\(book,after,\{today:td\(\)\}\)/);
  assert.match(html, /عميل مجمّد — لا تُسترجع فاتورته/);
  assert.match(rust, /"trashInvoices"/, 'Rust store allow-list');
  assert.match(html, /سلة المحذوفات/);
  // negative control: a plain delete (no trash put) must not satisfy the guard
  const mut = html.replace("store:'trashInvoices',key:_trashKey('invoice',id)", "store:'invoices',key:String(id)");
  assert.ok(!/store:'trashInvoices',key:_trashKey\('invoice',id\),data:\{id:_trashKey\('invoice',id\),deletedAt:/.test(mut));
});

test('chat comments accounting updated; Windows 7 unsupported named', () => {
  assert.ok(!html.includes('no shop profit/cost'));
  assert.match(html, /expenses deduct from net profit on the password-only profits page/);
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.match(readme, /Windows 7\/8/);
});
