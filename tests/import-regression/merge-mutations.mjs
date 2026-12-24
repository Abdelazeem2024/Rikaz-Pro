// merge-mutations.mjs — join the halves of a split sweep into one record, and refuse to call it
// complete unless every mutation defined in mutate.mjs has exactly one row.
//   node --no-warnings merge-mutations.mjs --parts=half1,half2
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = a.match(/^--([^=]+)=?(.*)$/);
  return m ? [m[1], m[2] || true] : [a, true];
}));
const OUT = args.out || path.join(HERE, 'results');
const parts = String(args.parts || '').split(',').map(s => s.trim()).filter(Boolean);
if (!parts.length) { console.error('give --parts=half1,half2'); process.exit(1); }

const src = fs.readFileSync(path.join(HERE, 'mutate.mjs'), 'utf8').replace(/\r\n/g,'\n');
// The definition list is read from the MUTATIONS array itself, with any id prefix, so a mutation
// added later (MR1, MR30, ...) can never be "extra" while the record claims to be complete.
const arrStart = src.indexOf('const MUTATIONS = [');
const arrEnd = arrStart >= 0 ? src.indexOf('\n];', arrStart) : -1;
if (arrStart < 0 || arrEnd < 0) { console.error('could not find the MUTATIONS array in mutate.mjs'); process.exit(1); }
const order = [...src.slice(arrStart, arrEnd).matchAll(/id: '([A-Z]+[0-9]+)'/g)].map(m => m[1]);
// 1.3.3: the MUTATIONS literal still carries the 57 entries RETIRED_123 splices
// out at runtime, so reading the literal alone counted 482 defined against 425
// live rows and the merge demanded rows that must never run. Exclude every
// retired id by name (RETIRED_123 double-quoted entries; RETIRED_MUTATIONS
// single-quoted, already outside the array) before demanding completeness.
const retiredIds = new Set();
for (const name of ['RETIRED_123', 'RETIRED_MUTATIONS']) {
  const st = src.indexOf(name + ' = [');
  if (st < 0) continue;
  const en = src.indexOf('\n];', st);
  if (en < 0) continue;
  for (const m of src.slice(st, en).matchAll(/id: ['\"]([A-Z]+[0-9]+)['\"]/g)) retiredIds.add(m[1]);
}
const definedOrder = order.filter(id => !retiredIds.has(id));

const rows = [];
const metas = [];
// the features team's own sweep is merged in beside ours, marked with its suite name
const NP = args.np ? path.resolve(HERE, args.np) : null;
const npIds = [];
if (NP) {
  if (!fs.existsSync(NP)) { console.error('no features mutation record: ' + NP); process.exit(1); }
  const npDoc = JSON.parse(fs.readFileSync(NP, 'utf8').replace(/\r\n/g,'\n'));
  const npRows = Array.isArray(npDoc) ? npDoc : (npDoc.rows || []);
  if (!Array.isArray(npRows) || !npRows.length) { console.error('the features record has no rows: ' + NP); process.exit(1); }
  // A record that claims to be complete while carrying fewer rows than it declares used to merge
  // as complete: the money side is anchored to the declared id list, the features side to whatever
  // rows the file happens to hold, so mutations_defined quietly shrank with it.
  const npDeclared = Number(npDoc.declared);
  const npRan = Number(npDoc.ran);
  if (Number.isFinite(npDeclared) && npDeclared !== npRows.length) {
    console.error(`the features record declares ${npDeclared} mutations and carries ${npRows.length} rows: ` + NP);
    process.exit(1);
  }
  if (Number.isFinite(npRan) && npRan !== npRows.length) {
    console.error(`the features record says it ran ${npRan} and carries ${npRows.length} rows: ` + NP);
    process.exit(1);
  }
  // their own verdict on their record is carried into ours: a record that says it is incomplete
  // must not come out of the merge as complete just because every row it kept has a row here
  const npComplete = npDoc.complete !== false;
  if (!npComplete) { console.error('the features record says it is INCOMPLETE: ' + NP); process.exitCode = 1; }
  const npVersion = (fs.readFileSync(path.join(HERE, '..', '..', 'index.html'), 'utf8').replace(/\r\n/g,'\n').match(/const APP_VERSION = '([0-9.]+)';/) || [])[1] || 'unknown';
  for (const r of npRows) {
    npIds.push(r.id);
    rows.push({ id: r.id, name: r.name, target: r.target, guard: r.guard, verdict: r.mutated, ok: r.ok,
      failures: r.mutated_failures || [], detail: r.why || '', control_status: r.control, control_failures: r.control_failures || [],
      tree: r.tree || null,
      version: (r.tree && r.tree.split('@')[1] ? r.tree.split('@')[1].split('#')[0] : npVersion), suite: 'features' });
  }
  metas.push({ version: npVersion, np_complete: npComplete });
}
for (const p of parts) {
  const f = path.join(OUT, 'mutations.' + p + '.json');
  const mf = path.join(OUT, 'mutations.' + p + '.meta.json');
  if (!fs.existsSync(f)) { console.error('missing part: ' + f); process.exit(1); }
  for (const r of JSON.parse(fs.readFileSync(f, 'utf8').replace(/\r\n/g,'\n'))) rows.push({ ...r, suite: 'money' });
  if (fs.existsSync(mf)) metas.push(JSON.parse(fs.readFileSync(mf, 'utf8').replace(/\r\n/g,'\n')));
}
// Parked-target mutations are excluded from the live sweep by name in
// mutate.mjs meta; the merge must not demand rows that were never meant to run.
const excludedParked = new Set(metas.flatMap(m => m.excluded_parked || []));
const liveOrder = definedOrder.filter(id => !excludedParked.has(id));
const by = new Map();
const dupes = [];
for (const r of rows) { if (by.has(r.id)) dupes.push(r.id); by.set(r.id, r); }
const mine = rows.filter(r => r.suite !== 'features');
const theirs = rows.filter(r => r.suite === 'features');
const byMine = new Map(mine.map(r => [r.id, r]));
const missing = liveOrder.filter(id => !byMine.has(id));
const extra = [...byMine.keys()].filter(id => !liveOrder.includes(id));
// my sweep in definition order, then their sweep in theirs: one record, two suites
const merged = liveOrder.filter(id => byMine.has(id)).map(id => byMine.get(id)).concat(theirs);

const versions = [...new Set(metas.map(m => m.version))];
// the identity the independent team asked for: every row must name the tree it was measured on
const trees = [...new Set(merged.map(r => r.tree).filter(Boolean))];
const blankTree = merged.filter(r => !r.tree).map(r => r.id);
const counts = {};
for (const r of merged) counts[r.verdict] = (counts[r.verdict] || 0) + 1;
const meta = {
  merged_from: parts, merged_at: new Date().toISOString(),
  version: versions.length === 1 ? versions[0] : versions.join('+'),
  mutations_defined: liveOrder.length + npIds.length, rows_mine: liveOrder.length, excluded_parked: [...excludedParked], excluded_retired: order.filter(id => retiredIds.has(id)), rows_features: npIds.length, rows_written: merged.length,
  killed: merged.filter(r => r.ok).length, verdicts: counts,
  complete: metas.every(m => m.np_complete !== false) && missing.length === 0 && extra.length === 0 && dupes.length === 0
    && merged.filter(r => r.suite !== 'features').length === liveOrder.length
    && merged.filter(r => r.suite === 'features').length === npIds.length,
  trees, blank_tree: blankTree,
  missing, extra, duplicate_ids: dupes,
};
const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
// CSV rows, counted as records and not as lines: a mutation name can contain a newline,
// and a naive line count then reports a false mismatch (it did, on half1 of this very sweep).
function csvRecordCount(txt) {
  const t = String(txt).replace(/^\uFEFF/, '');
  let n = 0, q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '"') { if (q && t[i + 1] === '"') i++; else q = !q; }
    else if (ch === '\n' && !q) n++;
  }
  return n - 1;   // minus the header
}

const csv = ['mutation,what_was_broken,guard_case,guard_meaning,guard_result_with_defect,guard_result_without_defect,verdict,named_failing_checks,tree_version,suite,tree']
  // the half files carry control_status and failures; reading control / named_failures here left both
  // columns empty in every merged row while the JSON kept the values, so nothing warned
  .concat(merged.map(r => [r.id, esc(r.name), r.target, esc(r.guard), r.verdict,
    r.control_status || r.control || '',
    r.ok ? 'guard has teeth' : (r.verdict === 'FAIL' ? 'GUARD DID NOT CATCH IT (control failed too)' : 'NOT A KILL: ' + r.verdict),
    esc((r.named_failures || r.failures || []).join(' | ')), esc(r.version || ''), esc(r.suite || ''), esc(r.tree || '')].join(',')));
// a row that claims teeth must name its control and its failing check; an empty column is a bug
const blankControl = merged.filter(r => !(r.control_status || r.control)).map(r => r.id);
const blankNamed = merged.filter(r => r.ok && !((r.named_failures || r.failures || []).length)).map(r => r.id);
if (blankControl.length) { console.error('rows with an empty control column: ' + blankControl.join(', ')); process.exitCode = 1; }
if (blankNamed.length) { console.error('killed rows with no named failing check: ' + blankNamed.join(', ')); process.exitCode = 1; }
// a row with no tree cannot be tied to an archive; the record names it or it is not complete
if (blankTree.length) { console.error('rows with no tree identity: ' + blankTree.join(', ')); process.exitCode = 1; }
if (trees.length > 1) { console.error('rows come from more than one tree: ' + trees.join(' , ')); process.exitCode = 1; }
fs.writeFileSync(path.join(OUT, 'mutations.csv'), '\ufeff' + csv.join('\n') + '\n');
const csvBack = csvRecordCount(fs.readFileSync(path.join(OUT, 'mutations.csv'), 'utf8').replace(/\r\n/g,'\n'));
if (csvBack !== merged.length) { console.error(`the CSV holds ${csvBack} records for ${merged.length} rows`); process.exitCode = 1; }
fs.writeFileSync(path.join(OUT, 'mutations.json'), JSON.stringify(merged, null, 2));
fs.writeFileSync(path.join(OUT, 'mutations.meta.json'), JSON.stringify(meta, null, 2));
console.log(JSON.stringify({ defined: liveOrder.length, rows: merged.length, killed: meta.killed, complete: meta.complete, missing, extra, dupes, verdicts: counts }, null, 2));
// The guard compares against the whole merged record, not just my half. It used to say
// `killed !== order.length`, and order.length is the money-only 127: a clean complete merge of
// 140 therefore exited 1 every time. A guard that is always red stops being read. An incomplete
// features record still exits 1 through meta.complete above and through this count.
if (!meta.complete || meta.killed !== merged.length) process.exitCode = 1;
