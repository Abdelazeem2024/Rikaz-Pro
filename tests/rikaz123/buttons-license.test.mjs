// Rikaz 1.2.5 — buttons, licence lock/anchor, settings surface, version.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KvBackend } from '../import-regression/lib/backend.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');
const rust = read('src-tauri/src/main.rs');

test('APP_VERSION is the one constant everywhere (derived, never hardcoded)', () => {
  const v = html.match(/const APP_VERSION = '([0-9.]+)';/)[1];
  assert.equal((html.match(/APP_VERSION = '/g) || []).length, 1);
  assert.equal(JSON.parse(read('package.json')).version, v);
  assert.equal(JSON.parse(read('package-lock.json')).version, v);
  assert.equal(JSON.parse(read('src-tauri/tauri.conf.json')).version, v);
  assert.ok(read('src-tauri/Cargo.toml').includes('version = "' + v + '"'));
});

test('every delegated button resolves: data-act indices and data-fn names', () => {
  const fnsStart = html.indexOf('const _ACT_FNS=[');
  const fnsEnd = html.indexOf('];', fnsStart);
  assert.ok(fnsStart > 0 && fnsEnd > fnsStart);
  const actCount = (html.slice(fnsStart, fnsEnd).match(/^function\(event\)/gm) || []).length;
  assert.ok(actCount > 200, 'handler table present: ' + actCount);
  const used = [...html.matchAll(/data-act-(?:click|change|input|keydown|mousedown)="(\d+)"/g)]
    .map(m => Number(m[1]));
  assert.ok(used.length > 150, 'buttons present: ' + used.length);
  for (const i of used) assert.ok(i < actCount, 'data-act index ' + i + ' has a handler');
  const allow = html.match(/const _ACT_ALLOW_NAMES=\[([^\]]+)\]/)[1]
    .split(',').map(s => s.trim().replace(/^'|'$/g, ''));
  const fnUsed = [...new Set([...html.matchAll(/data-fn-(?:click|change|input|mousedown)="([A-Za-z_$][\w$]*)"/g)]
    .map(m => m[1]))];
  assert.ok(fnUsed.length > 30);
  for (const name of fnUsed) {
    assert.ok(allow.includes(name), 'data-fn name allowlisted: ' + name);
    assert.ok(new RegExp('function ' + name + '\\b|const ' + name + '\\b|let ' + name + '\\b').test(html),
      'data-fn name defined: ' + name);
  }
  // no inline handlers sneak back (CSP)
  assert.ok(!/\son(click|change|input|keydown|mousedown)=/.test(html), 'zero inline on*= handlers');
});

test('update button is exactly «البحث عن تحديثات» and settings fields exist', () => {
  const btn = html.match(/<button[^>]*id="updateCheckBtn"[^>]*>([^<]*)<\/button>/);
  assert.ok(btn, 'update button present');
  assert.equal(btn[1].trim(), 'البحث عن تحديثات');
  for (const id of ['setCompany', 'setCommRate', 'setAddress', 'setPhone', 'setInvPrefix',
                    'setUser', 'setPass', 'setAutoUpdate', 'licCardSettings', 'updateCardSettings',
                    'sb-settings', 'page-settings']) {
    assert.ok(html.includes('id="' + id + '"'), 'settings surface: ' + id);
  }
});

test('licence lock: navigation and clicks redirect to Settings, Settings stays open', () => {
  assert.match(html, /const _licRedirect=licLocked\(\) && name!=='settings';/);
  assert.match(html, /name='settings'; btn=document\.getElementById\('sb-settings'\)/);
  assert.match(html, /body\.lic-locked \.sidebar-btn:not\(#sb-settings\)/);
  assert.match(html, /body\.lic-locked #page-settings \.card:not\(#licCardSettings\):not\(#updateCardSettings\)\{display:none!important\}/);
  assert.match(html, /t\.closest\('#licCardSettings,#updateCardSettings,#licModal,#sb-settings,#licChip,#loginScreen'\)/);
});

test('licence anchor carries installId in page, Rust and harness sim (monotonic)', async () => {
  assert.match(html, /invoke\('lic_anchor_write',\{trialStart:LICREC\.trialStart\|\|null,maxSeen:LICREC\.maxSeen\|\|null,\s*\n?\s*code:String\(LICREC\.code\|\|''\),installId:String\(LICREC\.installId\|\|''\),\s*\n?\s*extra30UsedAt:LICREC\.extra30UsedAt\|\|null,extra30Until:LICREC\.extra30Until\|\|null\}\)/);
  assert.match(html, /anchor=await invoke\('lic_anchor_read'\)/);
  assert.match(html, /validId\(anchor&&anchor\.installId\)/);
  for (const field of ['trial_start', 'max_seen', 'code', 'install_id', 'extra30_used_at', 'extra30_until']) {
    assert.ok(rust.includes(field), 'Rust LicAnchor field ' + field);
  }
  assert.match(rust, /fn lic_anchor_merge/);
  assert.match(rust, /Some\(a\.min\(b\)\)/);
  assert.match(rust, /Some\(a\.max\(b\)\)/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-anchor-'));
  const be = new KvBackend(path.join(dir, 'rosetta.db'));
  try {
    assert.equal(await be.invoke('lic_anchor_read'), null);
    const old = Date.now() - 400 * 86400000;
    assert.equal(await be.invoke('lic_anchor_write',
      { trialStart: old, maxSeen: old + 1000, code: 'AGRI2.x.y', installId: 'A'.repeat(32) }), true);
    // a later write cannot move trialStart forward, blank code/id cannot erase
    await be.invoke('lic_anchor_write',
      { trialStart: Date.now(), maxSeen: old + 5000, code: '', installId: '' });
    const a = await be.invoke('lic_anchor_read');
    assert.equal(a.trialStart, old, 'earlier trialStart wins');
    assert.equal(a.maxSeen, old + 5000, 'later maxSeen wins');
    assert.equal(a.code, 'AGRI2.x.y');
    assert.equal(a.installId, 'A'.repeat(32));
    // absurd stamps are dropped, over-long fields refused like Rust
    await be.invoke('lic_anchor_write', { trialStart: 99999999999999, maxSeen: -5, code: '', installId: '' });
    assert.equal((await be.invoke('lic_anchor_read')).trialStart, old);
    await assert.rejects(be.invoke('lic_anchor_write',
      { trialStart: null, maxSeen: null, code: 'x'.repeat(8193), installId: '' }), /أكبر من المسموح/);
    be.clearLicAnchor();
    assert.equal(await be.invoke('lic_anchor_read'), null);
  } finally { be.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
