// Rikaz 1.3.3 — merge must exclude retired mutations from "defined".
// CI 1.3.2: shards/cases/installer green, merge said defined 482, rows 425,
// missing the 57 RETIRED_123 entries spliced out of MUTATIONS at runtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

test('merge defined excludes RETIRED_123 and parked: 421 live, complete', () => { // note20 retired M169/M170/M253/M330
  const src = read('tests/import-regression/mutate.mjs');
  const a = src.indexOf('const MUTATIONS = [');
  const e = src.indexOf('\n];', a);
  const order = [...src.slice(a, e).matchAll(/id: '([A-Z]+[0-9]+)'/g)].map(m => m[1]);
  const retired = new Set();
  for (const name of ['RETIRED_123', 'RETIRED_MUTATIONS']) {
    const st = src.indexOf(name + ' = ['); if (st < 0) continue;
    const en = src.indexOf('\n];', st); if (en < 0) continue;
    for (const m of src.slice(st, en).matchAll(/id: ['"]([A-Z]+[0-9]+)['"]/g)) retired.add(m[1]);
  }
  const parked = ['M246', 'M292', 'M327'];
  const live = order.filter(id => !retired.has(id) && !parked.includes(id));
  assert.equal(order.filter(id => retired.has(id)).length, 57);
  assert.equal(live.length, 421);
  const treeVersion = (read('index.html').match(/const APP_VERSION = '([0-9.]+)';/) || [])[1];
  const merge = read('tests/import-regression/merge-mutations.mjs');
  assert.match(merge, /retiredIds/);
  assert.match(merge, /definedOrder/);
  // integration: synthetic 8 shards carrying exactly the live rows merge clean
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-merge-'));
  try {
    for (let i = 0; i < 8; i++) {
      const rows = live.filter((_, ix) => ix % 8 === i).map(id => ({
        id, name: 'n', target: 'T1', guard: 'g', verdict: 'FAIL', ok: true,
        control_status: 'PASS', named_failures: ['x'],
        tree: 'tree@' + treeVersion + '#abcd1234', version: treeVersion }));
      fs.writeFileSync(path.join(out, `mutations.shard-${i}.json`), JSON.stringify(rows));
      // note57: full shard meta, exactly as mutate.mjs writes it
      fs.writeFileSync(path.join(out, `mutations.shard-${i}.meta.json`),
        JSON.stringify({ version: treeVersion, tree: 'tree@' + treeVersion + '#abcd1234',
          tag: 'shard-' + i, shard: { i, n: 8 },
          mutations_defined: live.length + parked.length,
          mutations_in_run: rows.length, rows_written: rows.length,
          killed: rows.length, complete: true,
          finished_at: '2026-12-25T00:00:00.000Z', excluded_parked: parked }));
    }
    const stdout = execFileSync(process.execPath,
      ['--no-warnings', path.join(root, 'tests/import-regression/merge-mutations.mjs'),
       '--parts=shard-0,shard-1,shard-2,shard-3,shard-4,shard-5,shard-6,shard-7',
       '--out=' + out], { encoding: 'utf8' });
    const verdict = JSON.parse(stdout);
    assert.equal(verdict.defined, 421);
    assert.equal(verdict.rows, 421);
    assert.equal(verdict.killed, 421);
    assert.equal(verdict.complete, true);
    assert.deepEqual(verdict.missing, []);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});
