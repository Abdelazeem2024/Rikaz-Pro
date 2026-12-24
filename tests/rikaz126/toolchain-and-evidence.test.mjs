// Rikaz 1.2.6 — CI root causes from the 1.2.5 run:
//  1. rustc pin 1.89.0 is below the locked Tauri tree's floor (tauri 2.13.1,
//     muda, tao, wry require rustc 1.92; cargo-platform 1.91), so cargo
//     check died before any test. Pin, workflows and Cargo.toml must agree
//     at >= 1.92 forever — a dependabot Tauri bump that raises the floor
//     must move all three together, and this guard is where it shows.
//  2. The always() stamp step called rebuild-results.mjs even when an
//     earlier step failed before the cases ran, adding a misleading
//     "no evidence directory" failure on Linux and Windows alike.
//     stamp-results.mjs must warn-and-exit-0 with no evidence, and still
//     verify hash + failures when evidence exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const cmpVer = (a, b) => {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
};

test('rustc pin satisfies the locked Tauri tree and agrees everywhere', () => {
  const channel = read('rust-toolchain.toml').match(/channel\s*=\s*"([0-9.]+)"/)[1];
  assert.ok(cmpVer(channel, '1.92.0') >= 0,
    'rust-toolchain channel ' + channel + ' < 1.92.0 required by locked tauri 2.13.1');
  const cargoToml = read('src-tauri/Cargo.toml');
  const msrv = cargoToml.match(/^rust-version\s*=\s*"([0-9.]+)"/m)[1];
  assert.ok(cmpVer(channel, msrv) >= 0, 'channel below Cargo.toml rust-version');
  let uses = 0;
  for (const f of fs.readdirSync(path.join(root, '.github/workflows')).filter(f => f.endsWith('.yml'))) {
    const s = read('.github/workflows/' + f);
    for (const m of s.matchAll(/toolchain:\s*'([0-9.]+)'/g)) {
      uses++;
      assert.equal(m[1], channel, f + ': workflow toolchain must equal rust-toolchain.toml');
    }
    assert.ok(!s.includes("toolchain: '1.89.0'"), f + ': 1.89.0 pin must never return');
  }
  assert.equal(uses, 6);
  // The lock still carries the versions that set the floor; if dependabot
  // moves them, this names the pair that must be re-checked together.
  const lock = read('src-tauri/Cargo.lock');
  assert.match(lock, /name = "tauri"\nversion = "2\.13\.1"/);
});

test('stamp step is always-safe and rebuild is never called bare in workflows', () => {
  const s = read('.github/workflows/tests.yml');
  assert.equal((s.match(/run: node --no-warnings stamp-results\.mjs/g) || []).length, 2,
    'Linux and Windows stamp steps both use stamp-results.mjs');
  assert.ok(!/run:.*rebuild-results\.mjs/.test(s),
    'no workflow step may call rebuild-results.mjs directly (no-evidence failure)');
  assert.ok(fs.existsSync(path.join(root, 'tests/import-regression/stamp-results.mjs')));
});

function runStamp(outDir, appDir) {
  return spawnSync(process.execPath,
    ['--no-warnings', path.join(root, 'tests/import-regression/stamp-results.mjs'),
     '--out=' + outDir, '--app=' + appDir],
    { encoding: 'utf8' });
}

test('stamp with no evidence warns and exits 0 (earlier step already red)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz126-'));
  try {
    const missing = runStamp(path.join(tmp, 'results'), root);
    assert.equal(missing.status, 0, missing.stdout + missing.stderr);
    assert.match(missing.stdout, /stamp skipped: no evidence/);
    fs.mkdirSync(path.join(tmp, 'results', 'evidence'), { recursive: true });
    const empty = runStamp(path.join(tmp, 'results'), root);
    assert.equal(empty.status, 0, empty.stdout + empty.stderr);
    assert.match(empty.stdout, /stamp skipped: no evidence/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('stamp with evidence verifies hash and propagates case failure', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz126-'));
  try {
    const app = path.join(tmp, 'app'); fs.mkdirSync(app);
    fs.writeFileSync(path.join(app, 'index.html'),
      "<script>const APP_VERSION = '9.9.9';</script>\n");
    const sha = crypto.createHash('sha256')
      .update(fs.readFileSync(path.join(app, 'index.html'))).digest('hex');
    const ev = path.join(tmp, 'results', 'evidence');
    fs.mkdirSync(ev, { recursive: true });
    const rec = status => JSON.stringify({
      id: 'T1', group: 'g', title: 't', status, ms: 1, error: '',
      index_sha256: sha, ran_at: new Date().toISOString(),
      checks: [{ name: 'c', ok: status === 'PASS', detail: '' }],
    });
    fs.writeFileSync(path.join(ev, 'T1.json'), rec('PASS'));
    const ok = runStamp(path.join(tmp, 'results'), app);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /cases 1, pass 1, fail 0/);
    fs.writeFileSync(path.join(ev, 'T1.json'), rec('FAIL'));
    const bad = runStamp(path.join(tmp, 'results'), app);
    assert.notEqual(bad.status, 0, 'a failed case must keep the stamp red');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
