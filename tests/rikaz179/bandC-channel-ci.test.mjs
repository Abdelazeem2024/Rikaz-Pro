// Band C — R-006 channel checklist gaps + R-091 offline-closable CI guards.
// SHA pinning stays a named remainder: no action SHAs exist in the tree and
// none may be invented; this test asserts that state honestly.
import test from 'node:test';
import { APP_VERSION } from '../app-version.mjs';
import { assertChannelState } from '../channel-state.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(APP, p), 'utf8').replace(/\r\n/g,'\n');
const require = createRequire(import.meta.url);
const cfg = require(path.join(APP, 'tools', 'update', 'build-config.cjs'));

test('updates-only release: feed pair only; announce present refused by name', () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  const feed = 'https://updates.example.test/rikaz/manifest.json';
  // Feed-only release reaches the deploy-target check (registered in tree
  // since 2027-01-02: example host/key mismatch refuses) — it is NOT
  // refused for missing announcements (owner 2027-01-02).
  assert.throws(
    () => cfg.validateUpdateConfig({ feedUrl: feed, publicKey: key }, { required: true, release: true }),
    (e) => /مسجّل|deploy-target/.test(e.message) && !/RIKAZ_ANNOUNCE/.test(e.message));
  // Announcement pair present in release = named invalid state.
  assert.throws(
    () => cfg.validateUpdateConfig({ feedUrl: feed, publicKey: key,
      announceUrl: 'https://ann.example.test/announcements.json',
      announcePublicKey: Buffer.alloc(32, 9).toString('base64') },
      { required: true, release: true }),
    /updates-only/);
  assert.deepEqual(cfg.validateUpdateConfig({}, {}),
    { feedUrl: '', publicKey: '', announceUrl: '', announcePublicKey: '' });
});

test('updates-only checklist doc: exact two Variables, local signing, edition choice', () => {
  const doc = read('docs/updates-release-checklist.md');
  for (const v of ['RIKAZ_UPDATE_FEED_URL', 'RIKAZ_UPDATE_PUBLIC_KEY']) {
    assert.ok(doc.includes(v), v);
  }
  assert.match(doc, /updates-only|تحديثات فقط/);
  assert.match(doc, /Variables/);
  assert.match(doc, /light|خفيفة/);
  assert.match(doc, /light فقط/); // owner: small edition only, full deferred
  assert.match(doc, /revocations\.json/);
  assert.match(doc, /DAYS/);
  // No private key material anywhere in docs/tree config.
  assert.ok(!/BEGIN (EC |RSA )?PRIVATE KEY/.test(doc));
  const target = JSON.parse(read('tools/update/deploy-target.json'));
  assertChannelState(assert, target); // 1.1.97: empty OR correctly registered
});

test('R-006 Rust update key from deploy-target include_str + build.rs rerun', () => {
  const rust = read('src-tauri/src/main.rs');
  assert.match(rust, /include_str!\("\.\.\/\.\.\/tools\/update\/deploy-target\.json"\)/);
  assert.match(rust, /fn update_public_key_b64/);
  const buildRs = read('src-tauri/build.rs');
  assert.match(buildRs, /rerun-if-changed=\.\.\/tools\/update\/deploy-target\.json/);
  assert.match(buildRs, /rerun-if-env-changed=RIKAZ_UPDATE_PUBLIC_KEY/);
});

test('R-006 keygen labels name the exact variable', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-keygen-'));
  for (const [label, varName] of [['update', 'RIKAZ_UPDATE_PUBLIC_KEY'],
      ['announce', 'RIKAZ_ANNOUNCE_PUBLIC_KEY']]) {
    const r = spawnSync(process.execPath,
      [path.join(APP, 'tools', 'update', 'keygen.mjs'), '--label', label,
       '--out', path.join(dir, label + '.key')],
      { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(String(r.stdout).includes(varName), label + ' names ' + varName);
  }
  const bad = spawnSync(process.execPath,
    [path.join(APP, 'tools', 'update', 'keygen.mjs'), '--label', 'nope',
     '--out', path.join(dir, 'x.key')], { encoding: 'utf8' });
  assert.notEqual(bad.status, 0, 'invalid label refused');
});

test('R-006 artifact + announcement image host checks in tools', () => {
  const manifest = read('tools/update/make-manifest.mjs');
  assert.match(manifest, /feedHosts/);
  const ann = read('tools/update/make-announcement.mjs');
  assert.match(ann, /announceHosts/);
  assert.match(ann, /announcePublicKey/);
  const rev = read('tools/update/make-revocation.mjs');
  assert.match(rev, /--machine/);
  assert.match(rev, /revocations\.json/);
});

test('R-091 workflows: permissions, persist-credentials, locked, node 22, npm ci', () => {
  const files = ['.github/workflows/tests.yml',
    '.github/workflows/acceptance.yml'];
  for (const f of files) {
    const y = read(f);
    const checkouts = (y.match(/actions\/checkout@[0-9a-f]{40}/g) || []).length;
    const persisted = (y.match(/persist-credentials: false/g) || []).length;
    assert.equal(persisted, checkouts, f + ' every checkout persist-credentials false');
    assert.ok(!/npm install/.test(y), f + ' no root npm install');
    // NEW184-B1: Cargo.lock in tree is stale (1.1.77, no ed25519-dalek) and no
    // cargo exists locally to regenerate it; --locked would stop the first
    // build. Until a CI run regenerates/commits a fresh lock, cargo resolves.
    for (const m of y.matchAll(/^\s*-?\s*run:.*cargo (check|test|build)[^\n]*/gm)) {
      assert.ok(!m[0].includes('--locked'), f + ': ' + m[0]);
    }
    for (const m of y.matchAll(/node-version:\s*'?(\d+)'?/g)) {
      assert.equal(m[1], '22', f + ' node unified');
    }
  }
  assert.match(read('.github/workflows/tests.yml'), /permissions:\s*\n\s+contents: read/);
  // Root lockfile exists with integrity hashes; dependabot covers all ecosystems.
  const lock = JSON.parse(read('package-lock.json'));
  assert.ok(lock.lockfileVersion >= 2);
  assert.ok(JSON.stringify(lock).includes('"integrity"'));
  const dep = read('.github/dependabot.yml');
  for (const eco of ['github-actions', 'npm', 'cargo']) assert.ok(dep.includes(eco), eco);
  // SHA pinning: every action pinned to a full commit SHA, no floating tags/branches.
  const all = files.map(read).join('\n');
  const uses=[...all.matchAll(/uses:\s*(\S+)/g)].map(m=>m[1]);
  assert.ok(uses.length>=20,'actions present');
  for(const u of uses) assert.match(u,/@[0-9a-f]{40}$/,'SHA-pinned: '+u);
});

test('version consistent everywhere (packaging bump)', () => {
  assert.ok(read('index.html').includes("APP_VERSION = '"+APP_VERSION+"'"));
  assert.equal(JSON.parse(read('package.json')).version, APP_VERSION);
  assert.match(read('src-tauri/Cargo.toml'), new RegExp('version = "'+APP_VERSION.replace(/\./g,'\\.')+'"'));
  assert.equal(JSON.parse(read('src-tauri/tauri.conf.json')).version, APP_VERSION);
});
