// B6+B7 (1.1.77): licence DAYS/PERM/YEAR with a throwaway keypair, trial
// boundary/lock text, clipboard logic, exact update messages, announcement
// parsing/count, low-stock/badge, prune-last-two, and static guards that the
// shipped tree carries no private-key-in-GitHub path. No real keys/accounts.
import test from 'node:test';
import { APP_VERSION } from '../app-version.mjs';
import { assertChannelState } from '../channel-state.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8').replace(/\r\n/g,'\n');
const require = createRequire(import.meta.url);
const lic = require(path.join(root, 'license.cjs'));

const coreSrc = html.split('/*B67-CORE-START*/')[1].split('/*B67-CORE-END*/')[0];
const core = new Function(coreSrc + ';return {licTrialDaysLeft,licBannerText,licPrepareMessage,'
  + 'copyTextVerified,notifyBadgeCount,lowStockList,pruneKeepLastTwo,UPDATE_MSG,updateManualText};')();

// announcement parser lives in the update block; extract it with its shim deps stubbed
const annSrc = html.split('const ANN_EVERY=')[1].split('let _annBusy')[0];
const ann = new Function('RikazLicShim', 'UPDATE_CONFIG',
  'const ANN_EVERY=6*60*60*1000;' + annSrc + ';return {annSignedText,annParseFeed,annVerify};')(
  { Buf: Buffer, ed25519Verify: (sig, msg, pub) => {
      const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), pub]);
      return crypto.verify(null, msg, crypto.createPublicKey({ key: der, format: 'der', type: 'spki' }), sig);
    } },
  { feedUrl: '', publicKey: '', announceUrl: 'https://ann.example.test/announcements.json', announcePublicKey: '' });

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const pubPem = publicKey.export({ format: 'pem', type: 'spki' });
const FP = 'A'.repeat(32);
const OTHER = 'B'.repeat(32);
const NOW = Date.parse('2026-12-22T12:00:00Z');
function code(type, expiry, opts = {}) {
  const payload = lic.encodePayload({
    productId: opts.productId || lic.PRODUCT_ID,
    machineId: opts.machineId || FP,
    type, expiry: expiry || '',
    firstActivation: opts.firstActivation || '',
    reissueCount: opts.reissueCount ?? 0,
    issuedAt: opts.issuedAt || '20261222',
  });
  const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), opts.key || privateKey);
  return 'AGRI2.' + Buffer.from(payload, 'utf8').toString('base64url') + '.' + sig.toString('base64url');
}
const verify = (c, fp = FP, now = NOW) => lic.verifyLicenseCodeWithKey(c, fp, pubPem, now);

test('PERM/YEAR/DAYS<n> verify with test keypair; wrong device/product/key refused', () => {
  assert.equal(verify(code('PERM', '')).type, 'permanent');
  assert.equal(verify(code('PERM', 'PERM')).type, 'permanent', 'generator writes PERM in expiry (owner 2026-12-28)');
  assert.equal(verify(code('PERM', '00000000')).valid, true);
  assert.equal(verify(code('YEAR', 'PERM')).valid, false, 'YEAR needs a real expiry date');
  assert.equal(verify(code('DAYS30', 'PERM')).valid, false, 'DAYS needs a real expiry date');
  assert.equal(verify(code('PERM', '99991231')).valid, true);
  assert.equal(verify(code('PERM', '20270230')).valid, false, 'impossible PERM expiry refused');
  const year = verify(code('YEAR', '20271222'));
  assert.equal(year.valid, true); assert.equal(year.type, 'yearly');
  const days = verify(code('DAYS30', '20270121'));
  assert.equal(days.valid, true); assert.equal(days.type, 'days'); assert.equal(days.days, 30);
  assert.equal(verify(code('DAYS7', '20261229')).valid, true);
  assert.equal(verify(code('TRIAL7', '20261229')).valid, true);
  assert.equal(verify(code('PERM', ''), OTHER).valid, false, 'other device');
  assert.equal(verify(code('PERM', '', { productId: 'PROD-001' })).valid, false, 'other product');
  const other = crypto.generateKeyPairSync('ed25519');
  assert.equal(verify(code('PERM', '', { key: other.privateKey })).valid, false, 'wrong key');
  assert.equal(verify(code('PERM', '', { machineId: 'not-a-fingerprint' })).valid, false);
});

test('DAYS bounds, expiry agreement, and expired semantics (paid vs trial)', () => {
  assert.equal(verify(code('DAYS0', '20261222')).valid, false);
  assert.equal(verify(code('DAYS9999', '20261222')).valid, false);
  assert.equal(verify(code('DAYS30', '')).valid, false, 'expiry required');
  assert.equal(verify(code('DAYS30', '20270230')).valid, false, 'impossible date');
  assert.equal(verify(code('DAYS30', '20280121')).valid, false, 'expiry must agree with issuedAt+n');
  const expired = verify(code('DAYS30', '20270121'), FP, Date.parse('2027-02-01T00:00:00Z'));
  assert.equal(expired.valid, false); assert.equal(expired.expired, true);
  assert.ok(expired.payload, 'expired carries payload so UI says paid-expired');
  const expiredYear = verify(code('YEAR', '20271222'), FP, Date.parse('2028-01-05T00:00:00Z'));
  assert.equal(expiredYear.expired, true);
  // licNow injection: a rolled-back clock cannot revive an expired code at evaluate time
  assert.equal(verify(code('YEAR', '20271222'), FP, NOW).valid, true);
});

test('trial boundary: 30 at start, counts down daily, 0 and locked at end', () => {
  const start = NOW;
  assert.equal(core.licTrialDaysLeft(start, start), 30);
  assert.equal(core.licTrialDaysLeft(start, start + 3600000), 30);
  assert.equal(core.licTrialDaysLeft(start, start + 86400000), 29);
  assert.equal(core.licTrialDaysLeft(start, start + 29 * 86400000), 1);
  assert.equal(core.licTrialDaysLeft(start, start + 30 * 86400000 - 1), 1);
  assert.equal(core.licTrialDaysLeft(start, start + 30 * 86400000), 0);
  assert.equal(core.licTrialDaysLeft(start, start + 90 * 86400000), 0);
  assert.equal(core.licBannerText({ mode: 'trial', trialLeft: 12 }), 'متبقي 12 يوم تجريبي');
  assert.match(core.licBannerText({ mode: 'expired', expiredKind: 'paid' }), /انتهى الترخيص/);
  assert.match(core.licBannerText({ mode: 'expired', expiredKind: 'trial' }), /الفترة التجريبية/);
});

test('clipboard logic: tauri first, fallback, honest failure, never [object Object]', async () => {
  const seen = [];
  let r = await core.copyTextVerified(FP, [
    { name: 'tauri', fn: async t => { seen.push(t); return true; } },
    { name: 'nav', fn: async () => { throw new Error('must not run'); } }]);
  assert.deepEqual(r, { ok: true, method: 'tauri' }); assert.deepEqual(seen, [FP]);
  r = await core.copyTextVerified(FP, [
    { name: 'tauri', fn: async () => { throw new Error('no clipboard'); } },
    { name: 'nav', fn: async () => false },
    { name: 'exec', fn: async () => true }]);
  assert.equal(r.ok, true); assert.equal(r.method, 'exec');
  r = await core.copyTextVerified(FP, [{ name: 'tauri', fn: async () => { throw new Error('x'); } }]);
  assert.equal(r.ok, false, 'honest failure');
  for (const bad of ['', '   ', '[object Object]', null, undefined, {}]) {
    r = await core.copyTextVerified(bad, [{ name: 'tauri', fn: async () => true }]);
    assert.equal(r.ok, false, 'empty/object never copies: ' + String(bad));
  }
  const msg = core.licPrepareMessage(FP, '1.1.76');
  assert.match(msg, /Rikaz Pro/); assert.ok(msg.includes(FP)); assert.ok(msg.includes('1.1.76'));
});

test('exact update button/messages', () => {
  assert.equal(core.UPDATE_MSG.button, 'البحث عن تحديثات');
  assert.equal(core.updateManualText('searching'), 'جاري البحث');
  assert.equal(core.updateManualText('current'), 'أنت على أحدث نسخة من البرنامج');
  assert.equal(core.updateManualText('available'), 'يوجد تحديث، هل تريد التحديث الآن؟');
  assert.equal(core.UPDATE_MSG.agree, 'موافق');
  assert.equal(core.UPDATE_MSG.later, 'لاحقًا');
  // R-074 delegation: exact label, handler in _ACT_FNS, zero inline handlers
  assert.ok(/id="updateCheckBtn" data-act-click="\d+">البحث عن تحديثات<\/button>/.test(html));
  assert.ok(html.includes('function(event){updateCheckNow()}'));
  assert.ok(!html.includes('فحص التحديثات الآن'));
  assert.ok(html.includes('<div class="card-title">الإصدار</div>'));
});

test('announcement parsing, signature, image host, badge count, low stock', () => {
  const items = [{ id: 'ann-1', title: 'منتج جديد', body: 'النص الكامل',
    imageUrl: 'https://ann.example.test/ann-1.png', publishedAt: '2026-12-22T10:00:00Z' }];
  const sig = crypto.sign(null, Buffer.from(ann.annSignedText(items), 'utf8'), privateKey).toString('base64');
  const parsed = ann.annParseFeed({ version: 1, items, signature: sig }, ['ann.example.test']);
  assert.equal(parsed.ok, true);
  // verify with the test public key injected through a fresh extraction
  const pubB64 = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64');
  const ann2 = new Function('RikazLicShim', 'UPDATE_CONFIG',
    'const ANN_EVERY=1;' + annSrc + ';return {annVerify};')(
    { Buf: Buffer, ed25519Verify: (s, m, pub) => crypto.verify(null, m,
      crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), pub]),
        format: 'der', type: 'spki' }), s) },
    { announcePublicKey: pubB64, publicKey: '' });
  assert.equal(ann2.annVerify(items, sig).ok, true);
  const tampered = [{ ...items[0], title: 'مزور' }];
  assert.equal(ann2.annVerify(tampered, sig).ok, false, 'image/title inside signature');
  assert.equal(ann.annParseFeed({ items: [{ ...items[0], imageUrl: 'https://evil.test/x.png' }], signature: sig },
    ['ann.example.test']).ok, false, 'image host allowlist');
  assert.equal(ann.annParseFeed({ items: [{ ...items[0], id: "a'b" }], signature: sig }, []).ok, false);
  assert.equal(ann.annParseFeed({ items, signature: 'AAAA' }, []).ok, false);
  // badge: only new update/announcement; low-stock/internal never count
  assert.equal(core.notifyBadgeCount([
    { read: false, badge: true, kind: 'announcement' },
    { read: false, badge: true, kind: 'update' },
    { read: true, badge: true, kind: 'announcement' },
    { read: false, badge: false, kind: 'low-stock' },
    { read: false, kind: 'save' }]), 2);
  assert.deepEqual(core.lowStockList([
    { id: 1, name: 'أ', stock: 2, minStock: 5 },
    { id: 2, name: 'ب', stock: 9, minStock: 5 },
    { id: 3, name: 'ج', stock: 0, minStock: 0 },
    { id: 4, name: 'د', stock: 99, _stockDerived: 1, minStock: 3 }]).map(x => x.id), [1, 4]);
});

test('prune keeps last two updates and last two announcements (NEW184-B3: light-pinned)', () => {
  const { keep, remove } = core.pruneKeepLastTwo([
    'manifest.json', 'announcements.json',
    'RikazPro-1.1.74-x64-light.msi', 'RikazPro-1.1.76-x64-light.msi', 'RikazPro-1.1.75-x64-light.msi',
    'ann-2026-12-20.json', 'ann-2026-12-20.png', 'ann-2026-12-21.json', 'ann-2026-12-21.png',
    'ann-2026-12-22.json', 'ann-2026-12-22.png']);
  assert.ok(keep.includes('RikazPro-1.1.76-x64-light.msi') && keep.includes('RikazPro-1.1.75-x64-light.msi'));
  assert.ok(remove.includes('RikazPro-1.1.74-x64-light.msi'));
  assert.ok(remove.includes('ann-2026-12-20.json') && remove.includes('ann-2026-12-20.png'));
  assert.ok(keep.includes('manifest.json') && keep.includes('announcements.json'));
});

test('static guards: hw fingerprint, local signing, lock, no version bump', () => {
  assert.match(rust, /async fn hw_fingerprint/);
  assert.match(rust, /Win32_ComputerSystemProduct/);
  assert.match(rust, /Win32_BaseBoard/);
  assert.match(rust, /Win32_DiskDrive/);
  assert.match(rust, /TOBEFILLEDBYO\.E\.M\./);
  assert.match(rust, /spawn_blocking\(hw_read_blocking\)/);
  assert.match(rust, /clipboard_write_text/);
  assert.match(rust, /Get-Clipboard/);
  assert.ok(!rust.includes('ProcessorId'), 'no weak CPU source');
  const wf = fs.readFileSync(path.join(root, '.github/workflows/tests.yml'), 'utf8').replace(/\r\n/g,'\n');
  assert.ok(!wf.includes('secrets.'), 'no GitHub secrets in build workflow');
  assert.match(wf, /upload-artifact/);
  const manifestLib = fs.readFileSync(path.join(root, 'tools/update/lib/manifest.mjs'), 'utf8').replace(/\r\n/g,'\n');
  assert.ok(!manifestLib.includes('RIKAZ_UPDATE_PRIVATE_KEY'), 'private key never from env');
  const csp = require(path.join(root, 'tools/update/csp.cjs'));
  // updates-only (owner 2027-01-02): release CSP names the feed host only;
  // announcement config in release is refused by name.
  const policy = csp.buildCsp({ feedUrl: 'https://upd.example.test/manifest.json',
    release: true, target: { feedHosts: ['upd.example.test'] } });
  assert.match(policy, /connect-src[^;]*https:\/\/upd\.example\.test/);
  assert.ok(!policy.includes('ann.example.test'), 'no announcement origin in release CSP');
  assert.throws(() => csp.buildCsp({ feedUrl: 'https://upd.example.test/manifest.json',
    announceUrl: 'https://ann.example.test/announcements.json', release: true,
    target: { feedHosts: ['upd.example.test'], announceHosts: ['ann.example.test'] } }),
    /updates-only/);
  assert.ok(!/https:(;| )/.test(policy), 'no bare https: in CSP');
  assert.ok(html.includes("APP_VERSION = '"+APP_VERSION+"'"));
  assert.ok(html.includes('licGuardWrite()'), 'lock reaches save paths');
  assert.ok(html.includes('loginLockUntil'), 'login lockout');
  assert.ok(html.includes('pwGateAdmin'), 'profit first-setter owner check');
  assert.ok(!html.includes('licLoginLine'), 'single banner');
  const deploy = JSON.parse(fs.readFileSync(path.join(root, 'tools/update/deploy-target.json'), 'utf8').replace(/\r\n/g,'\n'));
  assertChannelState(assert, deploy); // 1.1.97: empty OR correctly registered
});
