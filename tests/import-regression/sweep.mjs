// sweep.mjs — run the full case set in chunks, resumably, and never let a killed chunk look finished.
//
// The rule this exists to enforce: a chunk summary file is only ever the product of a chunk that
// actually finished. Before a chunk starts, its summary path is cleared; run.mjs writes it once at the
// end through a temp file. So a chunk killed at the shell's time limit leaves no summary at all, and a
// merge can never pick up the previous chunk's numbers under this chunk's name.
//
// A chunk that does not finish is not retried blindly: it is split in half and the halves are run, which
// is what a person does by hand anyway. Progress lives in results/sweep-progress.json, so a budget stop
// (or a killed sweep) resumes by running only the ids not yet covered.
//
//   node --no-warnings sweep.mjs --lists=/tmp/y1.txt,/tmp/y2.txt --budget=80
//   node --no-warnings sweep.mjs --lists=... --merge
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'results');
const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = a.match(/^--([^=]+)=?(.*)$/);
  return m ? [m[1], m[2] || true] : [a, true];
}));
const lists = String(args.lists || '').split(',').map(s => s.trim()).filter(Boolean);
if (!lists.length) { console.error('give --lists=one.txt,two.txt (each file: comma-separated case ids)'); process.exit(2); }
const BUDGET = Number(args.budget || 80);
const TIMEOUT = Number(args.timeout || 110) * 1000;
const PROGRESS = args.progress ? path.resolve(String(args.progress)) : path.join(OUT, 'sweep-progress.json');
const t0 = Date.now();

const readIds = f => fs.readFileSync(f, 'utf8').replace(/\r\n/g,'\n').trim().split(',').map(s => s.trim()).filter(Boolean);
const tagOf = f => path.basename(f).replace(/\.txt$/, '');

let prog = { lists: lists.slice(), done: {}, splits: {}, events: [] };
if (fs.existsSync(PROGRESS)) {
  try { prog = JSON.parse(fs.readFileSync(PROGRESS, 'utf8').replace(/\r\n/g,'\n')); } catch { /* a corrupt progress file is no progress */ }
}
prog.lists = lists.slice();
prog.done = prog.done || {};
prog.splits = prog.splits || {};
if (!prog.index_sha256) prog.index_sha256 = null;
prog.events = prog.events || [];
const save = () => fs.writeFileSync(PROGRESS, JSON.stringify(prog, null, 2));
const covered = () => { const s = new Set(); for (const d of Object.values(prog.done)) for (const id of d.ids) s.add(id); return s; };

// The work list is derived from the lists and what is already done, never from the progress file's shape,
// so a run that was interrupted between a child finishing and its row being recorded just redoes that chunk.
// A split has to survive the call that made it. Without this the next call rebuilt the queue from the
// lists, re-queued the oversized chunk whole, and got killed again - the same chunk forever, which is
// exactly the failure the split was meant to remove.
const queue = [];
const expand = (tag, ids) => {
  const kids = prog.splits[tag];
  if (kids && kids.length) { for (const k of kids) expand(k.tag, k.ids); return; }
  const have = covered();
  const todo = ids.filter(id => !have.has(id));
  if (todo.length) queue.push({ tag, ids: todo });
};
for (const f of lists) expand(tagOf(f), readIds(f));

// The number of cases this run set out to cover, fixed before anything is dropped. A chunk that never finishes
// used to vanish from the totals without saying so: the sweep printed a number that covered fewer cases than the
// set, and the only way to notice was to add the chunk files up by hand. The total now carries the count it
// covers and refuses to call itself a sweep when the two disagree.
// the whole set this run set out to cover, not what is left of it: a resumed sweep used to report
// "60 of 338" because the queue had already lost the chunks it finished, which reads like a smaller set.
const expectedCases = lists.reduce((a, f) => a + readIds(f).length, 0);
let ran = 0, stoppedForBudget = false;
while (queue.length) {
  if ((Date.now() - t0) / 1000 > BUDGET) { stoppedForBudget = true; break; }
  const job = queue.shift();
  const sumPath = path.join(OUT, `summary.${job.tag}.json`);
  fs.rmSync(sumPath, { force: true });
  const r = spawnSync(process.execPath, ['--no-warnings', 'run.mjs', `--only=${job.ids.join(',')}`, `--summary-out=${sumPath}`], { cwd: HERE, timeout: TIMEOUT, encoding: 'utf8' });
  let sum = null;
  try { sum = JSON.parse(fs.readFileSync(sumPath, 'utf8').replace(/\r\n/g,'\n')); } catch { sum = null; }
  // A valid summary IS the proof of completion: run.mjs writes it once, at the end, through a rename, and
  // this chunk's path was cleared before it started. A process killed a moment after that write is a finished
  // chunk, not a lost one - reading only the signal threw away a good chunk and reported it as unfinished.
  const finished = !!(sum && sum.cases === job.ids.length && sum.index_sha256 === (prog.index_sha256 || sum.index_sha256));
  if (finished) {
    // a chunk that finished after being split leaves its killed children's summaries behind, stamped with whatever
    // tree they were written on. A stale summary beside a good one is how a merge ends up refusing for mixed hashes,
    // or worse, how a reader quotes a number that belongs to another tree. The finished parent clears them.
    const dropKids = tag => { for (const k of (prog.splits[tag] || [])) { fs.rmSync(path.join(OUT, `summary.${k.tag}.json`), { force: true }); dropKids(k.tag); } };
    dropKids(job.tag);
    delete prog.splits[job.tag];
    prog.done[job.tag] = { ids: job.ids, cases: sum.cases, pass: sum.pass, fail: sum.fail, error: sum.error, checks: sum.checks, failed_checks: sum.failed_checks, index_sha256: sum.index_sha256, at: new Date().toISOString() };
    prog.events.push({ tag: job.tag, kind: 'done', cases: sum.cases, checks: sum.checks, at: new Date().toISOString() });
    save(); ran++;
    console.log(`done ${job.tag}: ${sum.cases} cases, ${sum.checks} checks, ${sum.fail} fail, ${sum.error} error`);
    continue;
  }
  // Not finished. Nothing is kept: no summary file, no progress row. Split and try the halves.
  fs.rmSync(sumPath, { force: true });
  const why = r.signal ? `killed by ${r.signal}` : `exit ${r.status}`;
  const detail = sum ? `summary said ${sum.cases} cases, expected ${job.ids.length}` : 'no summary written';
  prog.events.push({ tag: job.tag, kind: 'unfinished', why, detail, at: new Date().toISOString() });
  save();
  console.log(`UNFINISHED ${job.tag}: ${why} (${detail}) — summary removed`);
  if (job.ids.length > 1) {
    const mid = Math.ceil(job.ids.length / 2);
    const kids = [{ tag: job.tag + 'a', ids: job.ids.slice(0, mid) }, { tag: job.tag + 'b', ids: job.ids.slice(mid) }];
    prog.splits[job.tag] = kids;
    save();
    queue.unshift(kids[1], kids[0]);
  } else {
    prog.events.push({ tag: job.tag, kind: 'failed', why, at: new Date().toISOString() });
    save();
  }
}

const done = Object.values(prog.done);
const totals = done.reduce((a, d) => ({ cases: a.cases + d.cases, pass: a.pass + d.pass, fail: a.fail + d.fail, error: a.error + d.error, checks: a.checks + d.checks, failed_checks: a.failed_checks + d.failed_checks }), { cases: 0, pass: 0, fail: 0, error: 0, checks: 0, failed_checks: 0 });
const countedCases = done.reduce((a, d) => a + d.cases, 0);
const complete = countedCases === expectedCases && queue.length === 0;
if (!complete) {
  const lost = [...Object.values(prog.splits)].flat().filter(k => !prog.done[k.tag]).map(k => k.tag);
  console.log(`INCOMPLETE: the totals cover ${countedCases} of ${expectedCases} cases. ${queue.length} chunk(s) still queued` + (lost.length ? `; never finished: ${lost.join(', ')}` : '') + '. Do not quote this as a sweep.');
}
console.log(JSON.stringify({ ranThisCall: ran, chunksDone: done.length, remainingChunks: queue.length, expectedCases, countedCases, complete, stoppedForBudget, totals }));

if (args.merge) {
  if (queue.length) { console.error('not merging: ' + queue.length + ' chunk(s) still to run'); process.exit(3); }
  const parts = done.map(d => path.join(OUT, 'summary.' + Object.keys(prog.done).find(k => prog.done[k] === d) + '.json'));
  const m = spawnSync(process.execPath, ['--no-warnings', 'merge-sweep.mjs', ...parts], { cwd: HERE, encoding: 'utf8' });
  process.stdout.write(m.stdout || '');
  process.stderr.write(m.stderr || '');
  process.exitCode = m.status || 0;
}
