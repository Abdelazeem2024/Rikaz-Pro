// Rikaz 1.2.2 — external-report batch + return-edit opening-balance fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');
const seg = (a, b) => { const i = html.indexOf(a); assert.ok(i >= 0, a);
  const j = html.indexOf(b, i); assert.ok(j > i, b); return html.slice(i, j); };
const n2 = v => { const x = Number(v); if (!Number.isFinite(x)) return 0;
  return Math.sign(x) * Math.round((Math.abs(x) + Number.EPSILON) * 100) / 100; };
const retNet = r => { const t = n2(r && r.total), c = n2(r && r.cashRefunded);
  return n2(t - (t >= 0 ? Math.min(Math.max(c, 0), t) : Math.max(Math.min(c, 0), t))); };
const adjNet = a => { const v = n2(a && a.amount);
  return a && a.kind === 'increase' ? n2(-v) : v; };

test('return edit changing customer/date: opening 500 - deduction 100 prints 400, not -100', () => {
  const { sumLedger } = new Function('n2', 'retNet', 'adjNet',
    seg('function sumLedger(', '/*B25-CORE-START*/') + ';return{sumLedger};')(n2, retNet, adjNet);
  const openings = [{ clientId: 1, openingType: 'client', amount: 500, date: '2026-01-01' }];
  const before = sumLedger([], [], [], [], openings).remain;
  assert.equal(before, 500);
  assert.equal(n2(before - retNet({ total: 100, cashRefunded: 0 })), 400);
  // the caller itself must fetch and pass the openings (the actual defect)
  const branch = seg("client/date changed: the old client's snapshot",
    'retObj.clientBalanceAfter=n2(before-retNet(retObj));');
  assert.ok(branch.includes("idbAll('openings')"), 'caller fetches openings');
  assert.ok(branch.includes('upto(bo)'), 'caller passes openings to sumLedger');
});

test('M-02 CSV money: two decimals on every CSV path, unreadable stays visible', () => {
  const { acctCsvMoney, acctCsvItems } = new Function('n2',
    seg('function acctCsvSafe(', 'function acctSnapshots(') +
    ';return{acctCsvMoney,acctCsvItems};')(n2);
  assert.equal(acctCsvMoney(60), '60.00');
  assert.equal(acctCsvMoney(-540.5), '-540.50');
  assert.equal(acctCsvMoney('1,050'), '1050.00');
  assert.equal(acctCsvMoney(''), '');
  assert.equal(acctCsvMoney(null), '');
  assert.equal(acctCsvMoney('abc'), 'abc', 'never a silent 0.00');
  assert.ok(acctCsvItems([{ prodName: 'x', qty: 2, price: 50, total: 100 }])
    .includes('2 × 50.00 = 100.00'));
  // all three CSV writers route money through the formatter
  assert.ok(html.includes('moneyCols.has(ci)?acctCsvMoney(v)'), 'exportCSV money columns');
  assert.ok(html.includes('ci===2?acctCsvMoney(v)'), 'expenses CSV amount column');
  assert.ok(html.includes("const money=v=>v===null?'—':acctCsvMoney(v);"), 'conflicts CSV');
});

test('R-06 version.mjs refuses MSI ProductVersion overflow', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-ver-'));
  fs.copyFileSync(path.join(root, 'version.mjs'), path.join(dir, 'version.mjs'));
  for (const bad of ['256.0.0', '1.256.0', '1.2.65536']) {
    fs.writeFileSync(path.join(dir, 'index.html'),
      "const APP_VERSION = '" + bad + "';\n");
    const r = spawnSync(process.execPath, [path.join(dir, 'version.mjs'), '--check'],
      { encoding: 'utf8' });
    assert.notEqual(r.status, 0, bad + ' refused');
    assert.match(r.stderr + r.stdout, /MSI ProductVersion/, bad + ' named');
  }
  fs.writeFileSync(path.join(dir, 'index.html'), "const APP_VERSION = '255.255.65535';\n");
  const ok = spawnSync(process.execPath, [path.join(dir, 'version.mjs'), '--check'],
    { encoding: 'utf8' });
  assert.ok(!/MSI ProductVersion/.test(ok.stderr + ok.stdout), 'boundary version passes bounds');
});

test('CI batch: pins, windows-2025, long paths, retention, cancel, scoped updater', () => {
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(pkg.devDependencies['@tauri-apps/cli'], '2.13.1', 'R-01 exact pin');
  assert.equal(lock.packages[''].devDependencies['@tauri-apps/cli'], '2.13.1');
  assert.equal(lock.packages['node_modules/@tauri-apps/cli'].version, '2.13.1');
  assert.equal(pkg.scripts.test, 'node --test', 'full gate script');
  assert.match(pkg.scripts['test:updater'], /tests\/updater\//, 'B-05 updater scoped');
  assert.match(read('rust-toolchain.toml'), /channel = "1\.(9[2-9]|[0-9]{3,})\.0"/, 'R-02 rust pinned >= locked-tauri floor 1.92');
  const build = read('.github/workflows/tests.yml');
  const tests = read('.github/workflows/tests.yml');
  const accept = read('.github/workflows/acceptance.yml');
  for (const [name, y] of [['build', build], ['tests', tests], ['acceptance', accept]]) {
    assert.ok(!y.includes('windows-2022'), name + ': R-03 no windows-2022');
    assert.ok(y.includes('windows-2025'), name + ': windows-2025');
    assert.ok(y.includes('core.longpaths true'), name + ': R-11 long paths');
    assert.ok(y.includes('LongPathsEnabled'), name + ': R-11 registry');
    // every upload-artifact carries retention-days
    const uploads = (y.match(/upload-artifact@/g) || []).length;
    const retentions = (y.match(/retention-days:/g) || []).length;
    assert.equal(retentions, uploads, name + ': R-08 retention on every artifact');
  }
  assert.match(build, /cancel-in-progress: \$\{\{[^}]*workflow_dispatch/, 'M-06 merged run cancels superseded manual run');
  assert.ok(build.includes('node .github/ci/app-version.mjs'), 'B-07 app-version.mjs');
  assert.ok(!build.includes("Select-String -Path index.html"), 'B-07 no fragile Select-String');
  assert.ok(build.includes('run: npm test'), 'build gate is the full suite');
  // B-06 registered-state preflight, not existence-only
  // updates-only (owner 2027-01-02): no distinct-keys check — announcement
  // config present is refused by name instead.
  for (const s of ['host format', 'canonical 32-byte Ed25519', 'updates-only',
                   'does not match deploy-target.json', 'is not registered in deploy-target.json'])
    assert.ok(build.includes(s), 'B-06 preflight: ' + s);
  // M-03 Cargo.lock artifact warns instead of failing the build
  const cargoLockStep = build.slice(build.indexOf('Cargo.lock-regenerated'));
  assert.ok(cargoLockStep.includes('if-no-files-found: warn'), 'M-03 warn');
  // B-04 named pacing/timeout constants
  const cap = read('tests/real-bytes/download-cap.mjs');
  assert.ok(cap.includes('CHUNK_INTERVAL_MS') && cap.includes('REPORT_TIMEOUT_MS'), 'B-04 naming');
});

test('C-03 panic hook writes a bounded crash log and keeps the default hook', () => {
  const rust = read('src-tauri/src/main.rs');
  assert.ok(rust.includes('fn install_panic_hook()'));
  assert.ok(rust.includes('std::panic::set_hook'));
  assert.ok(rust.includes('"crash.log"'));
  assert.ok(rust.includes('previous(info)'), 'default hook still runs');
  const main = rust.slice(rust.indexOf('fn main() {'));
  assert.ok(main.indexOf('install_panic_hook();') < main.indexOf('tauri::Builder'),
    'hook installed before the app builds');
});
