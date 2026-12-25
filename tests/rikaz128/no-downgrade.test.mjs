// Rikaz 1.2.8 — CI installer lane: installing the older MSI over the newer
// install SUCCEEDED (exit 0, 1.2.8 -> 1.2.7). Root cause: Tauri's
// bundle.windows.allowDowngrades defaults to true, so the generated WiX
// MajorUpgrade carried AllowDowngrades="yes". It must stay false forever:
// the older MSI then carries DowngradeErrorMessage and Windows Installer
// itself refuses the rollback. NOTE: allowDowngrades is a bundle.windows
// key (WindowsConfig), NOT a bundle.windows.wix key.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const json = p => JSON.parse(read(p));

test('MSI downgrade is blocked: allowDowngrades false under bundle.windows', () => {
  const conf = json('src-tauri/tauri.conf.json');
  assert.equal(conf.bundle.windows.allowDowngrades, false,
    'bundle.windows.allowDowngrades must be false (Tauri default true allows rollback)');
  assert.ok(!('allowDowngrades' in (conf.bundle.windows.wix || {})),
    'allowDowngrades under wix is the wrong place and would be ignored');
  // Identity that makes major-upgrade/downgrade detection work at all.
  assert.equal(conf.identifier, 'com.rosetta.erp');
  assert.equal(conf.bundle.windows.wix.upgradeCode,
    '86a4f37d-2b9d-53df-b380-f4cc54a3893f', 'upgradeCode must never change');
  // note57: the light overlay (the shipped edition) carries the same
  // explicit values, so a merge can never re-enable downgrades by omission;
  // the full overlay must not override them at all.
  const light = json('src-tauri/tauri.light.conf.json');
  assert.equal(light.bundle.windows.allowDowngrades, false,
    'light overlay allowDowngrades must be explicitly false');
  assert.equal(light.bundle.windows.wix.upgradeCode,
    '86a4f37d-2b9d-53df-b380-f4cc54a3893f', 'light overlay upgradeCode must match');
  assert.ok(!read('src-tauri/tauri.full.conf.json').includes('allowDowngrades'),
    'full overlay must not override allowDowngrades');
});

test('CI downgrade lane derives versions and demands refusal', () => {
  const wf = read('.github/workflows/tests.yml');
  // Newer version is derived from the app version, never hardcoded.
  assert.match(wf, /\$v\[2\] = \[int\]\$v\[2\] \+ 1/);
  assert.ok(!/1\.2\.[0-9]+/.test(wf.replace(/#.*$/gm, '')),
    'tests.yml must not hardcode a product version');
  // The lane fails if the older MSI changes the version OR exits 0/3010.
  assert.match(wf, /installing an older MSI changed the installed version/);
  assert.match(wf, /installing an older MSI succeeded/);
});
