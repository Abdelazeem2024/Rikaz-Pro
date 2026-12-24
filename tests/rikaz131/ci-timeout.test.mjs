// Rikaz 1.3.1 — CI timeout fix: mutations sharded, explicit process exit.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');
test('mutations run as 8 parallel shards with a blocking merge, not inside the Linux job',()=>{
  const wf=read('.github/workflows/tests.yml');
  assert.match(wf,/matrix:\s*\n\s*shard: \[0, 1, 2, 3, 4, 5, 6, 7\]/);
  assert.match(wf,/mutate\.mjs --shard=\$\{\{ matrix\.shard \}\}\/8/);
  assert.match(wf,/merge-mutations\.mjs --parts=shard-0,shard-1,shard-2,shard-3,shard-4,shard-5,shard-6,shard-7/);
  assert.match(wf,/fail-fast: false/);
  assert.ok(!/timeout-minutes: 150/.test(wf),'150-minute job timeout must not return');
  // the unsharded sweep must not run in any job
  assert.ok(!/run: node --no-warnings mutate\.mjs\s*$/m.test(wf));
});
test('mutate.mjs partitions deterministically and both runners exit explicitly',()=>{
  const m=read('tests/import-regression/mutate.mjs');
  assert.match(m,/ix % SHARD\.n === SHARD\.i/);
  assert.match(m,/excluded_parked/);
  assert.match(m,/process\.exit\(process\.exitCode \|\| 0\)/);
  const r=read('tests/import-regression/run.mjs');
  assert.match(r,/process\.exit\(process\.exitCode\)/);
  const g=read('tests/import-regression/merge-mutations.mjs');
  assert.match(g,/liveOrder/);
});
