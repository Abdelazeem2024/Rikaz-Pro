// Band C — R-072 Rust licence gate wiring, R-086 revocation/no-downgrade,
// NEW-L15 DAYS boundaries, N-08 provenance. Rust unit tests live in main.rs
// (cargo test in CI); here the JS/tool behaviour is executed and the Rust
// wiring is asserted structurally so a removed gate check turns red.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const rust = fs.readFileSync(path.join(APP, 'src-tauri', 'src', 'main.rs'), 'utf8').replace(/\r\n/g,'\n');
const require = createRequire(import.meta.url);
const lic = require(path.join(APP, 'license.cjs'));

function coreBlock(start, end) {
  const a = html.indexOf(start); const b = html.indexOf(end, a);
  assert.ok(a >= 0 && b > a, 'core markers ' + start);
  return html.slice(a, b);
}
const b67 = new Function(coreBlock('/*B67-CORE-START*/', '/*B67-CORE-END*/')
  + ';return {licPayloadFields,licEntitlementUntilMs,licMonotonicOk,revocationEntryLine,revocationCanonical,licRevokedMatch,licBannerText};')();

const MID = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const pubPem = publicKey.export({ type: 'spki', format: 'pem' });
function signCode(fields) {
  const payload = lic.encodePayload(Object.assign({
    productId: 'PROD-009', machineId: MID, type: 'PERM', expiry: '',
    firstActivation: '', reissueCount: 0, issuedAt: '',
  }, fields));
  const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), privateKey);
  return 'AGRI2.' + Buffer.from(payload, 'utf8').toString('base64url')
    + '.' + sig.toString('base64url');
}
const verify = (code, now) => lic.verifyLicenseCodeWithKey(code, MID, pubPem, now);
const NOW = Date.UTC(2026, 0, 1);

test('NEW-L15 DAYS boundaries: n-2..n+2 pass, n+3/n-3 named refusal', () => {
  // issuedAt 20260101 + 90 days = 20260401
  for (const expiry of ['20260330', '20260331', '20260401', '20260402', '20260403']) {
    const r = verify(signCode({ type: 'DAYS90', expiry, issuedAt: '20260101' }), NOW);
    assert.equal(r.valid, true, expiry + ' ' + r.message);
    assert.equal(r.type, 'days');
  }
  for (const expiry of ['20260329', '20260404']) {
    const r = verify(signCode({ type: 'DAYS90', expiry, issuedAt: '20260101' }), NOW);
    assert.equal(r.valid, false, expiry);
    assert.match(r.message, /DAYS90/);
    assert.match(r.message, /20260101/);
    assert.match(r.message, new RegExp(expiry));
  }
  // Empty issuedAt: agreement skipped, expiry governs.
  assert.equal(verify(signCode({ type: 'DAYS90', expiry: '20271231', issuedAt: '' }), NOW).valid, true);
  // DAYS1 / DAYS3660 edges, DAYS3661 and leading zero refused.
  assert.equal(verify(signCode({ type: 'DAYS1', expiry: '20260102', issuedAt: '20260101' }), NOW).valid, true);
  assert.equal(verify(signCode({ type: 'DAYS3660', expiry: '20360101', issuedAt: '' }), NOW).valid, true);
  assert.equal(verify(signCode({ type: 'DAYS3661', expiry: '20360101', issuedAt: '' }), NOW).valid, false);
  assert.equal(verify(signCode({ type: 'DAYS090', expiry: '20260401', issuedAt: '20260101' }), NOW).valid, false);
  // Expired DAYS names expiry.
  const exp = verify(signCode({ type: 'DAYS90', expiry: '20260401', issuedAt: '20260101' }), Date.UTC(2026, 5, 1));
  assert.equal(exp.valid, false); assert.equal(exp.expired, true);
});

test('R-086 shape validation: firstActivation/issuedAt real dates only', () => {
  for (const [field, value] of [['issuedAt', '2026-01-01'], ['issuedAt', 'garbage'],
      ['issuedAt', '20270229'], ['firstActivation', '20261301'], ['firstActivation', '20260230']]) {
    const r = verify(signCode({ type: 'YEAR', expiry: '20270101', [field]: value }), NOW);
    assert.equal(r.valid, false, field + '=' + value);
    assert.match(r.message, new RegExp(field));
  }
  // Leap Feb 29 is real.
  assert.equal(verify(signCode({ type: 'YEAR', expiry: '20280229', issuedAt: '20280229' }), NOW).valid, true);
  // PERM garbage expiry refused; PERM empty/real expiry permanent.
  assert.equal(verify(signCode({ type: 'PERM', expiry: '20261301' }), NOW).valid, false);
  assert.equal(verify(signCode({ type: 'PERM', expiry: '' }), NOW).valid, true);
  assert.equal(verify(signCode({ type: 'PERM', expiry: 'PERM' }), NOW).valid, true, 'generator PERM placeholder (owner 2026-12-28)');
  assert.deepEqual(b67.licEntitlementUntilMs(b67.licPayloadFields(['PROD-009', MID, 'PERM', 'PERM', '', 0, ''].join('|'))), { ok: true, untilMs: null });
  assert.equal(verify(signCode({ type: 'PERM', expiry: '99991231' }), NOW).valid, true);
  // Reissue bounds.
  assert.equal(verify(signCode({ reissueCount: 9999 }), NOW).valid, true);
  assert.equal(verify(signCode({ reissueCount: 10000 }), NOW).valid, false);
  assert.equal(verify(signCode({ reissueCount: -1 }), NOW).valid, false);
});

test('R-086 no-downgrade monotonic rule (JS pure core)', () => {
  const f = (type, expiry, reissueCount, issuedAt = '') =>
    b67.licPayloadFields(['PROD-009', MID, type, expiry, '', reissueCount, issuedAt].join('|'));
  const perm = f('PERM', '', 0);
  const year27 = f('YEAR', '20270101', 0);
  const year28 = f('YEAR', '20280101', 0);
  assert.equal(b67.licMonotonicOk(year27, year28), true, 'renewal later ok');
  assert.equal(b67.licMonotonicOk(year28, year27), false, 'downgrade refused');
  assert.equal(b67.licMonotonicOk(perm, year28), false, 'PERM to YEAR refused');
  assert.equal(b67.licMonotonicOk(year28, perm), true);
  assert.equal(b67.licMonotonicOk(year28, f('YEAR', '20270101', 1)), true, 'higher reissue unlocks transfer');
  assert.equal(b67.licMonotonicOk(null, year27), true);
  // Wiring: licActivate refuses downgrade + revoked with named messages.
  assert.match(html, /licMonotonicOk\(licCodeFields\(LICREC\.code\),licCodeFields\(raw\)\)/);
  assert.match(html, /الكود الجديد أقل من الترخيص الحالي/);
  assert.match(html, /licCodeRevoked\(raw\)/);
});

test('R-086 revocation canonical/match identical across JS, tool and Rust', async () => {
  const tool = await import(pathToFileURL(path.join(APP, 'tools', 'update', 'lib', 'revocation.mjs')).href);
  const entries = [
    { machineId: MID, maxReissueCount: 2 },
    { codeSha256: 'a'.repeat(64) },
  ];
  const issuedAt = '2026-12-22T00:00:00.000Z';
  assert.equal(b67.revocationCanonical(issuedAt, entries),
    tool.revocationCanonical(issuedAt, entries));
  assert.match(rust, /rikaz-revoke-v1\\n\{\}\\n\{\}/);
  assert.match(rust, /codeSha256:\{\}/);
  assert.match(rust, /machine:\{\}:\{\}/);
  // Match: code hash, machine up to maxReissue, reissue above max passes.
  const code = signCode({ reissueCount: 2 });
  const hash = crypto.createHash('sha256').update(code.replace(/\s+/g, '')).digest('hex');
  const fields = b67.licPayloadFields(
    Buffer.from(code.split('.')[1], 'base64url').toString('utf8'));
  assert.equal(b67.licRevokedMatch(hash, fields, [{ codeSha256: hash }]), true);
  assert.equal(b67.licRevokedMatch(hash, fields, [{ machineId: MID, maxReissueCount: 2 }]), true);
  assert.equal(b67.licRevokedMatch(hash, fields, [{ machineId: MID, maxReissueCount: 1 }]), false,
    'reissue above max is the transfer path');
  assert.equal(b67.licRevokedMatch(hash, fields, [{ codeSha256: 'b'.repeat(64) }]), false);
  // Tool sign/validate round trip with a throwaway update key.
  const kp = crypto.generateKeyPairSync('ed25519');
  const signed = { version: 1, issuedAt, entries,
    signature: tool.signRevocation(issuedAt, entries, kp.privateKey) };
  assert.deepEqual(tool.validateRevocationShape(signed), []);
  const canonical = tool.revocationCanonical(issuedAt, entries);
  assert.equal(crypto.verify(null, Buffer.from(canonical, 'utf8'), kp.publicKey,
    Buffer.from(signed.signature, 'base64')), true);
  assert.ok(tool.validateRevocationShape({ ...signed, version: 2 }).length > 0);
  assert.ok(tool.validateRevocationShape({ ...signed, entries: [...entries, entries[0]] }).length > 0,
    'duplicate entry refused');
});

test('R-072 Rust gate wiring: every write command gate-checked', () => {
  for (const fn of ['fn lic_gate_evaluate', 'fn lic_transition', 'fn lic_prepare_writes',
      'fn lic_settings_diff_allowed', 'fn revocation_apply', 'fn lic_verify_code']) {
    assert.ok(rust.includes(fn), fn);
  }
  // kv_put/kv_delete/kv_atomic all route through lic_prepare_writes.
  assert.ok((rust.match(/lic_prepare_writes\(&conn, &cache/g) || []).length >= 3);
  assert.match(rust, /"revocations","quarantineReview","trashInvoices"\]/, 'revocations + Band E trash stores allowlisted');
  assert.match(rust, /قائمة الإلغاء لا تُكتب من الواجهة/);
  assert.match(rust, /سجل الترخيص لا يُحذف/);
  assert.match(rust, /async fn backup_delete\(state: State<'_, BackupDir>, db: State<'_, DbState>, gate: State<'_, LicGateState>/); // rikaz216 async, gate still checked
  assert.match(rust, /revocation_apply, open_whatsapp/);
  // Bootstrap + locked allowlist + settings diff fields.
  assert.match(rust, /reason: "bootstrap"/);
  for (const f of ['loginFails', 'loginLockUntil', 'updateLastCheck', 'annLastCheck']) {
    assert.ok(rust.includes('"' + f + '"'), 'settings allowlist ' + f);
  }
  // JS: revoked mode, banner, guard, fetch sibling of manifest, Rust apply.
  assert.match(html, /s\.mode='revoked'/);
  assert.equal(b67.licBannerText({ mode: 'revoked' }), '🔒 أُلغي هذا الترخيص — تواصل مع البائع');
  assert.match(html, /revocations\.json/);
  assert.match(html, /invoke\('revocation_apply',\{raw:text\}\)/);
  assert.ok(!/idbPut\('revocations'/.test(html), 'JS never writes revocations store directly');
  assert.ok(!/idbAtomic[^\n]*revocations/.test(html));
});

test('R-072 licence public key bytes in Rust equal license.cjs PEM', () => {
  const pem = fs.readFileSync(path.join(APP, 'license.cjs'), 'utf8').replace(/\r\n/g,'\n')
    .match(/MCowBQYDK2VwAyEA[A-Za-z0-9+/=]+/)[0];
  const der = Buffer.from(pem, 'base64');
  const raw = der.subarray(der.length - 32);
  const m = rust.match(/const LIC_PUBLIC_KEY: \[u8; 32\] = \[([\s\S]*?)\];/);
  assert.ok(m, 'LIC_PUBLIC_KEY present');
  const bytes = [...m[1].matchAll(/0x([0-9a-f]{2})/g)].map(x => parseInt(x[1], 16));
  assert.deepEqual(Buffer.from(bytes), raw);
  // Owner-supplied generator public key 2026-12-22 (public only); product ID pending owner, PROD-009 kept.
  assert.equal(pem, 'MCowBQYDK2VwAyEA9XsHMTSvWUOTKMqmBcJ08CCErfWaglKke9m9rpYij/U=');
});

test('EXT-15 provenance: owner decision closed 2026-12-22', () => {
  assert.match(html, /EXT-15 CLOSED by OWNER DECISION 2026-12-22/);
  assert.ok(html.includes('مندوب مبيعات'), 'ambiguous labels clarified');
  assert.ok(html.includes('المندوب: مندوب الشركة/الموزّع'));
});

test('owner generator: PROD-003 and PROD-009 accepted, other IDs rejected', () => {
  for (const productId of ['PROD-003', 'PROD-009']) {
    assert.equal(verify(signCode({ productId }), NOW).valid, true, productId);
  }
  for (const productId of ['PROD-001', 'PROD-002', 'PROD-010', '']) {
    assert.equal(verify(signCode({ productId }), NOW).valid, false, productId);
  }
  assert.match(rust, /LIC_ACCEPTED_PRODUCT_IDS: \[&str; 2\] = \["PROD-003", "PROD-009"\]/);
});
