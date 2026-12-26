// Rikaz 1.3.24 — two MSI families exist in the field (verified by parsing
// the shipped MSIs, not executing them):
//   Rosetta ERP 1.0.0  UpgradeCode {86A4F37D-2B9D-53DF-B380-F4CC54A3893F}
//   Rikaz Pro   1.1.0  UpgradeCode {C785ECA9-1C3E-54E1-8381-D3479427C417}
// Both install rosetta-erp.exe and share rosetta.db. The primary
// upgradeCode stays the Rosetta family (upgrades 1.0.0 in place); a WiX
// fragment adds an Upgrade row for the retired 1.1.0 family so the
// RemoveExistingProducts action Tauri's MajorUpgrade already schedules
// removes it too, instead of a side-by-side install over the same
// folder/exe with the old product still registered.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const json = p => JSON.parse(read(p));

const PRIMARY = '86a4f37d-2b9d-53df-b380-f4cc54a3893f';
const LEGACY = 'C785ECA9-1C3E-54E1-8381-D3479427C417';
const FRAGMENT = './windows/fragments/legacy-upgrade.wxs';
const MARKER = 'RikazLegacyUpgradeMarker';

test('both configs keep the Rosetta primary code and wire the legacy fragment', () => {
  for (const rel of ['src-tauri/tauri.conf.json', 'src-tauri/tauri.light.conf.json']) {
    const wix = json(rel).bundle.windows.wix;
    assert.equal(wix.upgradeCode, PRIMARY, rel + ' primary upgradeCode must never change');
    assert.deepEqual(wix.fragmentPaths, [FRAGMENT], rel + ' fragmentPaths');
    // componentRefs is the linkage anchor: referencing the marker
    // component links the whole fragment, Upgrade row included. Without
    // it the linker could drop an Upgrade-only fragment silently.
    assert.deepEqual(wix.componentRefs, [MARKER], rel + ' componentRefs anchor');
  }
  // The full overlay must not override wix at all: it inherits the base
  // config (JSON Merge Patch), fragment included.
  const full = json('src-tauri/tauri.full.conf.json');
  assert.ok(!('wix' in (full.bundle.windows || {})),
    'full overlay must inherit base wix/fragment, not override it');
});

test('fragment removes the Rikaz Pro 1.1.0 family, range tracks APP_VERSION', () => {
  const wxs = read('src-tauri/windows/fragments/legacy-upgrade.wxs');
  assert.match(wxs, /<Wix xmlns="http:\/\/schemas\.microsoft\.com\/wix\/2006\/wi">/);
  assert.match(wxs, new RegExp('<Upgrade Id="\\{' + LEGACY + '\\}">'),
    'Upgrade row for the 1.1.0 family code');
  const uv = wxs.match(/<UpgradeVersion([\s\S]*?)\/>/);
  assert.ok(uv, 'UpgradeVersion element present');
  const attrs = uv[1];
  assert.match(attrs, /Minimum="0\.0\.0"/);
  assert.match(attrs, /IncludeMinimum="yes"/);
  assert.match(attrs, /IncludeMaximum="no"/);
  assert.match(attrs, /Property="RIKAZ110_UPGRADE_DETECTED"/);
  // OnlyDetect omitted (= no): detection must remove, not just detect.
  assert.ok(!/OnlyDetect="yes"/.test(attrs), 'OnlyDetect must not be yes');
  // No Language filter: the row must match the old product in any language.
  assert.ok(!/\bLanguage=/.test(attrs), 'no Language filter on the legacy row');
  // Maximum is the current version, excluded, mirroring MajorUpgrade.
  // A bump that forgets the fragment fails here, not in the field.
  const appVersion = (read('index.html').match(/const APP_VERSION = '([0-9.]+)';/) || [])[1];
  assert.ok(appVersion, 'APP_VERSION found');
  assert.match(attrs, new RegExp('Maximum="' + appVersion.replace(/\./g, '\\.') + '"'),
    'fragment Maximum must equal APP_VERSION (' + appVersion + ')');
  // The anchor component the configs reference must exist in the fragment,
  // under the template's INSTALLDIR, with a fixed GUID.
  assert.match(wxs, new RegExp('<Component Id="' + MARKER +
    '" Guid="[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}">'));
  assert.match(wxs, /<DirectoryRef Id="INSTALLDIR">/);
});

test('legacy code never becomes the primary upgradeCode anywhere', () => {
  for (const rel of ['src-tauri/tauri.conf.json', 'src-tauri/tauri.light.conf.json',
                     'src-tauri/tauri.full.conf.json'])
    assert.ok(!read(rel).toLowerCase().includes(LEGACY.toLowerCase()),
      rel + ' must not carry the legacy code as a config value');
  assert.match(read('src-tauri/WIX-UPGRADE-CODE.md'), /legacy-upgrade\.wxs/,
    'the derivation doc names the fragment so it is not deleted as stray');
});
