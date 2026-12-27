// Rikaz 1.3.23 — old data on another device must not brick boot.
// Field failure: 1.3.22 over an old Rikaz install, splash showed the company
// name at ~35% then 'خطأ في التهيئة: undefined'. Root cause: expired trial /
// hardware mismatch locks writes in Rust; boot ran migration writes
// (pwMigrate legacy plaintext adminPass, seed counters, financier accrued
// repair, health counter repair) BEFORE licInit, the refusal came back as a
// bare string rejection, and err.message printed undefined. The activation
// screen was never reached.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const html = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const boot = html.slice(html.indexOf('async function boot()'), html.indexOf('async function showSettingsRepair'));

test('licence is evaluated before any boot migration write', () => {
  const lic = boot.indexOf('await licInit(');
  assert.ok(lic > 0, 'licInit in boot');
  for (const step of ['await seedDefault()', 'await pwMigrate()', 'await finLoadAll()', 'await runHealthCheck(true)', 'await rebuildAllBalances()'])
    assert.ok(boot.indexOf(step) > lic, step + ' after licInit');
});

test('locked boot opens login, writes no migrations, defers them', () => {
  const locked = boot.slice(boot.indexOf('if (licLocked())'), boot.indexOf('// Unlocked:'));
  assert.match(locked, /_bootDeferredLocked=true/);
  assert.match(locked, /loginScreen'\)\.style\.display='flex'/);
  assert.match(locked, /splash'\)\.style\.display='none'/);
  for (const w of ['seedDefault', 'pwMigrate', 'finLoadAll', 'runHealthCheck', 'rebuildAllBalances', 'ensureBackupKey', 'counterLoad', 'autoBackupKickoff'])
    assert.ok(!locked.includes(w), 'locked branch must not run ' + w);
});

test('activation after a locked boot reloads so migrations run unlocked', () => {
  const act = html.slice(html.indexOf('async function licActivate'), html.indexOf('function licOpenSettings'));
  assert.match(act, /_bootDeferredLocked/);
  assert.match(act, /location\.reload\(\)/);
  // login still accepts the legacy clear password while migration is deferred
  assert.match(html, /pwParse\(C\.settings\.adminPassHash\) \? await pwVerifyAsync\(p\) : p===C\.settings\.adminPass/);
});

test('a refused migration write never bricks boot, even unlocked', () => {
  assert.match(boot, /try\{ await seedDefault\(\); \}catch\(e\)/);
  assert.match(boot, /try\{ await pwMigrate\(\); \}catch\(e\)/);
  assert.match(boot, /try\{ await runHealthCheck\(true\); \}catch\(e\)/);
  const fin = html.slice(html.indexOf('async function finLoadAll()'), html.indexOf('function finNextCode()'));
  assert.match(fin, /try\{ await finMigrateStringKeys\(fins, txs, setts\); \}catch\(e\)/);
  assert.match(fin, /try\{ await idbPut\('finSettlements',row\.st\); \}catch\(e\)/);
  assert.ok(fin.indexOf('FIN.financiers =') > fin.indexOf('finMigrateStringKeys'), 'FIN populated from reads regardless');
});

test('boot error never prints undefined for a string rejection', () => {
  assert.ok(!boot.includes("'❌ خطأ في التهيئة: '+err.message"), 'old undefined-prone line gone');
  assert.match(boot, /خطأ في التهيئة: '\+String\(\(err&&err\.message\)\|\|err\|\|'غير معروف'\)/);
  // the exact field shape: Tauri rejects with a bare string
  const err = 'انتهت الفترة التجريبية — لم يُحفظ شيء';
  assert.equal(String((err && err.message) || err || 'غير معروف'), err);
});
