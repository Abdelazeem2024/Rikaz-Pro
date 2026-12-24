import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const wf = fs.readdirSync(path.join(root, '.github/workflows')).filter(f => f.endsWith('.yml'));
test('rust-toolchain pinned to master SHA with explicit toolchain (stable-branch SHAs get GCd, all jobs die at setup)', () => {
  let n = 0;
  for (const f of wf) {
    const s = fs.readFileSync(path.join(root, '.github/workflows', f), 'utf8').replace(/\r\n/g, '\n');
    assert.ok(!s.includes('e3de266d830a87de7ef0d2a8fd0427848d6e58f1'), f + ': stable-branch SHA must never return');
    for (const m of s.matchAll(/dtolnay\/rust-toolchain@([0-9a-f]{40})[^\n]*\n\s*with:\n\s*toolchain: '1\.89\.0'/g)) { n++; assert.equal(m[1], 'd915a31d3cb64096b97269d1c7dd6373c82e7d31'); }
    const all = (s.match(/dtolnay\/rust-toolchain@/g) || []).length;
    const good = (s.match(/dtolnay\/rust-toolchain@d915a31d3cb64096b97269d1c7dd6373c82e7d31/g) || []).length;
    assert.equal(all, good, f + ': every rust-toolchain use must be the master pin');
  }
  assert.equal(n, 6);
});
test('no duplicate env keys case-insensitively in any workflow (startup failure)', () => {
  for (const f of wf) {
    const s = fs.readFileSync(path.join(root, '.github/workflows', f), 'utf8').replace(/\r\n/g, '\n');
    const keys = [...s.matchAll(/^ {2}([A-Za-z_][A-Za-z0-9_]*):/gm)].map(m => m[1].toLowerCase());
    // top-level keys only checked for env block duplicates below
    const env = s.match(/^env:\n((?: {2}.*\n| {4}.*\n| *#.*\n)+)/m);
    if (env) {
      const ek = [...env[1].matchAll(/^ {2}([A-Za-z_][A-Za-z0-9_]*):/gm)].map(m => m[1].toLowerCase());
      assert.equal(new Set(ek).size, ek.length, f + ' env duplicate: ' + ek.join(','));
    }
  }
});
