// The final sweep runs in six chunks (one process cannot exceed the shell's time limit), all writing into the
// same results/ folder so every case's evidence lands in results/evidence/. Each chunk overwrites summary.json,
// so this merges the six chunk summaries into the one summary the header script reads, and refuses to write a
// summary that disagrees with the evidence folder on disk.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'results');
const parts = process.argv.slice(2);
if (!parts.length) { console.error('usage: node merge-sweep.mjs <chunk-summary.json> ...'); process.exit(2); }

const sums = parts.map(p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/\r\n/g,'\n')));
const sha = new Set(sums.map(s => s.index_sha256));
if (sha.size !== 1) { console.error('chunks ran against different index hashes: ' + [...sha].join(', ')); process.exit(1); }
const merged = {
  index_sha256: [...sha][0],
  started_at: sums.map(s => s.started_at).sort()[0],
  // the header compares this with the newest evidence record's own time, so it comes from the evidence, not
  // from the chunk summary: a chunk's summary time is when that chunk closed, not when its last case ran
  ran_at: fs.readdirSync(path.join(OUT, 'evidence')).filter(f => f.endsWith('.json'))
    .map(f => JSON.parse(fs.readFileSync(path.join(OUT, 'evidence', f), 'utf8').replace(/\r\n/g,'\n')).ran_at)
    .filter(t => typeof t === 'string').sort().slice(-1)[0],
  app_dir: sums[0].app_dir,
  cases: sums.reduce((n, s) => n + s.cases, 0),
  pass: sums.reduce((n, s) => n + s.pass, 0),
  fail: sums.reduce((n, s) => n + s.fail, 0),
  error: sums.reduce((n, s) => n + s.error, 0),
  checks: sums.reduce((n, s) => n + s.checks, 0),
  failed_checks: sums.reduce((n, s) => n + s.failed_checks, 0),
};
const evid = path.join(OUT, 'evidence');
const evidChecks = fs.readdirSync(evid).filter(f => f.endsWith('.json'))
  .reduce((n, f) => n + (JSON.parse(fs.readFileSync(path.join(evid, f), 'utf8').replace(/\r\n/g,'\n')).checks || []).length, 0);
if (evidChecks !== merged.checks) {
  console.error(`refusing: evidence holds ${evidChecks} checks, the chunk summaries add to ${merged.checks}`);
  process.exit(1);
}
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(merged, null, 1));
console.log(JSON.stringify(merged));
