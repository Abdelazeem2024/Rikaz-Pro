// Rikaz 1.3.25 — owner universal extra-30 code: once per device, after trial.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
const html = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const rust = fs.readFileSync(new URL('../../src-tauri/src/main.rs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const backend = fs.readFileSync(new URL('../import-regression/lib/backend.mjs', import.meta.url), 'utf8');

test('code is hash-only and identical in JS and Rust', () => {
  const js = html.match(/LIC_EXTRA30_SHA256 = '([0-9a-f]{64})'/)[1];
  const rs = rust.match(/LIC_EXTRA30_SHA256: &str = "([0-9a-f]{64})"/)[1];
  assert.equal(js, rs);
  assert.ok(!html.includes('RIKAZ-EXTRA30-') && !rust.includes('RIKAZ-EXTRA30-'), 'plaintext code never shipped');
});

test('activation only after trial, not paid/mismatch/revoked, never twice', () => {
  const act = html.slice(html.indexOf('async function licActivate'), html.indexOf('function licOpenSettings'));
  assert.match(act, /st\.mode==='revoked'\|\|st\.mode==='mismatch'/);
  assert.match(act, /st\.mode==='activated'.*لم يُستخدم/);
  assert.match(act, /st\.trialActive.*بعد انتهاء الفترة التجريبية فقط/);
  assert.match(act, /extra30UsedAt.*استُخدم قبل ذلك.*لا يتجدد/);
  assert.match(rust, /eff_now < trial_end/);
  assert.match(rust, /matches!\( &check|matches!\(&check/);
  assert.match(rust, /استُخدم قبل ذلك على هذا الجهاز ولا يتجدد/);
});

test('Rust strips forged fields and derives exactly 30 days', () => {
  assert.match(rust, /forged extra30UsedAt\/Until values are never trusted/);
  assert.match(rust, /used \+ LIC_TRIAL_DAYS \* LIC_DAY_MS/);
  assert.match(rust, /obj\.remove\("extra30Code"\)/);
  assert.match(rust, /lic_extra30_one_time_tamper_and_rollback/);
});

test('used marker survives anchor, tombstone, restore and clock rollback', () => {
  assert.match(html, /anchor&&anchor\.extra30UsedAt/);
  assert.match(html, /extra30UsedAt:LICREC\.extra30UsedAt\|\|null/);
  assert.match(rust, /extra30_used_at: Option<i64>/);
  // 1.3.27: precomputed before json! (block value broke cargo check).
  assert.ok((rust.match(/let extra30_used = lic_extra30_earliest\(lic_num\(old_rec, "extra30UsedAt"\)\);/g) || []).length >= 2, 'both tombstones preserve earliest of DB/anchor');
  assert.ok((rust.match(/"extra30UsedAt": extra30_used,/g) || []).length >= 2, 'both tombstones write the precomputed marker');
  assert.match(html, /pos\(fil\.extra30UsedAt\)/, 'restore cannot reset by pre-use backup');
  assert.match(html, /_extraUntil=pos\(r\.extra30Until\)/, 'JS clock plan pins rollback');
  assert.match(rust, /lic_extra30_until\(rec\)\.max\(match rec\.get\("verifiedExpiresAt"\)/, 'Rust clock pins rollback');
  assert.match(backend, /extra30UsedAt/, 'harness anchor mirror');
  assert.match(rust, /lic_anchor_extra_used_disk/, 'Rust reads anchor on reinstall');
});

test('extra period is visible and unlocks in JS and Rust', () => {
  assert.match(html, /mode='extra30'/);
  assert.match(html, /يوم إضافي/);
  assert.match(rust, /reason: "extra30"/);
});

test('1.3.26: edited backup cannot mint active extra30; expired tombstone travels', () => {
  const seg = html.split('/*B67-CORE-START*/')[1].split('/*B67-CORE-END*/')[0];
  const core = new Function(seg + ';return {licRestorePlan};')();
  const DAY = 86400000, NOW = Date.UTC(2026, 11, 26);
  const device = { installId: 'C'.repeat(32), trialStart: NOW - 40 * DAY, lastSeen: NOW, code: '' };
  const forged = { ...device, extra30UsedAt: NOW, extra30Until: NOW + 30 * DAY };
  const p = core.licRestorePlan(device, forged, { now: NOW, codeOkHw: false });
  assert.equal(p.row.extra30UsedAt, 0, 'active file marker grants nothing');
  assert.equal(p.row.extra30Until, 0);
  const tomb = { ...device, extra30UsedAt: NOW - 31 * DAY, extra30Until: NOW - DAY };
  const p2 = core.licRestorePlan(device, tomb, { now: NOW, codeOkHw: false });
  assert.equal(p2.row.extra30UsedAt, NOW - 31 * DAY, 'expired tombstone travels');
  const devUsed = { ...device, extra30UsedAt: NOW - 5 * DAY };
  const p3 = core.licRestorePlan(devUsed, device, { now: NOW, codeOkHw: false });
  assert.equal(p3.row.extra30UsedAt, NOW - 5 * DAY, 'device active marker kept');
  assert.match(rust, /active file marker never grants/);
});

test('1.3.26: anchor marker comes from stored record, never JS-supplied value', () => {
  const write = rust.slice(rust.indexOf('fn lic_anchor_write'), rust.indexOf('async fn hw_fingerprint'));
  assert.match(write, /JS-supplied extra30 is never trusted/);
  assert.match(write, /lic_read_row\(&conn, "license", "main"\)/);
  assert.match(write, /extra30_used_at: db_extra_used/);
  assert.ok(!/extra30_used_at: lic_anchor_sane_ts\(extra30_used_at\)/.test(write),
    'forged frontend anchor value is not anchored');
  assert.match(backend, /JS-supplied extra30 is never trusted/);
});
