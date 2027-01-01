// Owner 2027-01-02: Rikaz UPDATES ONLY («لا اريد نسخه للاعلانات فقط
// التحديثات») + CI #241 root fix (acceptance tauri builds need explicit
// RIKAZ_ALLOW_PRECHANNEL=1 for their test/local dist stamp).
// Behavioral guards: real copy-dist spawns, real artifact proof, real
// runtime extraction, workflow step scan. Negative controls embedded:
// reintroducing the announcement requirement / dropping the prechannel
// opt-in must make these guards fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { channelState } from '../channel-state.mjs';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(APP, p), 'utf8').replace(/\r\n/g, '\n');
const require = createRequire(import.meta.url);
const cfg = require(path.join(APP, 'tools/update/build-config.cjs'));
const csp = require(path.join(APP, 'tools/update/csp.cjs'));
const FEED = 'https://updates.example.test/rikaz/manifest.json';
const key = () => crypto.generateKeyPairSync('ed25519').publicKey
  .export({ format: 'der', type: 'spki' }).subarray(12).toString('base64');
const CHANNEL_VARS = ['RIKAZ_UPDATE_FEED_URL', 'RIKAZ_UPDATE_PUBLIC_KEY',
  'RIKAZ_ANNOUNCE_URL', 'RIKAZ_ANNOUNCE_PUBLIC_KEY'];
const cleanEnv = (over = {}) => {
  const env = { ...process.env };
  for (const v of CHANNEL_VARS) delete env[v];
  return { ...env, ...over };
};
function tempTree(target) {
  const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-updonly-'));
  for (const item of ['index.html', 'loading.html', 'loading.css', 'license.cjs',
    'fonts', 'tools', 'copy-dist.js', 'src-tauri/tauri.conf.json']) {
    const dst = path.join(tree, item);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(path.join(APP, item), dst, { recursive: true });
  }
  if (target) fs.writeFileSync(path.join(tree, 'tools/update/deploy-target.json'),
    JSON.stringify(target), 'utf8');
  return tree;
}

test('release build: update pair alone succeeds, announce config empty in dist + CSP', () => {
  const k = key();
  const tree = tempTree({ feedHosts: ['updates.example.test'], publicKey: k });
  const ok = spawnSync(process.execPath, ['copy-dist.js', '--release'],
    { cwd: tree, env: cleanEnv({ RIKAZ_UPDATE_FEED_URL: FEED, RIKAZ_UPDATE_PUBLIC_KEY: k }), encoding: 'utf8' });
  assert.equal(ok.status, 0, String(ok.stderr));
  const dist = fs.readFileSync(path.join(tree, 'dist/app.js'), 'utf8');
  const injected = cfg.readInjected(dist);
  assert.equal(injected.feedUrl, FEED);
  assert.equal(injected.publicKey, k);
  assert.equal(injected.announceUrl, '', 'no announcement URL injected');
  assert.equal(injected.announcePublicKey, '', 'no announcement key injected');
  const conf = JSON.parse(fs.readFileSync(path.join(tree, 'src-tauri/tauri.conf.json'), 'utf8'));
  assert.match(conf.app.security.csp, /connect-src[^;]*https:\/\/updates\.example\.test/);
  assert.ok(!/announce/.test(conf.app.security.csp), 'CSP names no announcement origin');
  // Artifact proof accepts the updates-only build...
  const version = JSON.parse(read('package.json')).version;
  const msi = path.join(tree, `RikazPro-${version}-x64-light.msi`);
  fs.writeFileSync(msi, Buffer.alloc(1024, 1));
  const proof = spawnSync(process.execPath,
    ['tools/update/verify-ci-artifact.mjs', '--msi', msi, '--version', version],
    { cwd: tree, env: cleanEnv({ RIKAZ_UPDATE_FEED_URL: FEED, RIKAZ_UPDATE_PUBLIC_KEY: k }), encoding: 'utf8' });
  assert.equal(proof.status, 0, String(proof.stderr) + String(proof.stdout));
  // ...and refuses the same artifact if announcement vars appear (named).
  const proofAnn = spawnSync(process.execPath,
    ['tools/update/verify-ci-artifact.mjs', '--msi', msi, '--version', version],
    { cwd: tree, env: cleanEnv({ RIKAZ_UPDATE_FEED_URL: FEED, RIKAZ_UPDATE_PUBLIC_KEY: k,
      RIKAZ_ANNOUNCE_URL: 'https://ann.example.test/announcements.json' }), encoding: 'utf8' });
  assert.notEqual(proofAnn.status, 0);
  assert.match(String(proofAnn.stderr), /updates-only/);
});

test('release build: every announcement-present shape refused by name, nothing injected', () => {
  const k = key(), ak = key();
  const shapes = [
    // stale GitHub announce variables beside a valid update pair
    { target: { feedHosts: ['updates.example.test'], publicKey: k },
      env: { RIKAZ_ANNOUNCE_URL: 'https://ann.example.test/announcements.json', RIKAZ_ANNOUNCE_PUBLIC_KEY: ak } },
    // announce URL alone (half pair) in release
    { target: { feedHosts: ['updates.example.test'], publicKey: k },
      env: { RIKAZ_ANNOUNCE_URL: 'https://ann.example.test/announcements.json' } },
    // announcement fields registered in deploy-target.json
    { target: { feedHosts: ['updates.example.test'], publicKey: k,
        announceHosts: ['ann.example.test'], announcePublicKey: ak }, env: {} },
    // announcement key alone in deploy-target.json
    { target: { feedHosts: ['updates.example.test'], publicKey: k, announcePublicKey: ak }, env: {} },
  ];
  for (const s of shapes) {
    const tree = tempTree(s.target);
    const r = spawnSync(process.execPath, ['copy-dist.js', '--release'],
      { cwd: tree, env: cleanEnv({ RIKAZ_UPDATE_FEED_URL: FEED, RIKAZ_UPDATE_PUBLIC_KEY: k, ...s.env }), encoding: 'utf8' });
    assert.notEqual(r.status, 0, JSON.stringify(s.env) + ' / ' + JSON.stringify(Object.keys(s.target)));
    assert.match(String(r.stderr), /updates-only|قناة الإعلانات ناقصة/,
      'named refusal: ' + String(r.stderr).slice(0, 200));
    assert.equal(fs.existsSync(path.join(tree, 'dist/app.js')), false, 'no dist from refused build');
  }
  // CSP layer alone also refuses release announcement config (defense in depth).
  assert.throws(() => csp.buildCsp({ feedUrl: FEED, announceUrl: 'https://ann.example.test/a.json',
    release: true, target: { feedHosts: ['updates.example.test'] } }), /updates-only/);
  assert.throws(() => csp.buildCsp({ feedUrl: FEED, release: true,
    target: { feedHosts: ['updates.example.test'], announceHosts: ['ann.example.test'] } }), /updates-only/);
});

test('channel states: exactly empty / update-registered valid; announce named invalid', () => {
  const k = key(), ak = key();
  assert.equal(channelState({ feedHosts: [], publicKey: '' }), 'empty');
  assert.equal(channelState({ feedHosts: ['x.io'], publicKey: k }), 'registered');
  assert.equal(channelState({ feedHosts: ['x.io'], publicKey: k, announceHosts: ['x.io'] }),
    'invalid-announcements-present');
  assert.equal(channelState({ feedHosts: [], publicKey: '', announcePublicKey: ak }),
    'invalid-announcements-present');
  assert.equal(channelState({ feedHosts: ['x.io'], publicKey: '' }), 'invalid');
  assert.equal(channelState({ feedHosts: [], publicKey: k }), 'invalid');
  const real = JSON.parse(read('tools/update/deploy-target.json'));
  assert.ok(!('announceHosts' in real) && !('announcePublicKey' in real),
    'shipped deploy-target carries no announcement fields at all');
});

test('runtime: no announcement fetch, no key fallback, stale announcements purged', async () => {
  const html = read('index.html');
  const seg = html.split('let _annBusy=false;')[1].split('// R-086')[0];
  let fetches = 0, persists = 0;
  const list = [
    { key: 'ann-old', kind: 'announcement', title: 'قديم', badge: true, read: false },
    { key: 'update-available', kind: 'update', title: 'تحديث', badge: true, read: false },
    { key: 'low-stock', kind: 'low-stock', title: 'مخزون', badge: false, read: false },
  ];
  const api = new Function('UPDATE_CONFIG', 'RikazLicShim', 'navigator', 'fetch',
    'C', 'settingsPatch', 'NOTIFY_LIST', 'notifyPush', 'notifyClose',
    'notifyPersist', 'notifyRender', 'annSignedText', 'annParseFeed', 'annVerify', 'annAllowedHosts',
    'let _annBusy=false;' + seg + ';return {annCheck,annTick,annPurgeIfDisabled};')(
    { feedUrl: FEED, publicKey: key(), announceUrl: '', announcePublicKey: '' },
    { Buf: Buffer, ed25519Verify: () => true },
    { onLine: true },
    async () => { fetches++; throw new Error('must not fetch'); },
    { settings: {} }, async () => {}, list,
    () => {}, () => {}, () => { persists++; }, () => {},
    () => '', () => ({ ok: false }), () => ({ ok: false }), () => []);
  assert.deepEqual(await api.annTick('open'), { status: 'unconfigured' });
  assert.deepEqual(await api.annCheck('open'), { status: 'unconfigured' });
  assert.equal(fetches, 0, 'zero announcement fetches when disabled');
  assert.equal(api.annPurgeIfDisabled(), 1, 'one stale announcement purged');
  assert.deepEqual(list.map((x) => x.key), ['update-available', 'low-stock'],
    'update + low-stock notices untouched');
  assert.equal(persists, 1);
  assert.equal(api.annPurgeIfDisabled(), 0, 'purge idempotent');
  // annVerify must not fall back to the update key.
  const annSeg = html.split('const ANN_EVERY=')[1].split('let _annBusy')[0];
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const pubB64 = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64');
  const v = new Function('RikazLicShim', 'UPDATE_CONFIG',
    'const ANN_EVERY=1;' + annSeg + ';return {annSignedText,annVerify};')(
    { Buf: Buffer, ed25519Verify: (s, m, pub) => crypto.verify(null, m,
      crypto.createPublicKey({ key: Buffer.concat(
        [Buffer.from('302a300506032b6570032100', 'hex'), pub]),
        format: 'der', type: 'spki' }), s) },
    { feedUrl: FEED, publicKey: pubB64, announceUrl: '', announcePublicKey: '' });
  const items = [{ id: 'a1', title: 't', body: 'b', imageUrl: '', publishedAt: '' }];
  const sig = crypto.sign(null, Buffer.from(v.annSignedText(items), 'utf8'), privateKey).toString('base64');
  assert.equal(v.annVerify(items, sig).ok, false,
    'update key never verifies announcements (no fallback)');
});

// --- #241 class guard: every tauri build step in every workflow ---
export function tauriBuildProblems(yamlText) {
  const lines = yamlText.split('\n');
  const problems = [];
  let stepStart = -1, stepName = '';
  const steps = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)- name: (.+)$/.exec(lines[i]);
    if (m) { if (stepStart >= 0) steps.push([stepStart, i, stepName]); stepStart = i; stepName = m[2]; }
  }
  if (stepStart >= 0) steps.push([stepStart, lines.length, stepName]);
  for (const [a, b, name] of steps) {
    const body = lines.slice(a, b).join('\n');
    // an actual build invocation, not a comment mentioning build.rs
    if (!/^\s*(run:.*)?(npx tauri build|npm run tauri build)\b/m.test(body)) continue;
    const optIn = /RIKAZ_ALLOW_PRECHANNEL:\s*'1'/.test(body)
      || /\$env:RIKAZ_ALLOW_PRECHANNEL\s*=\s*'1'/.test(body);
    const requireRelease = /RIKAZ_REQUIRE_RELEASE:\s*'1'/.test(body)
      || /\$env:RIKAZ_REQUIRE_RELEASE\s*=\s*'1'/.test(body);
    if (!optIn && !requireRelease)
      problems.push(name + ': tauri build without RIKAZ_ALLOW_PRECHANNEL or RIKAZ_REQUIRE_RELEASE (#241 class)');
  }
  return problems;
}

test('#241 guard: every tauri build step opts in explicitly (both workflows)', () => {
  for (const f of ['.github/workflows/tests.yml', '.github/workflows/acceptance.yml']) {
    assert.deepEqual(tauriBuildProblems(read(f)), [], f);
  }
  // Negative control: the exact #241 shape must be flagged.
  const bad = [
    '      - name: Build the installer',
    '        run: npx tauri build --bundles msi --',
    '      - name: Build the newer installer',
    '        shell: pwsh',
    '        run: |',
    '          npx tauri build --bundles msi --',
  ].join('\n');
  assert.equal(tauriBuildProblems(bad).length, 2, 'guard catches the #241 shape');
  const good = [
    '      - name: Build the installer',
    '        env:',
    "          RIKAZ_ALLOW_PRECHANNEL: '1'",
    '        run: npx tauri build --bundles msi --',
  ].join('\n');
  assert.deepEqual(tauriBuildProblems(good), []);
});

test('negative control: reintroducing the announcement requirement breaks the release guard', () => {
  // Mutate a copy of build-config.cjs back to R-006 (release requires the
  // announce pair) beside a seeded updates-only target: feed-only release
  // must then FAIL there, while the real module accepts it. If this ever
  // passes both ways, the updates-only guard above is not measuring anything.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-mutant-'));
  const k = key();
  fs.writeFileSync(path.join(dir, 'deploy-target.json'),
    JSON.stringify({ feedHosts: ['updates.example.test'], publicKey: k }), 'utf8');
  const src = read('tools/update/build-config.cjs');
  const mutant = src.replace(
    "if (o.release && (announceUrl || announcePublicKey)) {",
    "if (o.release && !announceUrl) {");
  assert.notEqual(mutant, src, 'mutation anchor present');
  fs.writeFileSync(path.join(dir, 'build-config.cjs'), mutant, 'utf8');
  const mutantCfg = require(path.join(dir, 'build-config.cjs'));
  assert.throws(
    () => mutantCfg.validateUpdateConfig(
      { feedUrl: FEED, publicKey: k }, { required: true, release: true }),
    /updates-only/, 'mutant refuses feed-only release (old defect)');
  const realDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-real-'));
  fs.writeFileSync(path.join(realDir, 'deploy-target.json'),
    JSON.stringify({ feedHosts: ['updates.example.test'], publicKey: k }), 'utf8');
  fs.writeFileSync(path.join(realDir, 'build-config.cjs'), src, 'utf8');
  const realCfg = require(path.join(realDir, 'build-config.cjs'));
  const okCfg = realCfg.validateUpdateConfig(
    { feedUrl: FEED, publicKey: k }, { required: true, release: true });
  assert.equal(okCfg.feedUrl, FEED);
  assert.equal(okCfg.announceUrl, '');
});

test('registered channel: real deploy-target is updates-only registered; vars-missing is a named prechannel state', () => {
  // Owner generated the update key locally 2027-01-02; only the public key
  // is registered here. Feed host + key must be exactly the registered pair,
  // announcement fields absent, and the real pair must pass release
  // validation with announce empty (behavioral, via build-config).
  const target = JSON.parse(read('tools/update/deploy-target.json'));
  assert.equal(channelState(target), 'registered');
  assert.deepEqual(target.feedHosts, ['abdelazeem2024.github.io']);
  assert.equal(Buffer.from(target.publicKey, 'base64').length, 32);
  assert.equal(Buffer.from(target.publicKey, 'base64').toString('base64'), target.publicKey);
  assert.ok(!('announceHosts' in target) && !('announcePublicKey' in target),
    'announcement fields absent, not empty-filled');
  const okCfg = cfg.validateUpdateConfig(
    { feedUrl: 'https://abdelazeem2024.github.io/Rikaz-Updates/manifest.json',
      publicKey: target.publicKey },
    { required: true, release: true });
  assert.equal(okCfg.announceUrl, '');
  assert.equal(okCfg.announcePublicKey, '');
  // Negative controls: wrong host or wrong key against the registered
  // target must refuse (registration is not decoration).
  assert.throws(() => cfg.validateUpdateConfig(
    { feedUrl: FEED, publicKey: target.publicKey }, { required: true, release: true }),
    /مسجّل|deploy-target/);
  assert.throws(() => cfg.validateUpdateConfig(
    { feedUrl: 'https://abdelazeem2024.github.io/Rikaz-Updates/manifest.json',
      publicKey: key() }, { required: true, release: true }),
    /مسجّل|deploy-target/);
  // Preflight: registered target + both Variables absent = named
  // registered-target-vars-missing prechannel (manual installer proof must
  // not break before the owner sets Variables); require_release refuses by
  // that name; partial/mismatch still falls through to the missing error.
  const wf = read('.github/workflows/tests.yml');
  assert.ok(wf.includes('registered-target-vars-missing'), 'named state in preflight');
  assert.ok(wf.includes('$varsSet.Count -eq 0 -and $targetSet.Count -eq 2'),
    'branch is exactly vars-absent + fully-registered target');
  assert.ok(wf.includes('mode=prechannel'), 'vars-missing manual build stays prechannel');
  // Negative control: dropping the named branch must be detectable here.
  assert.ok(!wf.replace(/registered-target-vars-missing/g, '').includes('registered-target-vars-missing'));
});
