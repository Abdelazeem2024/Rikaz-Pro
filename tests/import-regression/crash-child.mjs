// crash-child.mjs — opens the app database, starts the same BEGIN/COMMIT
// transaction the app uses for an import, writes part of it, then SIGKILLs
// itself. Used by case E2 to prove that a real process death mid-import leaves
// no partial import behind.
import path from 'node:path';
import { KvBackend } from './lib/backend.mjs';
import { currentExport, preState, STORES } from './lib/fixtures.mjs';

const dbPath = process.argv[2];
if (!dbPath) { console.error('usage: crash-child.mjs <db-path>'); process.exit(2); }

const be = new KvBackend(dbPath);
const file = currentExport();
const pre = preState();

// the op list importData() builds: deletes for rows missing from the file, puts for every file row
const ops = [];
for (const st of STORES) {
  const arr = file[st];
  if (!Array.isArray(arr)) continue;
  const keep = new Set(arr.map(r => String(r.id)));
  const cur = be.cmd_kv_get_all({ store: st }).map(JSON.parse);
  for (const r of cur) if (!keep.has(String(r.id))) ops.push({ op: 'delete', store: st, id: String(r.id) });
  for (const r of arr) ops.push({ op: 'put', store: st, id: String(r.id), data: JSON.stringify(r) });
}
ops.push({ op: 'put', store: 'settings', id: 'main', data: JSON.stringify({ ...pre.settings, ...file.settings }) });

console.log('child: ops=' + ops.length);
be.hooks.onAtomicOp = n => {
  if (n === 30) {
    console.log('child: killing itself inside the open transaction at op ' + n);
    process.kill(process.pid, 'SIGKILL');
  }
};
be.invoke('kv_atomic', { ops }).then(() => {
  console.log('child: finished without being killed (unexpected)');
  process.exit(0);
}).catch(e => {
  console.error('child: error ' + e.message);
  process.exit(1);
});
