// rebuild-results.mjs — rebuild cases.csv, checks.csv and summary.json from results/evidence/*.json.
// Why it exists: the runner overwrites summary.json and cases.csv on every invocation, and the
// merged tree needs two half-suite runs because a full run exceeds the 118-second tool limit. The
// status line in report.md then reads these files, so the numbers must be assembled from the
// evidence of both halves rather than from whichever half ran last.
//   node --no-warnings rebuild-results.mjs [--out=results]
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = a.match(/^--([^=]+)=?(.*)$/);
  return m ? [m[1], m[2] || true] : [a, true];
}));
const OUT = path.resolve(HERE, args.out || 'results');
const APP = args.app || path.resolve(HERE, '..', '..');

const dir = path.join(OUT, 'evidence');
if (!fs.existsSync(dir)) { console.error('no evidence directory: ' + dir); process.exit(1); }
const rows = fs.readdirSync(dir).filter(f => f.endsWith('.json'))
  .map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g,'\n')))
  .sort((a, b) => String(a.group || '').localeCompare(String(b.group || '')) || String(a.id).localeCompare(String(b.id)));

const index_sha256=crypto.createHash('sha256').update(fs.readFileSync(path.join(APP,'index.html'))).digest('hex');
const validTime=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(v)&&Number.isFinite(Date.parse(v));
const bad=rows.filter(r=>r.index_sha256!==index_sha256||!validTime(r.ran_at));
if(!rows.length||bad.length){
  console.error('Refused to rebuild: evidence did not run on this index or lacks its timestamp: '+bad.map(r=>r.id+' ('+(r.index_sha256||'missing')+')').join(', '));
  process.exit(2);
}
const ran_at=rows.map(r=>r.ran_at).sort().at(-1);

// A check detail can quote a deliberately invalid JSON fixture that contains a NUL byte. Written
// raw it makes a strict CSV parser reject the whole file, so it is escaped to the two characters
// \0 - visible, reversible, and no longer a control character in the file.
const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""').replace(/\u0000/g, '\\0') + '"';
const checks = r => r.checks || [];

const cases = ['case_id,group,title,status,checks_passed,checks_failed,failure,ms'];
const detail = ['case_id,check,result,detail'];
for (const r of rows) {
  const ch = checks(r);
  cases.push([r.id, r.group || '', esc(r.title || ''), r.status,
    ch.filter(c => c.ok).length, ch.filter(c => !c.ok).length,
    esc(String(r.error || '').replace(/\s+/g, ' ').slice(0, 600)), r.ms || 0].join(','));
  // one line is one record: a detail that quotes a fixture with newlines in it is collapsed, not embedded
  for (const c of ch) detail.push([r.id, esc(c.name || ''), c.ok ? 'PASS' : 'FAIL', esc(String(c.detail == null ? '' : c.detail).replace(/[\r\n]+/g, ' '))].join(','));
}
fs.writeFileSync(path.join(OUT, 'cases.csv'), cases.join('\n') + '\n');
fs.writeFileSync(path.join(OUT, 'checks.csv'), detail.join('\n') + '\n');

const version = (fs.readFileSync(path.join(APP, 'index.html'), 'utf8').replace(/\r\n/g,'\n').match(/const APP_VERSION = '([0-9.]+)';/) || [])[1] || 'unknown';
const summary = {
  index_sha256,
  ran_at,
  rebuilt_at: new Date().toISOString(),
  rebuilt_from: 'results/evidence/*.json (' + rows.length + ' case files)',
  version,
  app_dir: APP,
  cases: rows.length,
  pass: rows.filter(r => r.status === 'PASS').length,
  fail: rows.filter(r => r.status === 'FAIL').length,
  error: rows.filter(r => r.status === 'ERROR').length,
  checks: rows.reduce((n, r) => n + checks(r).length, 0),
  failed_checks: rows.reduce((n, r) => n + checks(r).filter(c => !c.ok).length, 0),
  groups: Object.fromEntries([...new Set(rows.map(r => r.group || '?'))].sort().map(g => [g, rows.filter(r => (r.group || '?') === g).length])),
};
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
if (summary.fail || summary.error || summary.failed_checks) process.exitCode = 1;
