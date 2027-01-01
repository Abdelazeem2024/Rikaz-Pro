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
// note57: a duplicated defined id would silently shrink the sweep — refuse.
{
  const seen = new Set(), dupDefined = [];
  for (const id of order) { if (seen.has(id)) dupDefined.push(id); seen.add(id); }
  if (dupDefined.length) {
    console.error('duplicate mutation ids defined in mutate.mjs: ' + [...new Set(dupDefined)].join(', '));
    process.exit(1);
  }
}
// note57: excluded_parked is computed from SOURCE, never trusted from shard
// meta: parked case ids from lib/cases*.mjs (_PROFIT_PARKED/_AUDIT_PARKED
// lists + parkedSkip entries), mutation targets from the MUTATIONS literal.
const sourceExcludedParked = (() => {
  const parked = new Set();
  const libDir = path.join(HERE, 'lib');
  for (const f of fs.readdirSync(libDir).filter(n => /^cases.*\.mjs$/.test(n))) {
    const text = fs.readFileSync(path.join(libDir, f), 'utf8').replace(/\r\n/g, '\n');
    for (const m of text.matchAll(/_(?:PROFIT|AUDIT)_PARKED\s*=\s*(?:new Set\()?\[([^\]]*)\]/g))
      for (const id of m[1].matchAll(/['"]([A-Z]+[0-9]+[A-Z]?)['"]/g)) parked.add(id[1]);
    for (const m of text.matchAll(/parkedSkip:\s*true/g)) {
      const before = text.slice(Math.max(0, m.index - 400), m.index);
      if (before.slice(-80).includes('{ ...c,')) continue; // dynamic map, lists above cover it
      const ids = [...before.matchAll(/id:\s*'([A-Z]+[0-9]+[A-Z]?)'/g)];
      if (ids.length) parked.add(ids[ids.length - 1][1]);
    }
  }
  const arr = src.slice(arrStart, arrEnd);
  const starts = [...arr.matchAll(/id: '([A-Z]+[0-9]+)'/g)];
  const targetOf = new Map();
  starts.forEach((m, ix) => {
    const seg = arr.slice(m.index, ix + 1 < starts.length ? starts[ix + 1].index : arr.length);
    const t = seg.slice(0, 700).match(/target:\s*'([A-Za-z0-9]+)'/);
    if (t) targetOf.set(m[1], t[1]);
  });
  return definedOrder.filter(id => parked.has(targetOf.get(id)));
})();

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
const shardMetas = [];
for (const p of parts) {
  const f = path.join(OUT, 'mutations.' + p + '.json');
  const mf = path.join(OUT, 'mutations.' + p + '.meta.json');
  if (!fs.existsSync(f)) { console.error('missing part: ' + f); process.exit(1); }
  // note57: every part must carry its meta — a missing meta used to merge
  // as if that shard had simply declared nothing.
  if (!fs.existsSync(mf)) { console.error('missing part meta: ' + mf); process.exit(1); }
  const partRows = JSON.parse(fs.readFileSync(f, 'utf8').replace(/\r\n/g,'\n'));
  for (const r of partRows) rows.push({ ...r, suite: 'money' });
  const meta = JSON.parse(fs.readFileSync(mf, 'utf8').replace(/\r\n/g,'\n'));
  // CI230: a fresh meta must not launder stale rows — every row must name the
  // same tree/version as its shard meta, or the merge refuses by id.
  for (const r of partRows) {
    if (r.tree !== meta.tree || r.version !== meta.version || (meta.sweep && r.sweep !== meta.sweep)) {
      console.error(`stale row in ${p}: ${r.id} tree=${r.tree} version=${r.version}, meta tree=${meta.tree} version=${meta.version} — re-run that shard, never merge a prior tree's kill`);
      process.exit(1);
    }
  }
  metas.push(meta);
  shardMetas.push({ part: p, meta, rowCount: partRows.length,
    killed: partRows.filter(r => r.ok).length });
}
// note57: shard meta validation — all 8 shards present, one version/tree,
// defined/excluded counts matching source, each shard complete and its
// meta counts matching the rows it actually carries.
{
  const problems = [];
  const shardParts = parts.filter(p => /^shard-\d+$/.test(p));
  if (shardParts.length) {
    const want = Array.from({ length: 8 }, (_, i) => 'shard-' + i);
    if (parts.length !== 8 || want.some(w => !parts.includes(w)))
      problems.push('shard merge needs exactly shard-0..shard-7, got: ' + parts.join(','));
  }
  const treeVersion = (fs.readFileSync(path.join(HERE, '..', '..', 'index.html'), 'utf8')
    .replace(/\r\n/g,'\n').match(/const APP_VERSION = '([0-9.]+)';/) || [])[1];
  const sameSet = (a, b) => Array.isArray(a) && a.length === b.length
    && [...a].sort().join(',') === [...b].sort().join(',');
  for (const { part, meta, rowCount, killed } of shardMetas) {
    const at = part + ': ';
    if (meta.tag !== part) problems.push(at + 'meta tag is ' + JSON.stringify(meta.tag));
    const sm = part.match(/^shard-(\d+)$/);
    if (sm && (!meta.shard || meta.shard.i !== Number(sm[1]) || meta.shard.n !== parts.length))
      problems.push(at + 'meta shard is ' + JSON.stringify(meta.shard) + ', want {i:' + sm[1] + ',n:' + parts.length + '}');
    if (meta.version !== treeVersion)
      problems.push(at + 'meta version ' + meta.version + ' != tree ' + treeVersion);
    if (!String(meta.tree || '').includes('@' + treeVersion + '#'))
      problems.push(at + 'meta tree ' + JSON.stringify(meta.tree) + ' is not this tree/version');
    if (meta.mutations_defined !== definedOrder.length)
      problems.push(at + 'mutations_defined ' + meta.mutations_defined + ' != source ' + definedOrder.length);
    if (!sameSet(meta.excluded_parked, sourceExcludedParked))
      problems.push(at + 'excluded_parked ' + JSON.stringify(meta.excluded_parked)
        + ' != source ' + JSON.stringify(sourceExcludedParked));
    if (meta.rows_written !== rowCount)
      problems.push(at + 'rows_written ' + meta.rows_written + ' != rows carried ' + rowCount);
    if (meta.mutations_in_run !== rowCount)
      problems.push(at + 'mutations_in_run ' + meta.mutations_in_run + ' != rows carried ' + rowCount);
    if (meta.killed !== killed)
      problems.push(at + 'killed ' + meta.killed + ' != ok rows ' + killed);
    if (meta.complete !== true || !meta.finished_at)
      problems.push(at + 'shard record is not complete (complete=' + meta.complete + ')');
  }
  const versions = [...new Set(shardMetas.map(x => x.meta.version))];
  const treesMeta = [...new Set(shardMetas.map(x => x.meta.tree))];
  if (versions.length > 1) problems.push('shard versions disagree: ' + versions.join(','));
  if (treesMeta.length > 1) problems.push('shard trees disagree: ' + treesMeta.join(','));
  if (problems.length) {
    console.error('shard meta validation failed:\n- ' + problems.join('\n- '));
    process.exit(1);
  }
}
// Parked-target mutations are excluded from the live sweep by name; the
// merge must not demand rows that were never meant to run. Source-computed
// above and validated against every shard meta.
const excludedParked = new Set(sourceExcludedParked);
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
