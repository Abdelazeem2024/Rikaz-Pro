// Rikaz 1.3.6 — CI failures of 1.3.5 must fail locally in seconds, named:
// Rust unwrap_err on a struct without Debug, workflow env keys that collide
// case-insensitively, version drift between page/installer/crates.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

test('every Serialize result struct in main.rs derives Debug (unwrap_err compiles)', () => {
  const rs = read('src-tauri/src/main.rs');
  const bad = [];
  for (const m of rs.matchAll(/#\[derive\(([^)]*)\)\]\s*(?:pub\s+)?struct\s+(\w+)/g)) {
    if (/Serialize/.test(m[1]) && !/\bDebug\b/.test(m[1])) bad.push(m[2]);
  }
  assert.deepEqual(bad, [], 'Serialize structs missing Debug: ' + bad.join(', '));
});

test('workflow env keys never collide case-insensitively', () => {
  for (const rel of ['.github/workflows/tests.yml', '.github/workflows/build.yml']) {
    const y = read(rel);
    const envBlocks = y.match(/^(\s*)env:\n((?:\1[ ]{2,}.*\n?)+)/gm) || [];
    for (const block of envBlocks) {
      const keys = [...block.matchAll(/^\s+([A-Za-z_][A-Za-z0-9_]*):/gm)].map(m => m[1].toLowerCase());
      assert.equal(new Set(keys).size, keys.length, rel + ' duplicate env key in: ' + block.slice(0, 120));
    }
  }
});

test('version is one number everywhere', () => {
  const v = (read('index.html').match(/const APP_VERSION = '([0-9.]+)';/) || [])[1];
  assert.ok(v, 'APP_VERSION present');
  assert.equal(JSON.parse(read('package.json')).version, v);
  assert.equal(JSON.parse(read('package-lock.json')).version, v);
  assert.equal(JSON.parse(read('src-tauri/tauri.conf.json')).version, v);
  assert.match(read('src-tauri/Cargo.toml'), new RegExp('^version = "' + v.replace(/\./g, '\\.') + '"$', 'm'));
  assert.match(read('ARCHIVE-IDENTITY.txt'), new RegExp('^version: ' + v.replace(/\./g, '\\.') + '$', 'm'));
});
